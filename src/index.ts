// Runtime half of the detector. The Vite plugin (`preact-memory-leak-detector/vite`)
// adds one statement to the start of every component's render function:
//
//     const __leakMarker = __track("Counter", "src/Counter.tsx", 5000); void (() => __leakMarker);
//
// `__track` returns one marker per component instance, the same one on every
// render. The marker is a tiny object, kept in two places:
//
// - On the component instance. Anything that holds the instance holds the
//   marker: a state setter (it points back to its component), `this` in a
//   class method, a context subscription.
// - In the render function's scope. The injected closure that mentions the
//   marker makes the JS engine keep it in the scope object that every closure
//   created in the render function shares: an effect, a timer callback, an
//   event listener.
//
// So once Preact unmounts the component, the marker staying in memory means
// something still holds on to the component.
//
// The check is deliberately simple: the detector keeps only a WeakRef to the
// marker and looks again `delayMs` later. Still there → reported. It does not
// wait for, or force, a garbage collection, so a component the browser simply
// hasn't collected yet is reported too.

import { options, type Component } from "preact";

export type LeakReport = {
  /** Component name, taken from its function or class (or file) name. */
  component: string;
  /** Component file, relative to the Vite root. */
  file: string;
  /** When the component first rendered (`Date.now()`). */
  mountedAt: number;
  /** When Preact unmounted it. */
  unmountedAt: number;
  /** When the detector found it still in memory. */
  reportedAt: number;
};

export type LeakListener = (leak: LeakReport) => void;

type Marker = {
  readonly component: string;
  readonly file: string;
  readonly delayMs: number;
  readonly mountedAt: number;
};

type MarkerClass = new (component: string, file: string, delayMs: number) => Marker;

/** Where a component instance keeps its marker. */
const MARKER = Symbol("leakMarker");

type Instance = Component & { [MARKER]?: Marker };

// Preact's option hooks, under their internal (mangled) names where needed:
// `__r` is `options._render`, called right before a component renders, and
// `__c` is `vnode._component`, the component instance.
type VNodeHook = (vnode: { __c?: Instance | null }) => void;
type PreactHooks = { __r?: VNodeHook; diffed?: VNodeHook; unmount?: VNodeHook };

const PREFIX = "[preact-memory-leak-detector]";
const leaks: LeakReport[] = [];
const listeners = new Set<LeakListener>();
const markerClasses = new Map<string, MarkerClass>();
let logging = true;

/** The component instance whose render function is running right now. */
let rendering: Instance | null = null;

if (typeof window !== "undefined" && typeof WeakRef !== "undefined") {
  const hooks = options as unknown as PreactHooks;
  const { __r: render, diffed, unmount } = hooks;
  hooks.__r = (vnode) => {
    rendering = vnode.__c ?? null;
    render?.(vnode);
  };
  hooks.diffed = (vnode) => {
    rendering = null;
    diffed?.(vnode);
  };
  hooks.unmount = (vnode) => {
    const marker = vnode.__c?.[MARKER];
    if (marker) __unmounted(marker);
    unmount?.(vnode);
  };
}

/**
 * One marker class per component, named `<Component>$LeakMarker`, so a leaked
 * component is easy to find in a DevTools heap snapshot.
 */
function markerClassFor(component: string): MarkerClass {
  let cls = markerClasses.get(component);
  if (!cls) {
    const name = `${component}$LeakMarker`;
    // A class defined as a computed property takes the property's name.
    cls = {
      [name]: class implements Marker {
        readonly mountedAt = Date.now();
        constructor(
          readonly component: string,
          readonly file: string,
          readonly delayMs: number,
        ) {}
      },
    }[name]!;
    markerClasses.set(component, cls);
  }
  return cls;
}

/**
 * @internal Called by the code the Vite plugin injects, on every render. Returns
 * the marker of the component instance that is rendering, creating it on its
 * first render.
 */
export function __track(component: string, file: string, delayMs: number): Marker | null {
  if (typeof window === "undefined" || typeof WeakRef === "undefined") return null;
  const instance = rendering;
  let marker = instance?.[MARKER];
  if (!marker) {
    marker = new (markerClassFor(component))(component, file, delayMs);
    if (instance) instance[MARKER] = marker;
  }
  return marker;
}

/** @internal Called when Preact unmounts a component that has a marker. */
export function __unmounted(marker: Marker | null): void {
  if (!marker) return;
  const { component, file, mountedAt, delayMs } = marker;
  check(new WeakRef(marker), { component, file, mountedAt, unmountedAt: Date.now() }, delayMs);
}

// Kept apart from `__unmounted` so the timer's closure can't capture the
// marker itself, only the WeakRef.
function check(ref: WeakRef<Marker>, info: Omit<LeakReport, "reportedAt">, delayMs: number): void {
  setTimeout(() => {
    if (ref.deref() !== undefined) report({ ...info, reportedAt: Date.now() });
  }, delayMs);
}

function report(leak: LeakReport): void {
  leaks.push(leak);
  if (logging) {
    const seconds = Math.round((leak.reportedAt - leak.unmountedAt) / 100) / 10;
    console.warn(
      `${PREFIX} <${leak.component}> (${leak.file}) was unmounted ${seconds}s ago and is still in memory. ` +
        `Something (a timer, an event listener, a subscription, a global) may still reference it. ` +
        `To see what holds it, take a heap snapshot in DevTools → Memory and search for "${leak.component}$LeakMarker". ` +
        `(The browser may also just not have collected garbage yet.)`,
    );
  }
  for (const listener of listeners) {
    try {
      listener(leak);
    } catch (error) {
      console.error(`${PREFIX} a leak listener threw`, error);
    }
  }
}

/** Call `listener` for every leak reported from now on. Returns an unsubscribe function. */
export function onLeak(listener: LeakListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Every leak reported so far, oldest first. */
export function getLeaks(): LeakReport[] {
  return leaks.slice();
}

/** Forget the leaks reported so far. */
export function clearLeaks(): void {
  leaks.length = 0;
}

/** Turn the console warning off (listeners and `getLeaks()` still work) or back on. */
export function setLogging(enabled: boolean): void {
  logging = enabled;
}

# preact-memory-leak-detector

A small, development-only memory-leak detector for **Preact** components.

Add one Vite plugin. When a component is unmounted and is **still in memory 5 seconds later**, the detector reports it in the browser console:

```
[preact-memory-leak-detector] <LeakyTimer> (src/components/LeakyTimer.tsx) was unmounted 5s ago and is still in memory. …
```

It tracks components only, and is deliberately simple. It doesn't force or wait for a garbage collection, so a component the browser just hasn't collected yet gets reported too. Expect some false alarms. A component that is reported again and again is the one to look at.

## Install

```bash
npm install --save-dev preact-memory-leak-detector
```

## Set up

Add the plugin to `vite.config.ts`, next to Preact's plugin:

```ts
import preact from "@preact/preset-vite";
import preactLeakDetector from "preact-memory-leak-detector/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [preact(), preactLeakDetector()],
});
```

That's it. The plugin only runs on the Vite dev server. Production builds, SSR, and Vitest don't run it.

### Options

```ts
preactLeakDetector({
  delay: 5000,                      // ms after unmount before the check (default 5000)
  include: /\.[jt]sx$/,             // files to instrument
  exclude: /[\\/]node_modules[\\/]/, // files to leave alone
});
```

## Reading reports in code

```ts
import { onLeak, getLeaks, clearLeaks, setLogging } from "preact-memory-leak-detector";

const stop = onLeak((leak) => {
  // { component, file, mountedAt, unmountedAt, reportedAt }
  console.log("leaked:", leak.component);
});

getLeaks();        // every leak reported so far
clearLeaks();      // forget them
setLogging(false); // silence the console warning; listeners still fire
```

## How it works

The plugin runs after Vite has compiled TypeScript and JSX. In each file it finds the components at the top level:

- functions whose name starts with a capital letter, also inside `memo(…)` or `forwardRef(…)`;
- classes whose name starts with a capital letter and that have a `render()` method;
- an unnamed default export, which takes its name from the file.

It adds one line of code at the start of each component's function body (of `render()` for a class). The line goes on the same line as the opening `{`, so line numbers don't change. JSX is shown uncompiled here, for readability:

```jsx
export function Counter() {const __leakMarker = __leak_track("Counter", "src/Counter.tsx", 5000);void (() => __leakMarker);
  const [count, setCount] = useState(0);
  useEffect(() => {
    setInterval(() => setCount((c) => c + 1), 1000); // never cleared
  }, []);
  return <p>{count}</p>;
}
```

`__leakMarker` is a tiny object, one per component instance and the same one on every render. It's kept in two places:

- **In the component function's scope.** Any closure created in that scope keeps the scope alive, and the marker with it. That includes an effect's timer callback, an event listener, or a subscription. The `void (() => __leakMarker)` closure is what puts the marker into that scope.
- **On the component instance.** Anything that holds the instance holds the marker. That includes a `useState` setter (it points back to its component, even when a custom hook calls it), or `this` in a class component.

When Preact unmounts the component, the detector keeps only a `WeakRef` to the marker and checks it again after `delay` ms. If the marker is still there, it reports the component.

## Finding what holds a leaked component

Each marker is an instance of a class named `<Component>$LeakMarker`. In Chrome DevTools, open **Memory** and take a heap snapshot. Search for `LeakyTimer$LeakMarker` and open **Retainers**: it shows the chain that keeps the component alive, such as a `setInterval` callback or a `window` listener.

To tell a real leak from a false alarm, click **Collect garbage** (the bin icon in the Memory panel) and unmount the component again. A component that is reported every time is still referenced.

## Requirements

- Preact 10 or 11
- Vite 5 or later, with `@preact/preset-vite` or Vite's own JSX support
- A browser with `WeakRef` (all current browsers)

## License

MIT

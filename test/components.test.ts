// Real Preact components, compiled with the marker injected (see vitest.config.ts),
// mounted and unmounted in jsdom.
import { h, render, type ComponentType } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { clearLeaks, getLeaks, setLogging } from "preact-memory-leak-detector";
import { Clean } from "./fixtures/Clean.tsx";
import CleanClass from "./fixtures/CleanClass.tsx";
import Leaky from "./fixtures/Leaky.tsx";
import { LeakyClass } from "./fixtures/LeakyClass.tsx";
import { LeakyHook } from "./fixtures/LeakyHook.tsx";
import { LeakyListener } from "./fixtures/LeakyListener.tsx";
import Static from "./fixtures/Static.tsx";
import { collectFor, wait } from "./helpers";

setLogging(false);
afterEach(() => clearLeaks());

async function mountAndUnmount(component: ComponentType<any>): Promise<void> {
  const target = document.body.appendChild(document.createElement("div"));
  act(() => render(h(component, { n: 1 }), target));
  // Long enough for the fixtures' timers to re-render them a few times.
  await wait(40);
  // Re-render with new props, as a parent would. Every render must share one marker.
  act(() => render(h(component, { n: 2 }), target));
  act(() => render(null, target));
  target.remove();
}

const reported = () => getLeaks().map((leak) => leak.component);

describe("components", () => {
  it("reports a component kept alive by a timer", async () => {
    await mountAndUnmount(Leaky);
    await collectFor(250);
    expect(reported()).toEqual(["Leaky"]);
    expect(getLeaks()[0]?.file).toBe("test/fixtures/Leaky.tsx");
  });

  it("does not report components that cleaned up", async () => {
    await mountAndUnmount(Clean);
    await mountAndUnmount(Static);
    await mountAndUnmount(CleanClass);
    await collectFor(250);
    expect(reported()).toEqual([]);
  });

  it("reports one leak per leaked instance, however often it rendered", async () => {
    await mountAndUnmount(Leaky);
    await mountAndUnmount(Leaky);
    await mountAndUnmount(Clean);
    await collectFor(250);
    expect(reported()).toEqual(["Leaky", "Leaky"]);
  });

  it("reports a component held through its render function's scope", async () => {
    await mountAndUnmount(LeakyListener);
    await collectFor(250);
    expect(reported()).toEqual(["LeakyListener"]);
  });

  it("reports a component held through its instance", async () => {
    await mountAndUnmount(LeakyHook);
    await mountAndUnmount(LeakyClass);
    await collectFor(250);
    expect(reported()).toEqual(["LeakyHook", "LeakyClass"]);
  });
});

import { parseAst, transformWithOxc } from "vite";
import { describe, expect, it } from "vitest";
import preactLeakDetector, { IMPORT, componentName, injectedCode, instrumentModule } from "../src/vite";

const FILE = "src/lib/Counter.jsx";
const inject = (component: string, file = FILE) => injectedCode(component, file, 5000);
const instrument = (code: string, file = FILE) => instrumentModule(code, file)?.code ?? null;

// The instrumented code must still parse.
function parses(code: string) {
  expect(() => parseAst(code)).not.toThrow();
}

describe("instrumentModule", () => {
  it("adds the marker at the start of the component's body, and the import, on existing lines", () => {
    const src = `function Counter() {\n  const [n] = useState(0);\n  return h("p", null, n);\n}\n`;
    const out = instrument(src)!;
    expect(out).toBe(IMPORT + src.replace("Counter() {", `Counter() {${inject("Counter")}`));
    expect(out.split("\n")).toHaveLength(src.split("\n").length);
    parses(out);
  });

  it("finds components however they are declared and exported", () => {
    const file = "src/lib/Widgets.jsx";
    const src = [
      `export function A() { return null; }`,
      `export const B = () => { return null; }, C = function () { return null; };`,
      `export default function () { return null; }`,
    ].join("\n");
    const out = instrument(src, file)!;
    expect(out).toContain(`function A() {${inject("A", file)}`);
    expect(out).toContain(`B = () => {${inject("B", file)}`);
    expect(out).toContain(`C = function () {${inject("C", file)}`);
    expect(out).toContain(`export default function () {${inject("Widgets", file)}`);
    parses(out);
  });

  it("gives an arrow with an expression body a block body that returns the same value", () => {
    const src = `const Hello = () =>\n  h("p", null, "hi");\n`;
    const out = instrument(src)!;
    expect(out).toBe(`${IMPORT}const Hello = () =>{${inject("Hello")}return (\n  h("p", null, "hi"))};\n`);
    // Run it, with a stub in place of the import, to be sure the value still comes back.
    const run = new Function("h", "__leak_track", `${out.slice(IMPORT.length)}return Hello();`);
    expect(run((tag: string) => tag, () => ({}))).toBe("p");
  });

  it("finds components wrapped in calls, including after Fast Refresh", () => {
    const src = [
      `export const A = memo(() => null);`,
      `export const B = memo(_c = function B() { return null; });`,
      `export const C = memo(forwardRef((props, ref) => null));`,
      `export default memo(function () { return null; });`,
    ].join("\n");
    const out = instrument(src)!;
    expect(out).toContain(`memo(() =>{${inject("A")}return ( null)})`);
    expect(out).toContain(`function B() {${inject("B")} return null; }`);
    expect(out).toContain(`forwardRef((props, ref) =>{${inject("C")}return ( null)})`);
    expect(out).toContain(`memo(function () {${inject("Counter")} return null; })`);
    parses(out);
  });

  it("instruments the render() method of class components", () => {
    const src = `export class Clock extends Component {\n  componentDidMount() {}\n  render() {\n    return null;\n  }\n}\n`;
    const out = instrument(src)!;
    expect(out).toBe(IMPORT + src.replace("render() {", `render() {${inject("Clock")}`));
    parses(out);
  });

  it("leaves code without components alone", () => {
    const src = [
      `function helper() { return 1; }`,
      `export const useTicks = () => 0;`,
      `export const Config = { a: 1 };`,
      `export class Store { get() {} }`,
      `export default helper;`,
    ].join("\n");
    expect(instrument(src)).toBeNull();
  });

  it("leaves already instrumented code and uncompiled JSX alone", () => {
    expect(instrumentModule(instrument(`export function A() {}`)!, FILE)).toBeNull();
    expect(instrumentModule(`export const A = () => <p>x</p>;`, FILE)).toBeNull();
  });

  it("uses the configured delay", () => {
    expect(instrumentModule(`function A() {}`, FILE, 1234)!.code).toContain(`"${FILE}", 1234)`);
  });

  it("works on TSX compiled by Vite", async () => {
    const tsx = [
      `import { useState } from "preact/hooks";`,
      `export default function Counter({ start }: { start: number }) {`,
      `  const [n, setN] = useState<number>(start);`,
      `  return <button onClick={() => setN(n + 1)}>{n}</button>;`,
      `}`,
      `export const Label = (props: { text: string }) => (`,
      `  <span>{props.text}</span>`,
      `);`,
    ].join("\n");
    const { code } = await transformWithOxc(tsx, "/app/src/Counter.tsx", {
      jsx: { runtime: "automatic", importSource: "preact", development: true },
    });
    const out = instrument(code, "src/Counter.tsx")!;
    expect(out).toContain(inject("Counter", "src/Counter.tsx"));
    expect(out).toContain(inject("Label", "src/Counter.tsx"));
    parses(out);
  });
});

describe("componentName", () => {
  it("is the file name, or folder/index for index files", () => {
    expect(componentName("src/lib/Counter.tsx")).toBe("Counter");
    expect(componentName("src/components/Button/index.jsx")).toBe("Button/index");
    expect(componentName("index.tsx")).toBe("index");
  });
});

describe("plugin", () => {
  type Transform = (code: string, id: string, opts?: { ssr?: boolean }) => { code: string } | null;
  const plugin = preactLeakDetector({ delay: 2000 });
  (plugin.configResolved as (c: { root: string }) => void)({ root: "/app" });
  const transform = plugin.transform as Transform;
  const APP = `export function App() { return null; }`;

  it("instruments client .jsx and .tsx files with a path relative to the root", () => {
    expect(transform.call({}, APP, "/app/src/App.tsx")!.code).toContain(`__leak_track("App", "src/App.tsx", 2000)`);
    expect(transform.call({}, APP, "/app/src/App.jsx")!.code).toContain(`__leak_track("App", "src/App.jsx", 2000)`);
  });

  it("skips SSR, queries, node_modules and other files", () => {
    expect(transform.call({}, APP, "/app/src/App.tsx", { ssr: true })).toBeNull();
    expect(transform.call({}, APP, "/app/src/App.tsx?raw")).toBeNull();
    expect(transform.call({}, APP, "/app/node_modules/lib/Button.jsx")).toBeNull();
    expect(transform.call({}, APP, "/app/src/main.ts")).toBeNull();
  });

  it("runs on the dev server only", () => {
    const apply = plugin.apply as (c: object, env: { command: string }) => boolean;
    const vitest = process.env.VITEST;
    delete process.env.VITEST;
    try {
      expect(apply({}, { command: "serve" })).toBe(true);
      expect(apply({}, { command: "build" })).toBe(false);
    } finally {
      process.env.VITEST = vitest;
    }
  });
});

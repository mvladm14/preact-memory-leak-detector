// Vite plugin: adds the leak marker to every Preact component. Dev server
// only (`apply: "serve"`), client code only (SSR transforms are left alone).
//
// It runs after Vite (or @preact/preset-vite) has compiled TypeScript and JSX,
// so it reads plain JavaScript. It looks for components at the top level of
// each module:
//
// - functions whose name starts with a capital letter: `function Counter() {}`,
//   `const Counter = () => …`, `export default function Counter() {}`, also
//   when wrapped in a call such as `memo(…)` or `forwardRef(…)`;
// - classes whose name starts with a capital letter and that have a `render()`
//   method;
// - a default export without a name, which takes its name from the file.
//
// It adds one statement at the start of each component's function body (of
// `render()` for a class), and the runtime import at the start of the file.
// Both go on an existing line, so line numbers don't move:
//
//     function Counter() {const __leakMarker = __leak_track("Counter", …);void (() => __leakMarker); …
//
// An arrow function with an expression body gets a block body:
// `() => x` becomes `() => {…return (x)}`.

import path from "node:path";
import MagicString from "magic-string";
import { parseAst, type Plugin } from "vite";

export type PreactLeakDetectorOptions = {
  /** How long after unmount a component still in memory is reported, in ms. Default: 5000. */
  delay?: number;
  /** Files to instrument. Default: `.jsx` and `.tsx` files. */
  include?: RegExp;
  /** Files to leave alone. Default: anything in `node_modules`. */
  exclude?: RegExp;
};

export const DEFAULT_DELAY_MS = 5000;
const RUNTIME = "preact-memory-leak-detector";
const MARKER = "__leakMarker";

/** Added at the start of every instrumented file. */
export const IMPORT = `import { __track as __leak_track } from "${RUNTIME}";`;

// The few ESTree fields the plugin reads.
type Node = {
  type: string;
  start: number;
  end: number;
  body?: Node | Node[];
  declaration?: Node | null;
  declarations?: Node[];
  id?: Node | null;
  name?: string;
  init?: Node | null;
  arguments?: Node[];
  right?: Node;
  key?: Node;
  value?: Node;
  kind?: string;
  static?: boolean;
  computed?: boolean;
};

type Found = { name: string; fn: Node };

const isComponentName = (name: string | undefined): name is string => !!name && /^[A-Z]/.test(name);

/**
 * The function that renders `node`, if `node` can be a component: a function,
 * a function passed to a call such as `memo(…)`, or a class's `render()` method.
 */
function renderFunction(node: Node | null | undefined): Node | null {
  switch (node?.type) {
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      return node;
    case "CallExpression":
      return renderFunction(node.arguments?.[0]);
    // `memo(_c = () => …)`, as left by Fast Refresh.
    case "AssignmentExpression":
      return renderFunction(node.right);
    case "ClassDeclaration":
    case "ClassExpression": {
      const members = (node.body as Node).body as Node[];
      const render = members.find(
        (m) => m.type === "MethodDefinition" && m.kind === "method" && !m.static && !m.computed && m.key?.name === "render",
      );
      return render?.value ?? null;
    }
    default:
      return null;
  }
}

function findComponents(program: Node, file: string): Found[] {
  const found: Found[] = [];
  const add = (name: string, node: Node | null | undefined) => {
    const fn = renderFunction(node);
    if (fn) found.push({ name, fn });
  };

  for (const statement of program.body as Node[]) {
    const exported = statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration";
    const decl = exported ? statement.declaration : statement;
    if (!decl) continue;

    if (decl.type === "VariableDeclaration") {
      for (const { id, init } of decl.declarations ?? []) {
        if (id?.type === "Identifier" && isComponentName(id.name)) add(id.name, init);
      }
    } else if ((decl.type === "FunctionDeclaration" || decl.type === "ClassDeclaration") && decl.id) {
      if (isComponentName(decl.id.name)) add(decl.id.name, decl);
    } else if (statement.type === "ExportDefaultDeclaration") {
      // `export default function () {}`, `export default () => …`, `export default memo(…)`.
      add(componentName(file), decl);
    }
  }
  return found;
}

function instrumentFunction(s: MagicString, fn: Node, injection: string): void {
  const body = fn.body as Node;
  if (body.type === "BlockStatement") {
    s.appendLeft(body.start + 1, injection);
    return;
  }
  // `() => x`: `return (` goes right after the arrow, so a line break before
  // `x` can't end the return statement early.
  const arrow = s.original.lastIndexOf("=>", body.start);
  s.appendLeft(arrow + 2, `{${injection}return (`);
  s.appendLeft(fn.end, ")}");
}

/** Name for a component without one of its own: the file name, or `folder/index` for index files. */
export function componentName(file: string): string {
  const base = path.basename(file).replace(/\.[^.]+$/, "");
  if (base !== "index") return base;
  const parent = path.basename(path.dirname(file));
  return parent && parent !== "." ? `${parent}/${base}` : base;
}

export function injectedCode(component: string, file: string, delayMs: number): string {
  return (
    `const ${MARKER} = __leak_track(${JSON.stringify(component)}, ${JSON.stringify(file)}, ${delayMs});` +
    // A closure that mentions the marker keeps it in the function's scope
    // object, which every other closure created in the function shares.
    `void (() => ${MARKER});`
  );
}

/**
 * Add the leak marker to every component in a module, compiled to plain
 * JavaScript. `file` is the path shown in reports. Returns `null` when the
 * module can't or needn't be instrumented.
 */
export function instrumentModule(
  code: string,
  file: string,
  delayMs: number = DEFAULT_DELAY_MS,
): { code: string; map: ReturnType<MagicString["generateMap"]> } | null {
  if (code.includes(MARKER)) return null;

  let program: Node;
  try {
    program = parseAst(code) as unknown as Node;
  } catch {
    // Not plain JavaScript, e.g. JSX that no plugin has compiled yet.
    return null;
  }

  const components = findComponents(program, file);
  if (components.length === 0) return null;

  const s = new MagicString(code);
  s.prepend(IMPORT);
  for (const { name, fn } of components) instrumentFunction(s, fn, injectedCode(name, file, delayMs));

  return {
    code: s.toString(),
    map: s.generateMap({ source: file, includeContent: true, hires: "boundary" }),
  };
}

export default function preactLeakDetector(options: PreactLeakDetectorOptions = {}): Plugin {
  const delayMs = options.delay ?? DEFAULT_DELAY_MS;
  const include = options.include ?? /\.[jt]sx$/;
  const exclude = options.exclude ?? /[\\/]node_modules[\\/]/;
  let root = process.cwd();

  return {
    name: "preact-memory-leak-detector",
    // No `enforce`: it runs after TypeScript and JSX are compiled.
    // Dev server only; never in production builds or under Vitest.
    apply: (_config, env) => env.command === "serve" && !process.env.VITEST,

    configResolved(config) {
      root = config.root;
    },

    transform(code, id, transformOptions) {
      if (id.includes("?") || !include.test(id) || exclude.test(id)) return null;
      const ssr =
        transformOptions?.ssr ??
        (this as { environment?: { config: { consumer: string } } }).environment?.config.consumer === "server";
      if (ssr) return null;
      const file = path.relative(root, id).split(path.sep).join("/");
      return instrumentModule(code, file, delayMs);
    },
  };
}

export { preactLeakDetector };

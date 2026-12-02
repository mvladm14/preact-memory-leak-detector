import path from "node:path";
import { defineConfig } from "vitest/config";
import { instrumentModule } from "./src/vite.ts";

const runtime = path.resolve("src/index.ts");

export default defineConfig({
  // The real plugin switches itself off under Vitest; the component tests
  // instrument their fixtures directly, with a short delay. Like the real
  // plugin, this runs after JSX is compiled.
  plugins: [
    {
      name: "instrument-fixtures",
      transform(code, id) {
        if (!id.includes("/test/fixtures/") || !id.endsWith(".tsx")) return null;
        return instrumentModule(code, path.relative(process.cwd(), id), 100);
      },
    },
  ],
  oxc: {
    jsx: { runtime: "automatic", importSource: "preact" },
  },
  resolve: {
    alias: { "preact-memory-leak-detector": runtime },
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "jsdom",
    pool: "forks",
    // The tests force garbage collections to tell a held component from a collected one.
    execArgv: ["--expose-gc"],
  },
});

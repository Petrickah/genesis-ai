// Construiește extensia: un singur fișier JS pentru client și unul pentru server
// (VS Code nu rulează TypeScript), plus gramatica Peggy lângă ele.
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// parser.ts găsește gramatica relativ la el (import.meta.url): în bundle, relativ la
// dist/server.cjs, deci ../grammar/kn.peggy = packages/vscode/grammar/kn.peggy
mkdirSync(here("grammar"), { recursive: true });
copyFileSync(here("../kn-dsl/grammar/kn.peggy"), here("grammar/kn.peggy"));

await build({
  entryPoints: {
    extension: here("src/extension.ts"),
    server: here("src/server.ts"),
    debug: here("src/debug-main.ts"),
  },
  outdir: here("dist"),
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["vscode"],
  sourcemap: true,
  logLevel: "warning",
  define: { "import.meta.url": "__import_meta_url" },
  banner: {
    js: 'const __import_meta_url = require("node:url").pathToFileURL(__filename).href;',
  },
});
console.log("extensia construită în packages/vscode/dist/");

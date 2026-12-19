// Scrie tabelul cheilor din registru (packages/kn-dsl/src/schema.ts) în docs/kn-dsl.md.
import { readFileSync, writeFileSync } from "node:fs";
import { keysTable } from "../packages/kn-dsl/src/schema.ts";

const DOC = new URL("../docs/kn-dsl.md", import.meta.url);
const doc = readFileSync(DOC, "utf8");
const next = doc.replace(
  /(<!-- keys:start[^>]*-->\n)[\s\S]*?(<!-- keys:end -->)/,
  (_, start: string, end: string) => `${start}${keysTable()}\n${end}`,
);
writeFileSync(DOC, next);
console.log(next === doc ? "tabelul era la zi" : "tabelul cheilor actualizat");

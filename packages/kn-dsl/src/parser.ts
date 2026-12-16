import { fileURLToPath } from "node:url";
import type { Program } from "./ast.ts";
import { createGrammar } from "./grammar.ts";

/** Calea către gramatica KN-DSL v0.2. */
export const GRAMMAR_PATH = fileURLToPath(
  new URL("../grammar/kn.peggy", import.meta.url),
);

const grammar = createGrammar(GRAMMAR_PATH);

/** Regenerează parserul din grammar/kn.peggy (consola o apelează la `/reload`). */
export const loadGrammar = grammar.load;

/** Parsează un fișier KN-DSL într-un `Program`. Aruncă `KnSyntaxError`. */
export function parse(source: string, file = "<input>"): Program {
  return grammar.parse(source, file) as Program;
}

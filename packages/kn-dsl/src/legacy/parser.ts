import { fileURLToPath } from "node:url";
import { createGrammar } from "../grammar.ts";
import type { Program } from "./ast.ts";

/** Gramatica v0.1, folosită de runtime până la trecerea pe v0.2. */
export const GRAMMAR_PATH = fileURLToPath(
  new URL("../../grammar/legacy.peggy", import.meta.url),
);

const grammar = createGrammar(GRAMMAR_PATH);

export const loadGrammar = grammar.load;

/** Parsează un fișier KN-DSL v0.1. Aruncă `KnSyntaxError`. */
export function parse(source: string, file = "<input>"): Program {
  return grammar.parse(source, file) as Program;
}

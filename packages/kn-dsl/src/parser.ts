import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import peggy, { type Parser, type parser as PeggyParser } from "peggy";
import type { Program } from "./ast.ts";
import { KnSyntaxError } from "./errors.ts";

/** Calea către gramatica KN-DSL. */
export const GRAMMAR_PATH = fileURLToPath(
  new URL("../grammar/kn.peggy", import.meta.url),
);

let parser: Parser | null = null;

/**
 * (Re)generează parserul din grammar/kn.peggy. Se apelează automat la primul
 * `parse()`; consola o apelează la `/reload`, ca modificările din gramatică să
 * se vadă fără repornire. Dacă gramatica are o eroare, parserul vechi rămâne activ.
 */
export function loadGrammar(): void {
  const text = readFileSync(GRAMMAR_PATH, "utf8");
  try {
    parser = peggy.generate(text, { grammarSource: GRAMMAR_PATH });
  } catch (err) {
    if (
      err instanceof peggy.GrammarError ||
      err instanceof peggy.parser.SyntaxError
    ) {
      const formatted = err.format([{ source: GRAMMAR_PATH, text }]);
      throw new Error(`Eroare în gramatica KN-DSL:\n${formatted}`, {
        cause: err,
      });
    }
    throw err;
  }
}

/** Parsează un fișier KN-DSL într-un `Program`. Aruncă `KnSyntaxError`. */
export function parse(source: string, file = "<input>"): Program {
  if (!parser) loadGrammar();
  try {
    return parser!.parse(source, { grammarSource: file }) as Program;
  } catch (err) {
    if (err instanceof parser!.SyntaxError) {
      const offset = err.location.start.offset;
      throw new KnSyntaxError(
        describe(err),
        spanAt(source, offset),
        file,
        source,
      );
    }
    throw err;
  }
}

/** Mesaj în română din eroarea Peggy. */
function describe(err: PeggyParser.SyntaxError): string {
  if (!err.expected) return err.message; // eroare ridicată cu error() din gramatică
  const expected = [...new Set(err.expected.map(expectation))].sort();
  const list =
    expected.length > 1
      ? `${expected.slice(0, -1).join(", ")} sau ${expected.at(-1)}`
      : (expected[0] ?? "altceva");
  const found = err.found === null ? "sfârșitul fișierului" : `«${err.found}»`;
  return `Așteptam ${list}, dar am găsit ${found}`;
}

function expectation(e: PeggyParser.Expectation): string {
  switch (e.type) {
    case "literal":
      return `«${e.text}»`;
    case "other":
      return e.description;
    case "end":
      return "sfârșitul fișierului";
    case "any":
      return "orice caracter";
    case "class":
      return "un caracter valid";
  }
}

/** Offset UTF-16 → linie și coloană în code point-uri. */
function spanAt(source: string, offset: number) {
  const before = source.slice(0, offset);
  const lineStart = before.lastIndexOf("\n") + 1;
  return {
    line: before.split("\n").length,
    col: Array.from(source.slice(lineStart, offset)).length + 1,
  };
}

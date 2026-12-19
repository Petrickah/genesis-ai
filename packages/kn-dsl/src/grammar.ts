import { readFileSync } from "node:fs";
import peggy, { type Parser, type parser as PeggyParser } from "peggy";

/** Poziția unui element în sursă: linie și coloană (1-based, în code point-uri), offset-uri UTF-16. */
export interface Span {
  line: number;
  col: number;
  start?: number;
  end?: number;
}

/**
 * Un parser generat dintr-o gramatică Peggy. Gramatica se citește la primul
 * `parse()`, iar `load()` o regenerează (consola o apelează la `/reload`).
 * Dacă gramatica are o eroare, parserul vechi rămâne activ.
 */
export function createGrammar(path: string) {
  let parser: Parser | null = null;

  function load(): void {
    const text = readFileSync(path, "utf8");
    try {
      parser = peggy.generate(text, { grammarSource: path });
    } catch (err) {
      if (
        err instanceof peggy.GrammarError ||
        err instanceof peggy.parser.SyntaxError
      ) {
        const formatted = err.format([{ source: path, text }]);
        throw new Error(`Eroare în gramatica KN-DSL:\n${formatted}`, {
          cause: err,
        });
      }
      throw err;
    }
  }

  function parse(source: string, file: string): unknown {
    if (!parser) load();
    try {
      return parser!.parse(source, { grammarSource: file });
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

  return { load, parse };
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
function spanAt(source: string, offset: number): Span {
  const before = source.slice(0, offset);
  const lineStart = before.lastIndexOf("\n") + 1;
  return {
    line: before.split("\n").length,
    col: Array.from(source.slice(lineStart, offset)).length + 1,
    start: offset,
  };
}

/** Eroare de sintaxă KN-DSL, cu poziție și fragment din sursă. */
export class KnSyntaxError extends Error {
  readonly file: string;
  readonly span: Span;
  readonly source: string;

  constructor(message: string, span: Span, file: string, source: string) {
    super(message);
    this.name = "KnSyntaxError";
    this.file = file;
    this.span = span;
    this.source = source;
  }

  /** Mesaj complet: `fișier:linie:coloană`, linia sursă și un caret sub poziție. */
  format(): string {
    const { line, col } = this.span;
    const sourceLine = this.source.split("\n")[line - 1] ?? "";
    const gutter = `${line} | `;
    const caretOffset = displayWidth(Array.from(sourceLine).slice(0, col - 1));
    return [
      `${this.file}:${line}:${col}: ${this.message}`,
      `${gutter}${sourceLine}`,
      `${" ".repeat(gutter.length + caretOffset)}^`,
    ].join("\n");
  }
}

/** Lățimea afișată în terminal: emoji = 2 coloane, variation selector / ZWJ = 0. */
function displayWidth(chars: string[]): number {
  let width = 0;
  for (const ch of chars) {
    if (ch === "️" || ch === "‍") continue;
    width +=
      /\p{Extended_Pictographic}/u.test(ch) && ch.codePointAt(0)! > 0x2000
        ? 2
        : 1;
  }
  return width;
}

import type { Span } from "./keywords.ts";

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
    if (ch === "\uFE0F" || ch === "\u200D") continue;
    width +=
      /\p{Extended_Pictographic}/u.test(ch) && ch.codePointAt(0)! > 0x2000
        ? 2
        : 1;
  }
  return width;
}

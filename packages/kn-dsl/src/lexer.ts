import { KnSyntaxError } from "./errors.ts";
import { REF_SIGILS, type Span, type Token, type TokenKind } from "./tokens.ts";

const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
const IDENT_START = /[\p{L}_]/u;
const IDENT_PART = /[\p{L}\p{N}_\-.]/u;
const DIGIT = /[0-9]/;
const VARIATION_SELECTOR = "️";
const ZWJ = "‍";

/**
 * Transformă sursa KN-DSL în tokeni. Lucrează pe code point-uri (nu pe unități
 * UTF-16), astfel încât emoji-urile au lungimea 1 și coloanele rămân corecte.
 */
export function tokenize(source: string, file = "<input>"): Token[] {
  const chars = Array.from(source);
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let col = 1;

  const peek = (offset = 0): string => chars[i + offset] ?? "";
  const advance = (): string => {
    const ch = chars[i++] ?? "";
    if (ch === "\n") {
      line++;
      col = 1;
    } else {
      col++;
    }
    return ch;
  };
  const fail = (message: string, span: Span): never => {
    throw new KnSyntaxError(message, span, file, source);
  };
  const push = (kind: TokenKind, value: string, span: Span, sigil?: string) => {
    tokens.push(sigil ? { kind, value, span, sigil } : { kind, value, span });
  };

  const readIdent = (): string => {
    let out = "";
    while (IDENT_PART.test(peek())) out += advance();
    // un punct final nu face parte din identificator
    while (out.endsWith(".")) {
      out = out.slice(0, -1);
      i--;
      col--;
    }
    return out;
  };

  const readEmoji = (): string => {
    let out = advance();
    // emoji compuse: 🧑‍🔬, ➡️ etc.
    for (;;) {
      if (peek() === VARIATION_SELECTOR) {
        advance();
      } else if (peek() === ZWJ && PICTOGRAPHIC.test(peek(1))) {
        out += advance() + advance();
      } else {
        break;
      }
    }
    return out;
  };

  const readString = (start: Span): string => {
    advance(); // "
    let out = "";
    for (;;) {
      const ch = peek();
      if (ch === "" || ch === "\n") fail('Șir neînchis (lipsește ")', start);
      if (ch === '"') {
        advance();
        return out;
      }
      if (ch === "\\") {
        advance();
        const esc = advance();
        out += esc === "n" ? "\n" : esc === "t" ? "\t" : esc;
        continue;
      }
      out += advance();
    }
  };

  const readText = (start: Span): string => {
    advance();
    advance();
    advance(); // """
    let out = "";
    for (;;) {
      if (peek() === "") fail('Text neînchis (lipsește """)', start);
      if (peek() === '"' && peek(1) === '"' && peek(2) === '"') {
        advance();
        advance();
        advance();
        return dedent(out);
      }
      out += advance();
    }
  };

  while (i < chars.length) {
    const ch = peek();
    const span: Span = { line, col };

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      advance();
    } else if (ch === "#") {
      while (peek() !== "" && peek() !== "\n") advance();
    } else if (ch === "{") {
      push("lbrace", advance(), span);
    } else if (ch === "}") {
      push("rbrace", advance(), span);
    } else if (ch === ",") {
      push("comma", advance(), span);
    } else if (ch === "~" || ch === "=") {
      push("op", advance(), span);
    } else if (ch === "@") {
      advance();
      if (!IDENT_START.test(peek()))
        fail("Așteptam un nume de atribut după @", span);
      push("attr", readIdent(), span);
    } else if (ch === '"') {
      if (peek(1) === '"' && peek(2) === '"')
        push("text", readText(span), span);
      else push("string", readString(span), span);
    } else if (DIGIT.test(ch)) {
      let num = "";
      while (DIGIT.test(peek()) || (peek() === "." && DIGIT.test(peek(1))))
        num += advance();
      push("number", num, span);
    } else if (IDENT_START.test(ch)) {
      push("ident", readIdent(), span);
    } else if (PICTOGRAPHIC.test(ch)) {
      const emoji = readEmoji();
      const refKind = REF_SIGILS[emoji];
      if (refKind && IDENT_START.test(peek())) {
        push("ref", readIdent(), span, emoji);
      } else {
        push("emoji", emoji, span);
      }
    } else {
      fail(`Caracter neașteptat «${ch}»`, span);
    }
  }

  push("eof", "", { line, col });
  return tokens;
}

/** Elimină indentarea comună și liniile goale de la capete dintr-un text """...""". */
export function dedent(text: string): string {
  const lines = text.replace(/\r/g, "").split("\n");
  while (lines.length && lines[0]!.trim() === "") lines.shift();
  while (lines.length && lines[lines.length - 1]!.trim() === "") lines.pop();
  const indents = lines
    .filter((l) => l.trim() !== "")
    .map((l) => l.match(/^[ \t]*/)![0].length);
  const min = indents.length ? Math.min(...indents) : 0;
  return lines.map((l) => l.slice(min)).join("\n");
}

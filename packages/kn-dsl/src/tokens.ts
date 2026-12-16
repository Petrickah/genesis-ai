/** Poziția unui element în fișierul sursă (1-based). */
export interface Span {
  line: number;
  col: number;
}

export type TokenKind =
  | "emoji" // un emoji de sine stătător: 🧬, 🔀, ❓ ...
  | "ref" // referință: 💡krakoa, 📄era-krakoa, 🧬Cypher
  | "ident" // cuvânt: agent, select, input, era-krakoa
  | "attr" // @nume
  | "string" // "..."
  | "text" // """...""" (text multi-linie)
  | "number"
  | "op" // ~  =
  | "lbrace"
  | "rbrace"
  | "comma"
  | "eof";

export interface Token {
  kind: TokenKind;
  /** Valoarea normalizată (fără ghilimele, fără @, emoji fără variation selector). */
  value: string;
  span: Span;
  /** Doar pentru `ref`: emoji-ul prefix (💡 / 📄 / 🧬). */
  sigil?: string;
}

/**
 * Emoji → cuvânt cheie. Emoji-ul e un alias vizual: `🔀 select`, `🔀` și `select`
 * sunt echivalente.
 */
export const EMOJI_KEYWORDS: Readonly<Record<string, string>> = {
  "💡": "concept",
  "📄": "paper",
  "🧬": "agent",
  "📜": "persona",
  "🔀": "select",
  "➡": "sequence",
  "❓": "when",
  "⚡": "do",
};

/** Emoji care, lipite de un identificator, formează o referință. */
export const REF_SIGILS: Readonly<Record<string, RefKind>> = {
  "💡": "concept",
  "📄": "paper",
  "🧬": "agent",
};

export type RefKind = "concept" | "paper" | "agent";

/** Emoji-ul canonic pentru fiecare cuvânt cheie (folosit la afișare). */
export const KEYWORD_EMOJI: Readonly<Record<string, string>> =
  Object.fromEntries(
    Object.entries(EMOJI_KEYWORDS).map(([emoji, kw]) => [
      kw,
      emoji === "➡" ? "➡️" : emoji,
    ]),
  );

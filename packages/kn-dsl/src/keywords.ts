/** Poziția unui element în fișierul sursă (1-based; coloana în code point-uri). */
export interface Span {
  line: number;
  col: number;
}

export type RefKind = "concept" | "paper" | "agent";

/**
 * Emoji-ul canonic al fiecărui cuvânt cheie, folosit la afișare (`/parse`, trace).
 * Sintaxa propriu-zisă e definită în grammar/kn.peggy.
 */
export const KEYWORD_EMOJI: Readonly<Record<string, string>> = {
  concept: "💡",
  paper: "📄",
  agent: "🧬",
  persona: "📜",
  select: "🔀",
  sequence: "➡️",
  when: "❓",
  do: "⚡",
};

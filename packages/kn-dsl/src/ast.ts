import type { Span } from "./grammar.ts";

// AST-ul KN-DSL v0.2. Obiectele sunt JSON simplu: forma JSON a unui program
// (docs/kn-dsl.md §6) e chiar acest AST, iar `span` și `comments` sunt opționale,
// ca un nod construit din cod (de ex. dintr-un frontmatter) să fie valid.

// ── Valori ────────────────────────────────────────────────────────────────

/** `@A` sau `@A::@B::@C`: o referință la un `id` sau un simbol. */
export interface Ref {
  ref: string[];
}

/** O valoare simplă: șir (inclusiv text """..."""), număr, boolean sau referință. */
export type Value = string | number | boolean | Ref;

export type CompareOp = "==" | "!=" | ">" | "<" | ">=" | "<=" | "~" | "≈" | "has";

/** O expresie, în `condition:` (sau în orice atribut). */
export type Expr =
  | Value
  | { op: CompareOp; left: Expr; right: Expr }
  | { op: "and" | "or"; args: Expr[] }
  | { op: "not"; arg: Expr };

// ── Comenzi ───────────────────────────────────────────────────────────────

/**
 * Rânduri de comentariu, fără `#`. `null` = un rând gol între comentarii
 * (`""` e un comentariu gol, adică un rând care conține doar `#`).
 */
export type CommentLines = (string | null)[];

/** Comentariile atașate unui nod. Nu ajung niciodată la LLM. */
export interface Comments {
  /** Rândurile de deasupra nodului. */
  before?: CommentLines;
  /** Comentariul de la capătul rândului. */
  after?: string;
  /** Rândurile de la finalul corpului, înainte de `}`. */
  end?: CommentLines;
}

interface NodeBase {
  span?: Span;
  comments?: Comments;
  /** În sursă era un rând gol înaintea nodului (printerul îl păstrează). */
  blankBefore?: boolean;
}

export interface Attribute {
  /** Cheia, normalizată la litere mici. */
  key: string;
  value: Expr;
  span?: Span;
}

/** `[➡️] EMOJI(atribute) [ date ] { corp }` */
export interface Command extends NodeBase {
  kind: "command";
  /** Are `➡️` în față: e un pas, nu o declarație. */
  step: boolean;
  /** Emoji-ul, fără variation selector (U+FE0F). */
  emoji: string;
  /** Lipsă = fără `( )`. */
  attrs?: Attribute[];
  /** Lipsă = fără `[ ]`. */
  data?: Value[];
  /** Lipsă = fără `{ }`. */
  body?: Node[];
}

/** `➡️ @ID`: rulează pașii unui fragment. */
export interface Call extends NodeBase {
  kind: "call";
  target: Ref;
}

export type Node = Command | Call;

export interface Program {
  file: string;
  body: Node[];
  /** Comentariile de la începutul fișierului, despărțite de prima comandă printr-un rând gol. */
  header?: CommentLines;
  /** Comentariile de după ultima comandă. */
  footer?: CommentLines;
}

// ── Utilitare ─────────────────────────────────────────────────────────────

export function isRef(v: unknown): v is Ref {
  return typeof v === "object" && v !== null && Array.isArray((v as Ref).ref);
}

/** Valoarea unui atribut (cheia se caută fără majuscule). */
export function getAttr(cmd: Command, key: string): Expr | undefined {
  const k = key.toLowerCase();
  return cmd.attrs?.find((a) => a.key === k)?.value;
}

/** `id`-ul declarat de o comandă (`id: @NUME`), dacă are. */
export function getId(cmd: Command): string | undefined {
  const id = getAttr(cmd, "id");
  return isRef(id) && id.ref.length === 1 ? id.ref[0] : undefined;
}

/** Emoji-ul fără variation selector, pentru comparații. */
export function normalizeEmoji(emoji: string): string {
  return emoji.replace(/️/g, "");
}

/** Copie fără poziții din sursă: forma JSON „curată” a unui program sau nod. */
export function stripSpans<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (key, v) => (key === "span" ? undefined : v)),
  ) as T;
}

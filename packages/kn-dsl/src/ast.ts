import type { Span } from "./grammar.ts";

// AST-ul KN-DSL v0.3. Obiectele sunt JSON simplu: forma JSON a unui program
// (docs/kn-dsl.md §6) e chiar acest AST, iar `span` și `comments` sunt opționale,
// ca un nod construit din cod (de ex. dintr-un frontmatter) să fie valid.

// ── Valori ────────────────────────────────────────────────────────────────

/** `@A` sau `@A::@B::@C`: o referință la un `id` sau un simbol. */
export interface Ref {
  ref: string[];
}

/** O valoare simplă: șir (inclusiv text """..."""), număr, boolean sau referință. */
export type Value = string | number | boolean | Ref;

export type CompareOp =
  "==" | "!=" | ">" | "<" | ">=" | "<=" | "~" | "≈" | "has";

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

/**
 * `➡️ @ID(arg: valoare)`: rulează pașii unui fragment (un apel de funcție).
 * Fără `➡️`, `@ID(arg: valoare)` pune conținutul fragmentului în locul apelului, la
 * încărcare (un șablon). Argumentele se citesc în fragment cu `@ARGS::@NUME`.
 */
export interface Call extends NodeBase {
  kind: "call";
  /** Are `➡️` în față: rulează pașii; altfel, conținutul se desface la încărcare. */
  step: boolean;
  target: Ref;
  /** Lipsă = fără `( )`. */
  args?: Attribute[];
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

/**
 * Cheile pe care le folosește interpretorul, cu numele lor în română. O cheie se poate
 * scrie în oricare limbă, cu sau fără diacritice: `condiție:` e același lucru cu `condition:`.
 */
export const KEY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  paper: ["foaie"],
  template: ["sablon"],
  actor: ["rol"],
  table: ["tabel"],
  key: ["cheie"],
  each: ["fiecare", "foreach", "for_each", "pentru_fiecare"],
  for: ["pentru"],
  param: ["parametru", "parameter"],
  file: ["fisier"],
  source: ["sursa"],
  temperature: ["temperatura"],
  type: ["tip"],
  to: ["catre"],
  from: ["de_la", "din"],
  content: ["continut"],
  set: ["variabila"],
  value: ["valoare"],
  target: ["tinta"],
  query: ["cautare"],
  limit: ["limita"],
  event: ["eveniment"],
  condition: ["conditie"],
  anchor: ["ancora"],
  on: ["la"],
  listener: ["canal"],
  intent: ["intentie"],
  stance: ["atitudine"],
  critical: ["critic"],
  op: ["operatie"],
  part: ["parte"],
  status: ["stare"],
  semantic: ["sens", "dupa_sens"],
  memory: ["memorie"],
  digests: ["rezumate"],
  journal: ["jurnal"],
  best: ["cel_mai_potrivit", "cea_mai_potrivita"],
};

const CANONICAL = new Map(
  Object.entries(KEY_ALIASES).flatMap(([key, aliases]) =>
    aliases.map((a) => [a, key] as const),
  ),
);

/** O cheie fără majuscule și diacritice, iar un alias devine cheia lui: `Condiție` → `condition`. */
export function canonicalKey(key: string): string {
  const k = key
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/-/g, "_");
  return CANONICAL.get(k) ?? k;
}

/** Valoarea unui atribut (cheia se caută fără majuscule, în oricare limbă). */
export function getAttr(
  cmd: { attrs?: Attribute[] },
  key: string,
): Expr | undefined {
  const k = canonicalKey(key);
  return cmd.attrs?.find((a) => canonicalKey(a.key) === k)?.value;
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

/** Acțiunile care, în corpul unei ancore `⚓️`, sunt pași și fără `➡️`. */
const IMPLICIT_STEPS = new Set(["💬", "🧬", "📌", "📡", "🔀"]);

/**
 * În corpul unei ancore `⚓️` (o regulă sau o ramură), `💬 🧬 📌 📡 🔀` sunt pași și fără
 * `➡️`: acolo nu au alt sens. Un `🔀(on: ...)` rămâne regulă; apelurile `@F` își păstrează
 * `➡️` (fără el, conținutul fragmentului se desface pe loc).
 */
export function isImplicitStep(parent: Command, child: Node): boolean {
  const bare = (e: string) => e.replace(/\uFE0F/g, "");
  return (
    bare(parent.emoji) === "⚓" &&
    child.kind === "command" &&
    IMPLICIT_STEPS.has(bare(child.emoji)) &&
    !(child.emoji === "🔀" && getAttr(child, "on") !== undefined)
  );
}

/** Pune `step: true` pe pașii impliciți din corpurile ancorelor (vezi `isImplicitStep`). */
export function markImplicitSteps(nodes: readonly Node[]): void {
  for (const node of nodes) {
    if (node.kind !== "command" || !node.body) continue;
    for (const child of node.body)
      if (isImplicitStep(node, child)) child.step = true;
    markImplicitSteps(node.body);
  }
}

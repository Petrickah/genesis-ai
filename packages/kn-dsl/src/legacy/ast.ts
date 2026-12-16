/** Poziția unui element în fișierul sursă (1-based; coloana în code point-uri). */
export interface Span {
  line: number;
  col: number;
}

export type RefKind = "concept" | "paper" | "agent";

// ── Valori ────────────────────────────────────────────────────────────────

export type Value =
  | { kind: "string"; value: string; span: Span }
  | { kind: "ident"; value: string; span: Span }
  | { kind: "number"; value: number; span: Span }
  | { kind: "ref"; refKind: RefKind; id: string; span: Span };

export type RefValue = Extract<Value, { kind: "ref" }>;

/** `@nume valoare, valoare, ...` */
export interface Attribute {
  name: string;
  values: Value[];
  span: Span;
}

// ── Declarații top-level ──────────────────────────────────────────────────

/** 💡 Concept — forma atomică de informație. */
export interface ConceptDecl {
  kind: "concept";
  name: string;
  attributes: Attribute[];
  text: string;
  span: Span;
}

/** 📄 White paper — o fișă care leagă mai multe concepte. */
export interface PaperDecl {
  kind: "paper";
  name: string;
  attributes: Attribute[];
  text: string;
  span: Span;
}

/** 🧬 Agent — persona + comportament (behavior tree). */
export interface AgentDecl {
  kind: "agent";
  name: string;
  attributes: Attribute[];
  persona: string;
  /** Rădăcina arborelui; mai multe noduri la nivel de agent devin un `sequence` implicit. */
  behavior: BehaviorNode | null;
  span: Span;
}

export type Declaration = ConceptDecl | PaperDecl | AgentDecl;

export interface Program {
  file: string;
  declarations: Declaration[];
}

// ── Behavior tree ─────────────────────────────────────────────────────────

/** 🔀 Rulează copiii în ordine până la primul succes. */
export interface SelectNode {
  kind: "select";
  children: BehaviorNode[];
  span: Span;
}

/** ➡️ Rulează copiii în ordine; se oprește la primul eșec. */
export interface SequenceNode {
  kind: "sequence";
  children: BehaviorNode[];
  span: Span;
}

export type ConditionOp = "~" | "=" | "has";

/** ❓ `input ~ "regex"`, `input has 💡concept`, `habitat = mutants` */
export interface ConditionNode {
  kind: "condition";
  subject: string;
  op: ConditionOp;
  value: Value;
  span: Span;
}

/** ⚡ `ask "..."`, `say "..."`, `recall 💡concept` */
export interface ActionNode {
  kind: "action";
  verb: string;
  args: Value[];
  span: Span;
}

export type BehaviorNode =
  SelectNode | SequenceNode | ConditionNode | ActionNode;

// ── Utilitare ─────────────────────────────────────────────────────────────

export function getAttribute(
  decl: { attributes: Attribute[] },
  name: string,
): Value[] {
  return decl.attributes.find((a) => a.name === name)?.values ?? [];
}

/** Valorile unui atribut ca text simplu (string/ident/number → text, ref → id). */
export function getAttributeStrings(
  decl: { attributes: Attribute[] },
  name: string,
): string[] {
  return getAttribute(decl, name).map(valueToString);
}

export function valueToString(v: Value): string {
  return v.kind === "ref" ? v.id : String(v.value);
}

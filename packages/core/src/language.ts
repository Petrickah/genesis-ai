// Limbajul unui workspace: registrul încorporat (schema.ts) plus schemele `🧱` scrise în
// workspace. O schemă `🧱(facet: "Abilitate", emoji: "🩺")` dă unei fațete atribute,
// valori cu sens, o listă și un rost pentru agent; `🧱(op: "NUME")` descrie atributele unei
// operații proprii. Verificarea, promptul, consola și editorul citesc toate de aici.
import {
  attrsFor as builtinAttrs,
  canonicalKey,
  COMMON_ATTRS,
  emojiSpec as builtinEmoji,
  getAttr,
  isRef,
  nameKeys,
  opSpec as builtinOp,
  OPS,
  SNIPPETS,
  SYMBOLS,
  type AttrSpec,
  type AttrType,
  type Command,
  type EmojiSpec,
  type Node,
  type OpSpec,
  type Snippet,
  type SymbolSpec,
  uniqueAttrs,
  type Value,
} from "@genesis/kn-dsl";
import { checkNotation, checkRule, type DiceRule } from "./dice.ts";
import { STRUCT, textOf, type FieldType, type Member } from "./members.ts";
import { attrText, commandsOf, E } from "./workspace.ts";

/** Felurile unei scheme `🧱`, după prima ei cheie. */
export const SCHEMA_KINDS = [
  "struct",
  "facet",
  "op",
  "function",
  "dice",
] as const;
export type SchemaKind = (typeof SCHEMA_KINDS)[number];

const ATTR_TYPES: readonly AttrType[] = [
  "text",
  "number",
  "bool",
  "ref",
  "expr",
  "list",
  "any",
];

/** Lista dintre `[ ]` a unei fațete: `📥(data: "text", label: "Instrucțiune", doc: ...)`. */
export interface DataSpec {
  type: AttrType;
  label?: string;
  doc?: string;
}

/** O fațetă descrisă de o schemă din workspace. */
export interface FacetSchema {
  emoji: string;
  /** Cum se scrie emoji-ul în schemă (cu variation selector, dacă are). */
  display: string;
  /** Numele fațetei (`facet: "Abilitate"`). */
  name: string;
  /** Sensul fațetei (`📝` din corpul schemei). */
  doc: string;
  attrs: AttrSpec[];
  data?: DataSpec;
  /** Câmpurile de stare ale fiecărei fațete de felul acesta (`📌` în schemă). */
  fields: FacetField[];
  /** Atributul care dă numele fațetei pentru `::@` (`name: "type"`). */
  nameAttr?: string;
  symbol?: string;
  strict: boolean;
  cmd: Command;
  /** Codul fațetei (`file: "reguli.ts"`): ce face când e chemată cu `➡️`. */
  file?: string;
  /** Cum apare în prompt: șablonul `text: "{role} … {data}"`. */
  text?: string;
  /** `prompt: false`: fațeta e metadată (⏱️, 🛡️), nu intră în prompt nicăieri. */
  hidden?: boolean;
  /** `📥(param:, call: true)`: ce primește fațeta când e chemată (`➡️ @ID(reply: …)`). */
  callParams: AttrSpec[];
  /** Pașii `➡️` ai schemei: ce face fațeta chemată. Fără ei, un speech către utilizator. */
  steps: Node[];
}

/** Un câmp de stare al unei fațete: `📌(set: "READY_AT", value: 0)` în schemă. */
export type FacetField = Member & { kind: "field" };

/** O funcție din expresii: a limbajului (`roll`, `max`), un zar sau una din workspace. */
export interface FunctionSpec {
  name: string;
  doc: string;
  params: AttrSpec[];
  /** Primește oricâte argumente (`max(a, b, c)`). */
  variadic?: boolean;
  /** Un argument în plus, opțional, la final: eticheta aruncării. */
  label?: boolean;
  kind: "builtin" | "dice" | "function";
  /** Zarul: notația (cu `{n}` / `N` pentru parametri) și regulile `🎯`. */
  dice?: { roll?: string; rules: DiceRule[] };
  cmd?: Command;
  /** Codul funcției sau al zarului (`file: "reguli.ts"`). */
  file?: string;
}

/** Funcțiile limbajului. */
export const BUILTIN_FUNCTIONS: readonly FunctionSpec[] = [
  {
    name: "roll",
    doc: "aruncă zarurile din notație: 1d20+4, 2d20kh1, 4d6kh3, 1d10!, 6d6>=5, 4dF",
    params: [
      { name: "notation", type: "text", required: true, doc: "notația" },
    ],
    label: true,
    kind: "builtin",
  },
  {
    name: "min",
    doc: "cea mai mică valoare",
    params: [{ name: "a", type: "number", required: true }],
    variadic: true,
    kind: "builtin",
  },
  {
    name: "max",
    doc: "cea mai mare valoare",
    params: [{ name: "a", type: "number", required: true }],
    variadic: true,
    kind: "builtin",
  },
  {
    name: "floor",
    doc: "partea întreagă (în jos)",
    params: [{ name: "x", type: "number", required: true }],
    kind: "builtin",
  },
  {
    name: "count",
    doc: "câte valori are o listă",
    params: [{ name: "list", type: "list", required: true }],
    kind: "builtin",
  },
  {
    name: "random",
    doc: "o valoare la întâmplare dintr-o listă (cu generatorul zarurilor)",
    params: [{ name: "list", type: "list", required: true }],
    kind: "builtin",
  },
];

/** O operație `🧬` proprie, cu schema ei. */
export interface OpSchema extends OpSpec {
  cmd: Command;
  /** Codul operației (`file: "ops.ts"`); fără el, `ops/<nume>.ts`. */
  file?: string;
}

/** O problemă găsită în schemele workspace-ului (o raportează Workspace). */
export interface SchemaProblem {
  cmd: Command;
  message: string;
  severity: "error" | "warning";
  token?: string;
}

/** Felul unei scheme `🧱`: prima cheie de fel dintre atributele ei. */
export function schemaKind(cmd: Command): SchemaKind | undefined {
  for (const a of cmd.attrs ?? []) {
    const k = canonicalKey(a.key);
    if ((SCHEMA_KINDS as readonly string[]).includes(k)) return k as SchemaKind;
  }
  return undefined;
}

/** Emoji-ul fără variation selector, cum apare în AST. */
export function bareEmoji(emoji: string): string {
  return emoji.replace(/\uFE0F/g, "");
}

export class Language {
  readonly facets = new Map<string, FacetSchema>();
  readonly ops = new Map<string, OpSchema>();
  /** Funcțiile din workspace (zaruri, funcții), după nume fără majuscule. */
  readonly functions = new Map<string, FunctionSpec>();
  readonly problems: SchemaProblem[] = [];
  private codeOf: (cmd: Command) => string | undefined = () => undefined;

  /** Schemele din comenzile date (tot arborele: `children` dă corpul și importurile). */
  static build(
    roots: readonly Node[],
    children: (cmd: Command) => Node[],
    codeOf: (cmd: Command) => string | undefined = () => undefined,
    /** Corpul unei scheme, cu ce moștenește din alte scheme (implicit: `children`). */
    bodyOf: (cmd: Command) => Node[] = children,
  ): Language {
    const lang = new Language();
    lang.codeOf = codeOf;
    const walk = (nodes: readonly Node[]) => {
      for (const cmd of commandsOf(nodes)) {
        // un model (`template: true`) doar se moștenește: nu adaugă nimic la limbaj
        if (
          cmd.emoji === STRUCT &&
          !cmd.step &&
          getAttr(cmd, "template") !== true
        )
          lang.add(cmd, bodyOf(cmd), children(cmd));
        walk(children(cmd));
      }
    };
    walk(roots);
    return lang;
  }

  private problem(
    cmd: Command,
    message: string,
    token?: string,
    severity: "error" | "warning" = "error",
  ): void {
    this.problems.push({
      cmd,
      message,
      severity,
      ...(token !== undefined && { token }),
    });
  }

  private add(cmd: Command, body: Node[], own: Node[] = body): void {
    const kind = schemaKind(cmd);
    if (!kind) {
      this.problem(
        cmd,
        `🧱 cere felul schemei: struct:, facet:, op:, function: sau dice:`,
        STRUCT,
      );
      return;
    }
    if (kind === "facet") this.addFacet(cmd, body, own);
    else if (kind === "op") this.addOp(cmd, body);
    else if (kind === "dice") this.addDice(cmd, body);
    else if (kind === "function") this.addFunction(cmd, body);
  }

  /** `🧱(function: "modificator", file: "reguli.ts") { 📥(param: "scor", type: "number") }` */
  private addFunction(cmd: Command, body: Node[]): void {
    const name = attrText(cmd, "function") ?? "";
    if (!this.functionName(cmd, name, "function")) return;
    const file = this.codeOf(cmd);
    if (!file) {
      this.problem(
        cmd,
        `🧱(function: "${name}") cere file: un fișier .ts cu funcția ${name}`,
        "function",
      );
      return;
    }
    this.functions.set(name.toLowerCase(), {
      name,
      doc: docOf(body) || `funcția ${name} (${file.split(/[\\/]/).at(-1)})`,
      params: this.params(cmd, body, false).attrs,
      kind: "function",
      cmd,
      file,
    });
  }

  /** `🧱(dice: "verificare", roll: "1d10") { 🎯(on: 10, then: "+1d10", label: "critic") }` */
  private addDice(cmd: Command, body: Node[]): void {
    const name = attrText(cmd, "dice") ?? "";
    if (!this.functionName(cmd, name, "dice")) return;
    const notation = attrText(cmd, "roll");
    const file = this.codeOf(cmd);
    if (notation === undefined && !file) {
      this.problem(
        cmd,
        `🧱(dice: "${name}") cere roll: (notația, ex. "1d20")`,
        "dice",
      );
      return;
    }
    const params = this.params(cmd, body, false).attrs;
    const short = attrText(cmd, "param");
    if (short !== undefined && !params.some((p) => p.name === short))
      params.push({
        name: short,
        type: "number",
        required: true,
        schema: true,
      });
    const bad =
      notation === undefined
        ? undefined
        : checkNotation(withParams(notation, params, () => 1));
    if (bad) {
      this.problem(cmd, `roll: "${notation}": ${bad}`, notation);
      return;
    }
    const rules: DiceRule[] = [];
    for (const r of commandsOf(body).filter(
      (c) => c.emoji === TARGET && !c.step,
    )) {
      const on = getAttr(r, "on");
      const then = attrText(r, "then") ?? "keep";
      const label = attrText(r, "label");
      if (typeof on !== "string" && typeof on !== "number") {
        this.problem(r, `🎯 cere on: (o față: 10, ">=19")`, TARGET);
        continue;
      }
      const rule: DiceRule = {
        on,
        then,
        ...(label !== undefined && { label }),
      };
      const problem = checkRule(rule);
      if (problem) this.problem(r, `🎯 ${problem}`, String(on));
      else rules.push(rule);
    }
    this.functions.set(name.toLowerCase(), {
      name,
      doc: docOf(body) || (notation ? `aruncă ${notation}` : `zarul ${name}`),
      params,
      label: true,
      kind: "dice",
      dice: { ...(notation !== undefined && { roll: notation }), rules },
      cmd,
      ...(file && { file }),
    });
  }

  /** Numele unei funcții noi: un identificator, nefolosit de limbaj sau de altă schemă. */
  private functionName(cmd: Command, name: string, key: string): boolean {
    if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) {
      this.problem(
        cmd,
        `${key}: "${name}" trebuie să fie un nume de funcție (litere, cifre, _), ca să-l chemi: ${name || "nume"}()`,
        name || key,
      );
      return false;
    }
    const low = name.toLowerCase();
    if (
      BUILTIN_FUNCTIONS.some((f) => f.name === low) ||
      ["and", "or", "not", "has", "true", "false"].includes(low)
    ) {
      this.problem(cmd, `${name}() e o funcție a limbajului`, name);
      return false;
    }
    if (this.functions.has(low)) {
      this.problem(cmd, `${name}() are deja o schemă`, name);
      return false;
    }
    return true;
  }

  /** Atributele declarate cu `📥(param:)` și lista `📥(data:)`. */
  private params(
    cmd: Command,
    body: Node[],
    strict: boolean,
  ): { attrs: AttrSpec[]; data?: DataSpec } {
    const attrs: AttrSpec[] = [];
    let data: DataSpec | undefined;
    for (const p of commandsOf(body).filter(
      (c) => c.emoji === E.param && !c.step,
    )) {
      const param = attrText(p, "param");
      const dataType = attrText(p, "data");
      const doc = attrText(p, "doc");
      if (dataType !== undefined) {
        if (!(ATTR_TYPES as readonly string[]).includes(dataType)) {
          this.problem(
            p,
            `data: "${dataType}" nu e un tip (${ATTR_TYPES.join(", ")})`,
            dataType,
          );
          continue;
        }
        const label = attrText(p, "label");
        data = {
          type: dataType as AttrType,
          ...(label !== undefined && { label }),
          ...(doc !== undefined && { doc }),
        };
        continue;
      }
      if (!param) continue; // îl raportează verificarea fișierului
      const type = attrText(p, "type") ?? "any";
      if (!(ATTR_TYPES as readonly string[]).includes(type)) {
        this.problem(
          p,
          `type: "${type}" nu e un tip de atribut (${ATTR_TYPES.join(", ")})`,
          type,
        );
        continue;
      }
      const name = canonicalKey(param);
      // un nume care e alias al unei chei de limbaj își schimbă numele peste tot
      // (`date` → `data`, lista dintre [ ]): în KN, în prompt și în codul .ts
      const plainName = param
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase();
      if (name !== plainName)
        this.problem(
          p,
          `«${param}» e un alt nume al cheii de limbaj «${name}»: parametrul se va numi «${name}» peste tot (în KN și în cod); alege un nume care nu e cheie de limbaj`,
          param,
          "warning",
        );
      if (attrs.some((x) => x.name === name)) {
        this.problem(
          p,
          `«${param}» e declarat de două ori în ${schemaTitle(cmd)}`,
          param,
        );
        continue;
      }
      const values: string[] = [];
      const docs: Record<string, string> = {};
      for (const row of commandsOf(p.body ?? []).filter(
        (c) => c.emoji === E.row,
      )) {
        const key = getAttr(row, "key");
        if (key === undefined || isRef(key) || typeof key === "object")
          continue;
        values.push(String(key));
        const d = attrText(row, "doc");
        if (d !== undefined) docs[String(key)] = d;
      }
      attrs.push({
        name,
        type: type as AttrType,
        schema: true,
        strict,
        ...(getAttr(p, "required") === true && { required: true }),
        ...(getAttr(p, "call") === true && { call: true }),
        ...(doc !== undefined && { doc }),
        ...(values.length && { values }),
        ...(Object.keys(docs).length && { docs }),
      });
    }
    return { attrs, ...(data && { data }) };
  }

  private addFacet(cmd: Command, body: Node[], own: Node[]): void {
    const name = attrText(cmd, "facet") ?? "";
    const display = attrText(cmd, "emoji");
    if (!display) {
      this.problem(
        cmd,
        `🧱(facet: "${name}") cere emoji: (al fațetei)`,
        "facet",
      );
      return;
    }
    const emoji = bareEmoji(display);
    const builtin = builtinEmoji(emoji);
    if (builtin && !builtin.facet) {
      this.problem(
        cmd,
        `${display} e o comandă a limbajului (${builtin.name}); o schemă poate descrie doar o fațetă`,
        display,
      );
      return;
    }
    const other = this.facets.get(emoji);
    if (other) {
      this.problem(
        cmd,
        `${display} are deja o schemă: «${other.name}»`,
        display,
      );
      return;
    }
    const strict = getAttr(cmd, "strict") === true;
    const { attrs: all, data } = this.params(cmd, body, strict);
    // 📥(call: true): parametrii apelului (➡️ @FATETA(reply: …)), nu ai declarației
    const attrs = all.filter((x) => !x.call);
    const callParams = all.filter((x) => x.call);
    // pașii ➡️ ai schemei: ce face fațeta când e chemată (cei scriși pe ea, nu moșteniți)
    const steps = own.filter((n) => n.kind === "call" || n.step);
    const nameAttr = attrText(cmd, "name");
    const key = nameAttr === undefined ? undefined : canonicalKey(nameAttr);
    if (key !== undefined && !attrs.some((x) => x.name === key))
      this.problem(
        cmd,
        `name: "${nameAttr}" nu e un atribut declarat de schemă (are: ${attrs.map((x) => x.name).join(", ") || "niciunul"})`,
        nameAttr,
      );
    const symbol = attrText(cmd, "symbol");
    const fields: FacetField[] = [];
    for (const c of commandsOf(body).filter(
      (c) => c.emoji === E.state && !c.step,
    )) {
      const set = attrText(c, "set");
      if (!set) continue;
      const type = attrText(c, "type") as FieldType | undefined;
      const value =
        getAttr(c, "value") ?? (type === "list" ? (c.data ?? []) : undefined);
      fields.push({
        name: set,
        kind: "field",
        cmd: c,
        ...(value !== undefined && { value }),
        ...(type && { type }),
        from: name,
      });
    }
    this.facets.set(emoji, {
      fields,
      emoji,
      display,
      name,
      doc: docOf(body),
      attrs,
      ...(data && { data }),
      ...(key !== undefined && { nameAttr: key }),
      ...(symbol !== undefined && { symbol }),
      strict,
      cmd,
      ...(this.codeOf(cmd) && { file: this.codeOf(cmd) }),
      ...(attrText(cmd, "text") && { text: attrText(cmd, "text") }),
      ...(getAttr(cmd, "prompt") === false && { hidden: true }),
      callParams,
      steps,
    });
  }

  private addOp(cmd: Command, body: Node[]): void {
    const name = (attrText(cmd, "op") ?? "").toUpperCase();
    if (!name) return;
    if (builtinOp(name)) {
      this.problem(
        cmd,
        `${name} e o operație a limbajului; schema ei nu se poate schimba`,
        attrText(cmd, "op"),
      );
      return;
    }
    if (this.ops.has(name)) {
      this.problem(
        cmd,
        `operația ${name} are deja o schemă`,
        attrText(cmd, "op"),
      );
      return;
    }
    const { attrs } = this.params(cmd, body, getAttr(cmd, "strict") === true);
    const file = this.codeOf(cmd);
    this.ops.set(name, {
      name,
      doc: docOf(body),
      attrs,
      cmd,
      ...(file && { file }),
    });
  }

  // ── Ce văd ceilalți ───────────────────────────────────────────────────

  /** Schema unei fațete (după emoji, cu sau fără variation selector). */
  facet(emoji: string): FacetSchema | undefined {
    return this.facets.get(bareEmoji(emoji));
  }

  /** Descrierea unui emoji: din schema workspace-ului, altfel din limbaj. */
  emojiSpec(emoji: string): EmojiSpec | undefined {
    const f = this.facet(emoji);
    if (!f) return builtinEmoji(emoji);
    return {
      emoji: f.emoji,
      name: f.name,
      runnable: !!f.file,
      open: false,
      facet: true,
      doc: f.doc || `fațeta ${f.name} (schemă din workspace)`,
      attrs: f.attrs,
      names: f.nameAttr ? [f.nameAttr] : [],
    };
  }

  /** Descrierea unei operații: a limbajului sau una proprie, cu schemă. */
  opSpec(name: string): OpSpec | undefined {
    return builtinOp(name) ?? this.ops.get(name.toUpperCase());
  }

  /** Atributele valide ale unei comenzi (cu cele comune și ale operației). */
  attrsFor(emoji: string, op?: string): AttrSpec[] {
    if (!this.facet(emoji) && !(op && this.ops.has(op.toUpperCase())))
      return builtinAttrs(emoji, op);
    return uniqueAttrs([
      ...(this.emojiSpec(emoji)?.attrs ?? []),
      ...COMMON_ATTRS,
      ...(op ? (this.opSpec(op)?.attrs ?? []) : []),
    ]);
  }

  /** O funcție după nume: a limbajului sau din workspace. */
  func(name: string): FunctionSpec | undefined {
    const low = name.toLowerCase();
    return (
      BUILTIN_FUNCTIONS.find((f) => f.name === low) ?? this.functions.get(low)
    );
  }

  /** Toate funcțiile, pentru completare. */
  allFunctions(): FunctionSpec[] {
    return [...BUILTIN_FUNCTIONS, ...this.functions.values()];
  }

  /** Toate operațiile cunoscute: ale limbajului și cele cu schemă. */
  allOps(): OpSpec[] {
    return [...OPS, ...this.ops.values()];
  }

  /** `\cuvânt` → simbol: ale limbajului, plus fațetele cu `symbol:`. */
  get symbols(): SymbolSpec[] {
    const own = [...this.facets.values()]
      .filter((f) => f.symbol)
      .map((f) => ({
        symbol: f.display,
        words: [f.symbol!.toLowerCase()],
        doc: `${f.name}${f.doc ? `: ${f.doc}` : ""}`,
      }));
    return [...own, ...SYMBOLS];
  }

  /** Șabloanele de completare: ale limbajului, plus câte unul pe fațetă. */
  get snippets(): Snippet[] {
    const own = [...this.facets.values()].map((f) => {
      let n = 0;
      const required = f.attrs.filter((x) => x.required);
      const attrs = required
        .map(
          (x) =>
            `${x.name}: ${x.type === "number" || x.type === "bool" ? `\${${++n}}` : x.values?.length ? `"\${${++n}|${x.values.map(escapeChoice).join(",")}|}"` : `"\${${++n}}"`}`,
        )
        .join(", ");
      const data = f.data
        ? ` [ ${f.data.type === "text" ? `"\${${++n}}"` : `\${${++n}}`} ]`
        : "";
      return {
        words: [...(f.symbol ? [f.symbol.toLowerCase()] : []), wordOf(f.name)],
        label: `${f.display} ${f.name}`,
        body: `${f.display}${attrs || !f.data ? `(${attrs})` : ""}${data}`,
        doc: f.doc || `fațeta ${f.name}`,
      };
    });
    return [...own, ...SNIPPETS];
  }
}

/** Emoji-ul unei reguli de zar. */
export const TARGET = "🎯";

/**
 * Notația unui zar cu parametri: `{n}` sau `N` lipit de `d` (`Nd6>=5`) devin valoarea
 * parametrului `n`.
 */
export function withParams(
  notation: string,
  params: readonly AttrSpec[],
  value: (name: string, i: number) => number,
): string {
  let out = notation;
  params.forEach((p, i) => {
    const v = String(value(p.name, i));
    out = out
      .replaceAll(`{${p.name}}`, v)
      .replace(
        new RegExp(`(?<![\\p{L}])${p.name.toUpperCase()}(?=d)`, "gu"),
        v,
      );
  });
  return out;
}

/** Titlul unei scheme, pentru mesaje. */
function schemaTitle(cmd: Command): string {
  const kind = schemaKind(cmd);
  return kind ? `${kind} „${attrText(cmd, kind) ?? ""}”` : "schemă";
}

/** Sensul unei scheme: textul `📝` din corp. */
function docOf(body: Node[]): string {
  return commandsOf(body)
    .filter((c) => c.emoji === E.note && !c.step)
    .map((c) => textOf(c))
    .filter(Boolean)
    .join(" ");
}

/** Un cuvânt de completare din numele fațetei: „Abilitate de luptă” → abilitate_de_lupta. */
function wordOf(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_|_$/g, "");
}

function escapeChoice(v: string): string {
  return v.replace(/[,|$}\\]/g, "\\$&");
}

/** Tipul unei valori literale, ca să se compare cu tipul unui atribut din schemă. */
export function literalType(v: unknown): AttrType | undefined {
  if (v === undefined || v === null) return undefined;
  if (isRef(v as Value)) return "ref";
  if (typeof v === "string") return "text";
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "bool";
  return "expr";
}

/** Valoarea se potrivește cu tipul declarat? (`any`/`expr` primesc orice.) */
export function fitsAttrType(type: AttrType, actual: AttrType): boolean {
  if (type === "any" || type === "expr" || actual === "expr") return true;
  return type === actual;
}

/** Numele unei comenzi, după Convenția Krakoan (vezi `commandName`). */
export interface CommandName {
  /** Atributul care dă numele, dacă e scris (cheia canonică). */
  key?: string;
  /** Valoarea lui, sau numele implicit al comenzii (`spec.name`: „keys”, „stance”). */
  value: string;
  /** Numele nu e scris: comanda poartă numele implicit. */
  implicit: boolean;
}

/**
 * Numele unei comenzi: primul atribut dintre cheile de nume ale emoji-ului (`concept:`,
 * `set:`, felul unui `👤`), altfel numele implicit. `undefined` pentru o comandă fără nume
 * (`💬`, `🔀`, `🔗`, o fațetă cu schemă fără `name:`).
 */
export function commandName(
  cmd: Command,
  lang: Language,
): CommandName | undefined {
  const spec = lang.emojiSpec(cmd.emoji);
  if (!spec) return undefined;
  const keys = nameKeys(spec);
  if (!keys.length) return undefined;
  const attr = cmd.attrs?.find((a) => keys.includes(canonicalKey(a.key)));
  if (!attr) return { value: spec.name, implicit: true };
  const v = attr.value;
  return {
    key: canonicalKey(attr.key),
    value: isRef(v) ? v.ref.join("::") : String(v),
    implicit: false,
  };
}

// Membrii: ce se citește după `::@`. Orice comandă e o structură. Tabelul are rânduri,
// rândul are coloane, iar o entitate are atribute, câmpuri (variabilele `📌`, cu cele
// din tipul ei `🧱`), copii (cu id, sau fără, după titlu: `🗂️(table: "Legi")` → `::@LEGI`)
// și fațete numite după primul lor atribut (`💉(ability: "BYPASS")` → `::@BYPASS`). Același model îl folosesc runtime-ul, lint-ul,
// `/explică` și editorul.
import {
  canonicalKey,
  getAttr,
  getId,
  isRef,
  type Command,
  type Expr,
  type Value,
} from "@genesis/kn-dsl";
import { lineageOf, sourcesOf } from "./inherit.ts";
import type { Language } from "./language.ts";
import { attrText, commandsOf, E, type Workspace } from "./workspace.ts";

/** Emoji-ul unui tip de date. */
export const STRUCT = "🧱";

/** Tipul valorii unui câmp `📌(type: ...)`. */
export type FieldType = "text" | "number" | "bool" | "ref" | "list";
export const FIELD_TYPES: readonly FieldType[] = [
  "text",
  "number",
  "bool",
  "ref",
  "list",
];

/** Un membru al unei comenzi: ce dă `@X::@NUME`. */
export interface Member {
  /** Numele, cum se scrie după `::@` (variabilele: exact ca în `set:`). */
  name: string;
  kind: "attr" | "field" | "child" | "facet" | "row" | "column" | "text";
  /** Comanda din spatele membrului: copilul, fațeta, rândul sau `📌`-ul câmpului. */
  cmd?: Command;
  /** Valoarea scrisă în fișier: atributul, valoarea implicită a câmpului, coloana. */
  value?: Expr | Value[];
  /** Tipul câmpului (`📌(type: ...)`). */
  type?: FieldType;
  /** Un câmp al unui tip `🧱` fără valoare implicită: obiectul trebuie să-l dea. */
  required?: boolean;
  /** Pentru câmpuri: id-ul tipului `🧱` din care vine (lipsă = propriu). */
  from?: string;
  /** Id-ul modelului din care e moștenit (`🔗(type: "Inheritance")`); lipsă = propriu. */
  inherited?: string;
}

// (leneș: `E` vine din workspace.ts, care importă și el modulul acesta)
/** Comenzile care nu sunt fațete de date: au alt rost (pași, reguli, legături, text). */
let notFacets: Set<string> | undefined;
const NOT_FACETS = () =>
  (notFacets ??= new Set<string>([
    E.keys,
    E.note,
    E.content,
    E.state,
    E.anchor,
    E.select,
    E.channel,
    E.signal,
    E.message,
    E.op,
    E.link,
    E.table,
    E.row,
    E.param,
    "🎯",
    E.paper,
    E.concept,
    E.agent,
    E.fragment,
    STRUCT,
  ]));

// (leneș, din același motiv)
let titled: Set<string> | undefined;
/** Intrările care au un titlu: fără `id:`, se ajunge la ele după titlu (`@X::@TITLU`). */
const TITLED = () =>
  (titled ??= new Set<string>([
    E.paper,
    E.concept,
    E.agent,
    E.fragment,
    E.table,
    STRUCT,
  ]));

/**
 * Numele unui copil fără `id:`, după titlul lui: `🗂️(table: "Fundamental Laws")` din
 * `@CONST` e `@CONST::@FUNDAMENTAL_LAWS`. Așa intrările dinăuntru n-au nevoie de id-uri
 * globale: id-ul îl au doar intrările de sus, restul se ating prin cale.
 */
export function childName(cmd: Command): string | undefined {
  if (cmd.step || getId(cmd) || !TITLED().has(cmd.emoji)) return undefined;
  const attr = cmd.attrs?.find((a) => typeof a.value === "string");
  const title = typeof attr?.value === "string" ? memberKey(attr.value) : "";
  return title || undefined;
}

/** Cheia după care se compară numele membrilor: fără majuscule, diacritice și cratime. */
export function memberKey(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_|_$/g, "");
}

/**
 * Numele unei fațete: valoarea primului ei atribut-text (`💉(ability: "X")` → `X`), sau a
 * atributului ales de schema ei (`🧱(facet:, name: "type")`).
 */
export function facetName(cmd: Command, lang?: Language): string | undefined {
  if (NOT_FACETS().has(cmd.emoji) || cmd.step || getId(cmd)) return undefined;
  const schema = lang?.facet(cmd.emoji);
  const key = schema?.nameAttr;
  // o fațetă cu schemă, fără `name:`, se numește după schemă: ⏱️ „Time” → @TIME
  if (schema && !key) return memberKey(schema.name) || undefined;
  const first = key
    ? cmd.attrs?.find((a) => canonicalKey(a.key) === key)
    : cmd.attrs?.find((a) => typeof a.value === "string");
  const name = first ? memberKey(String(first.value)) : "";
  return name || undefined;
}

/** Tipul `🧱` al unei comenzi (`type: @TIP`), al ei sau al modelului din care moștenește. */
export function structOf(ws: Workspace, cmd: Command): Command | undefined {
  for (const source of sourcesOf(cmd, ws)) {
    const type = getAttr(source, "type");
    if (!isRef(type) || type.ref.length !== 1) continue;
    const target = ws.entities.get(type.ref[0]!)?.cmd;
    return target?.emoji === STRUCT ? target : undefined;
  }
  return undefined;
}

/** Un câmp, dintr-un `📌` declarat (nu un pas). */
function field(cmd: Command, from?: string): Member | undefined {
  const name = attrText(cmd, "set");
  if (!name) return undefined;
  const type = attrText(cmd, "type") as FieldType | undefined;
  const value =
    getAttr(cmd, "value") ?? (type === "list" ? (cmd.data ?? []) : undefined);
  return {
    name,
    kind: "field",
    cmd,
    ...(value !== undefined && { value }),
    ...(type && { type }),
    ...(from !== undefined && value === undefined && { required: true }),
    ...(from !== undefined && { from }),
  };
}

/** Câmpurile unui tip `🧱`, în ordine (cu cele din tipurile pe care le extinde). */
export function fieldsOf(ws: Workspace, struct: Command): Member[] {
  const id = getId(struct) ?? "";
  return lineageOf(struct, ws)
    .kept.filter((k) => k.cmd.emoji === E.state)
    .map((k) => field(k.cmd, (k.from && getId(k.from)) ?? id))
    .filter((m): m is Member => !!m);
}

/** Variabilele `📌` declarate de o comandă, cu cele moștenite (`inherited`: din ce model). */
function ownFields(ws: Workspace, cmd: Command): Member[] {
  return lineageOf(cmd, ws)
    .kept.filter((k) => k.cmd.emoji === E.state)
    .map((k) => {
      const m = field(k.cmd);
      const from = k.from && getId(k.from);
      return m && from ? { ...m, inherited: from } : m;
    })
    .filter((m): m is Member => !!m);
}

/** Textul `📝`/`📂` din corp sau datele `[ ]` ale comenzii. */
export function textOf(cmd: Command): string {
  const data = (cmd.data ?? []).filter((v) => !isRef(v)).map(String);
  if (data.length) return data.join(" ");
  return commandsOf(cmd.body ?? [])
    .filter((c) => !c.step && (c.emoji === E.note || c.emoji === E.content))
    .flatMap((c) => (c.data ?? []).filter((v) => !isRef(v)).map(String))
    .join(" ");
}

/**
 * Membrii unei comenzi, în ordinea în care se caută: un câmp propriu îl acoperă pe cel
 * din tip; atributele, copiii și fațetele vin după câmpuri.
 */
export function membersOf(ws: Workspace, cmd: Command): Member[] {
  if (cmd.emoji === E.table)
    return ws
      .rowsOf(cmd)
      .map((r) => ({ name: r.key, kind: "row", cmd: r.cmd }));
  const out: Member[] = [];
  const seen = new Set<string>();
  const add = (m: Member) => {
    const k = memberKey(m.name);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(m);
  };
  if (cmd.emoji === E.row) {
    for (const a of cmd.attrs ?? [])
      if (canonicalKey(a.key) !== "key")
        add({ name: a.key, kind: "column", value: a.value });
  } else {
    for (const m of ownFields(ws, cmd)) add(m);
    // o fațetă cu schemă: câmpurile ei de stare (📌 în 🧱 facet:)
    for (const m of ws.language.facet(cmd.emoji)?.fields ?? []) add(m);
    const struct = structOf(ws, cmd);
    if (struct) for (const m of fieldsOf(ws, struct)) add(m);
    for (const a of cmd.attrs ?? []) {
      const k = canonicalKey(a.key);
      if (k === "id" || k === "file") continue;
      add({ name: a.key.toUpperCase(), kind: "attr", value: a.value });
    }
    for (const { cmd: child, from } of lineageOf(cmd, ws).kept) {
      const inherited = (from && getId(from)) || undefined;
      const extra = inherited ? { inherited } : {};
      const id = getId(child);
      if (id) add({ name: id, kind: "child", cmd: child, ...extra });
      else {
        const titled = childName(child);
        const name = titled ?? facetName(child, ws.language);
        if (name)
          add({ name, kind: titled ? "child" : "facet", cmd: child, ...extra });
      }
    }
  }
  const text = textOf(cmd);
  if (text) add({ name: "TEXT", kind: "text", value: text });
  return out;
}

/** Un membru după nume (fără majuscule și diacritice: `@X::@status` = `@X::@STATUS`). */
export function memberOf(
  ws: Workspace,
  cmd: Command,
  name: string,
): Member | undefined {
  const k = memberKey(name);
  return membersOf(ws, cmd).find((m) => memberKey(m.name) === k);
}

/** Fațetele cu același nume în aceeași comandă: ca să le deosebești, le trebuie `id:`. */
export function duplicateFacets(cmd: Command, lang?: Language): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const child of commandsOf(cmd.body ?? [])) {
    const name = facetName(child, lang);
    if (!name) continue;
    if (seen.has(name)) dup.add(name);
    seen.add(name);
  }
  return [...dup];
}

/** Tipul unei valori scrise în fișier, ca să se compare cu tipul câmpului. */
export function typeOfValue(
  v: Expr | Value[] | undefined,
): FieldType | undefined {
  if (v === undefined) return undefined;
  if (Array.isArray(v)) return "list";
  if (isRef(v)) return v.ref.length === 1 ? "ref" : undefined;
  if (typeof v === "string") return "text";
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "bool";
  return undefined;
}

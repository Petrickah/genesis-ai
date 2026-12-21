// Preludiul pentru codul unui workspace: `genesis types` scrie `genesis.d.ts` în rădăcina
// lui, cu API-ul GenesisAI (api.ts, copiat întocmai) și cu forma fiecărei scheme `🧱` scrise
// acolo: fațetele (atributele, cu valorile din `🔹` ca variante, lista dintre `[ ]`,
// fațetele din corp), funcțiile, zarurile și operațiile. În `.ts`:
//
//   import type { Facet } from "./genesis.d.ts";
//   export const frontmatter: Facet<"Frontmatter"> = { check(f) { … } };
//
// Editorul (TypeScript) știe atunci ce e `f.args.title` sau `f.facets.security?.args.type`.
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { canonicalKey, type AttrSpec, type AttrType } from "@genesis/kn-dsl";
import { camelName } from "./code.ts";
import {
  schemaKind,
  type DataSpec,
  type FacetSchema,
  type FunctionSpec,
  type Language,
  type OpSchema,
} from "./language.ts";
import { attrText, commandsOf } from "./workspace.ts";

/**
 * Scrie `genesis.d.ts` în rădăcina workspace-ului. Întoarce calea, sau `undefined` dacă
 * tipurile nu se pot genera aici (sursa API-ului lipsește).
 */
export async function writeWorkspaceTypes(ws: {
  root: string;
  language: Language;
}): Promise<string | undefined> {
  const text = workspaceTypes(ws.language);
  if (text === undefined) return undefined;
  const file = join(ws.root, TYPES_FILE);
  await writeFile(file, text);
  return file;
}

/** Numele fișierului, în rădăcina workspace-ului. */
export const TYPES_FILE = "genesis.d.ts";

/** Textul lui api.ts (`undefined` acolo unde sursa nu e lângă cod, de ex. în extensie). */
export function apiSource(): string | undefined {
  try {
    return readFileSync(new URL("./api.ts", import.meta.url), "utf8");
  } catch {
    return undefined;
  }
}

/** Numele din API, pe care o schemă nu le poate lua. */
const RESERVED = new Set([
  "StateValue",
  "Status",
  "StepResult",
  "Match",
  "OpContextApi",
  "OpContext",
  "FacetShape",
  "AnyFacet",
  "FacetView",
  "FacetHandle",
  "FacetRun",
  "FacetCode",
  "DiceResult",
  "FunctionCode",
  "DiceCode",
  "OpCode",
  "Facets",
  "Facet",
  "Functions",
  "Fn",
  "Dice",
  "Die",
  "Ops",
  "Op",
]);

/** Un nume de tip: „Scut Pragmatic” → `ScutPragmatic` (+ sufix). */
function typeName(name: string, suffix: string, taken: Set<string>): string {
  const camel = camelName(name) || "Fara";
  let out = camel[0]!.toUpperCase() + camel.slice(1) + suffix;
  if (/^\d/.test(out)) out = `_${out}`;
  while (RESERVED.has(out) || taken.has(out)) out += "_";
  taken.add(out);
  return out;
}

/** O cheie de proprietate: identificator, altfel între ghilimele. */
const prop = (key: string) =>
  /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(key) ? key : JSON.stringify(key);

/** Un comentariu JSDoc pe mai multe rânduri (sau nimic). */
function jsdoc(lines: (string | undefined)[], indent = ""): string {
  const text = lines
    .filter((l): l is string => !!l && !!l.trim())
    .map((l) => l.replace(/\*\//g, "*\\/"));
  if (!text.length) return "";
  if (text.length === 1) return `${indent}/** ${text[0]} */\n`;
  return `${indent}/**\n${text.map((l) => `${indent} * ${l}`).join("\n")}\n${indent} */\n`;
}

/** Tipul TypeScript al unui atribut din schemă. */
function attrType(
  type: AttrType,
  values?: readonly string[],
  strict = false,
): string {
  switch (type) {
    case "text":
      if (!values?.length) return "string";
      // fără strict, valorile sunt sugestii: editorul le propune, dar orice text merge
      return [
        ...values.map((v) => JSON.stringify(v)),
        ...(strict ? [] : ["(string & {})"]),
      ].join(" | ");
    case "number":
      return "number";
    case "bool":
      return "boolean";
    case "ref":
      return "string";
    case "list":
      return "StateValue[]";
    default:
      return "StateValue";
  }
}

/** Câmpurile `args` ale unei scheme. */
function argsBlock(attrs: readonly AttrSpec[], strict: boolean): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const a of attrs) {
    const key = canonicalKey(a.name);
    if (key === "id" || seen.has(key)) continue;
    seen.add(key);
    const values = a.values ?? (a.docs ? Object.keys(a.docs) : undefined);
    const docs = a.docs
      ? Object.entries(a.docs).map(([v, d]) => `- \`${v}\`: ${d}`)
      : [];
    lines.push(
      jsdoc([a.doc, ...docs], "    ") +
        `    ${prop(key)}${a.required ? "" : "?"}: ${attrType(a.type, values, a.strict ?? strict)};`,
    );
  }
  lines.push("    /** Id-ul fațetei, dacă are. */\n    id?: string;");
  return `{\n${lines.join("\n")}\n  }`;
}

/** Fațetele declarate în corpul unei scheme (`🧱(facet:)` în `🧱(facet:)`). */
function nestedFacets(schema: FacetSchema, lang: Language): FacetSchema[] {
  return commandsOf(schema.cmd.body ?? [])
    .filter((c) => schemaKind(c) === "facet")
    .map((c) => lang.facet(attrText(c, "emoji") ?? ""))
    .filter((f): f is FacetSchema => !!f);
}

function dataType(data: DataSpec | undefined): string {
  return data ? attrType(data.type) : "StateValue";
}

function facetBlock(
  f: FacetSchema,
  name: string,
  names: Map<FacetSchema, string>,
  lang: Language,
): string {
  const nested = nestedFacets(f, lang);
  const facets = nested.length
    ? `{\n${nested
        .map(
          (n) =>
            jsdoc(
              [`${n.display} ${n.name}${n.doc ? `: ${n.doc}` : ""}`],
              "    ",
            ) + `    ${prop(camelName(n.name))}: ${names.get(n)};`,
        )
        .join("\n")}\n  }`
    : "Record<string, never>";
  return (
    jsdoc([
      `${f.display} ${f.name}${f.doc ? ` — ${f.doc}` : ""}`,
      f.data?.doc && `Lista dintre [ ]: ${f.data.doc}`,
      f.file && `Codul: ${f.file.split(/[\\/]/).at(-1)}`,
    ]) +
    `export interface ${name} {\n` +
    `  args: ${argsBlock(f.attrs, f.strict)};\n` +
    `  data: ${dataType(f.data)};\n` +
    `  facets: ${facets};\n` +
    `}\n`
  );
}

/** Parametrii unei funcții sau ai unui zar, ca tuplu cu nume. */
function paramsTuple(spec: FunctionSpec): string {
  const params = spec.params.map(
    (p) =>
      `${prop(camelName(p.name) || "x")}${p.required ? "" : "?"}: ${attrType(p.type, p.values)}`,
  );
  if (spec.kind === "dice" || spec.label) params.push("label?: string");
  return `[${params.join(", ")}]`;
}

/**
 * `genesis.d.ts` pentru limbajul unui workspace. `undefined` dacă sursa API-ului nu e
 * disponibilă (vezi `apiSource`).
 */
export function workspaceTypes(lang: Language): string | undefined {
  const api = apiSource();
  if (api === undefined) return undefined;
  const taken = new Set<string>();
  const facets = [...lang.facets.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const names = new Map(
    facets.map((f) => [f, typeName(f.name, "Facet", taken)]),
  );
  const functions = [...lang.functions.values()]
    .filter((f) => f.kind === "function")
    .sort((a, b) => a.name.localeCompare(b.name));
  const dice = [...lang.functions.values()]
    .filter((f) => f.kind === "dice")
    .sort((a, b) => a.name.localeCompare(b.name));
  const ops = [...lang.ops.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const opArgs = (o: OpSchema) =>
    argsBlock(
      o.attrs.filter((a) => canonicalKey(a.name) !== "op"),
      false,
    ).replace(
      /\n {4}\/\*\* Id-ul fațetei, dacă are\. \*\/\n {4}id\?: string;/,
      "",
    );

  const out: string[] = [
    "// genesis.d.ts — tipurile pentru codul .ts al acestui workspace.",
    "// Scris de `genesis types` (sau `/types` în consolă) din schemele 🧱 și din API-ul",
    "// GenesisAI. Nu-l edita: se rescrie. `genesis check` spune când a rămas în urmă.",
    "//",
    '//   import type { Facet, Fn, OpContext } from "./genesis.d.ts";',
    "",
    "// ── API-ul GenesisAI ─────────────────────────────────────────────────",
    "",
    api.replace(/^(\/\/.*\n)+\n?/, "").trim(),
    "",
    "// ── Din schemele 🧱 ale workspace-ului ───────────────────────────────",
    "",
    ...facets.map((f) => facetBlock(f, names.get(f)!, names, lang)),
    "/** Fațetele cu schemă, după numele din `🧱(facet: …)`. */",
    `export interface Facets {${
      facets.length
        ? `\n${facets.map((f) => `  ${prop(f.name)}: ${names.get(f)};`).join("\n")}\n`
        : ""
    }}`,
    "",
    '/** Codul unei fațete: `export const abilitate: Facet<"Abilitate"> = { run, check, text }`. */',
    "export type Facet<N extends keyof Facets> = FacetCode<Facets[N]>;",
    "",
    "/** Funcțiile `🧱(function:)`, cu parametrii în ordine. */",
    `export interface Functions {${
      functions.length
        ? `\n${functions.map((f) => jsdoc([f.doc], "  ") + `  ${prop(f.name)}: ${paramsTuple(f)};`).join("\n")}\n`
        : ""
    }}`,
    "",
    '/** O funcție: `export const modificator: Fn<"modificator"> = (ctx, scor) => …`. */',
    "export type Fn<N extends keyof Functions> = FunctionCode<Functions[N]>;",
    "",
    "/** Zarurile `🧱(dice:)`, cu parametrii în ordine. */",
    `export interface Dice {${
      dice.length
        ? `\n${dice.map((f) => jsdoc([f.doc], "  ") + `  ${prop(f.name)}: ${paramsTuple(f)};`).join("\n")}\n`
        : ""
    }}`,
    "",
    '/** Un zar: `export const verificare: Die<"verificare"> = (ctx) => ({ total: ctx.die(10) })`. */',
    "export type Die<N extends keyof Dice> = DiceCode<Dice[N]>;",
    "",
    "/** Operațiile `🧱(op:)`, cu atributele lor. */",
    `export interface Ops {${
      ops.length
        ? `\n${ops.map((o) => jsdoc([o.doc], "  ") + `  ${prop(o.name)}: ${opArgs(o)};`).join("\n")}\n`
        : ""
    }}`,
    "",
    '/** O operație: `export const signTreaty: Op<"SIGN_TREATY"> = async (ctx, args) => …`. */',
    "export type Op<N extends keyof Ops> = OpCode<Ops[N]>;",
    "",
  ];
  return out.join("\n");
}

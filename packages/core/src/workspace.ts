import { existsSync, readFileSync, statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import {
  canonicalKey,
  COMMON_KIND_ATTRS,
  getAttr,
  KEYS,
  getId,
  isImplicitStep,
  isRef,
  KnSyntaxError,
  nameKeys,
  parse,
  type Attribute,
  type Call,
  type Command,
  type Expr,
  type Node,
  type Value,
} from "@genesis/kn-dsl";
import { Agent } from "./agent.ts";
import { parseFrontmatter } from "./frontmatter.ts";
import { findSection, withoutRanges } from "./sections.ts";
import type { FacetView, StateValue } from "./api.ts";
import { TYPES_FILE, workspaceTypes } from "./prelude.ts";
import {
  camelName,
  canRunTypeScript,
  CodeCache,
  exportNames as exportNameList,
  pickExport,
  readCode,
  scanExports,
} from "./code.ts";
import { checkNotation } from "./dice.ts";
import {
  declarationsOf,
  isHidden,
  isTemplate,
  lineageOf,
  parentsOf,
  sourcesOf,
} from "./inherit.ts";
import {
  commandName,
  fitsAttrType,
  Language,
  literalType,
} from "./language.ts";
import {
  facetName,
  duplicateFacets,
  FIELD_TYPES,
  fieldsOf,
  type FieldType,
  memberKey,
  memberOf,
  membersOf,
  STRUCT,
  structOf,
  typeOfValue,
} from "./members.ts";

/** Punctul de pornire al unui workspace. */
export const INDEX_FILE = "index.kn";

/** Emoji-urile nucleului, fără variation selector (așa apar în AST). */
export const E = {
  paper: "📄",
  concept: "🧠",
  agent: "👤",
  fragment: "📑",
  keys: "🔑",
  note: "📝",
  content: "📂",
  state: "📌",
  anchor: "⚓",
  select: "🔀",
  channel: "🛰",
  signal: "📡",
  message: "💬",
  op: "🧬",
  link: "🔗",
  tone: "🎭",
  music: "🎵",
  table: "🗂",
  row: "🔹",
  param: "📥",
  repeat: "🔁",
} as const;

/** Cât de adânc se pot chema fragmentele unele pe altele la desfacere. */
const MAX_EXPANSION = 16;

/** Un rând de tabel: `🔹(key: @K, coloană: valoare) [ date ]`. */
export interface Row {
  /** Cheia: id-ul referit (`@K` → `K`) sau textul. */
  key: string;
  cmd: Command;
}

/** Valorile parametrilor unui apel, după numele canonic al parametrului. */
interface Bound {
  values: Map<string, Expr>;
  /** Alias → numele parametrului (din `📥(param: "prag") [ "threshold" ]`). */
  names: Map<string, string>;
}

/** Un jucător: `👤(player: "Kurt", id: @...)`, un personaj jucat de un om, fără LLM. */
export interface Player {
  id: string;
  name: string;
  cmd: Command;
  /** Celelalte nume: datele lui `👤(player: ...) [ "Kurt Wagner" ]`. */
  aliases: string[];
}

/** Un fragment-șablon: are parametri `📥` sau citește `@ARGS`. Nu descrie agentul. */
export function isTemplateFragment(cmd: Command): boolean {
  return (
    cmd.emoji === E.fragment &&
    ((cmd.body ?? []).some(
      (n) => n.kind === "command" && n.emoji === E.param,
    ) ||
      JSON.stringify(cmd.body ?? []).includes('"ARGS"'))
  );
}

/** O comandă cu `id`: poate fi referită cu `@ID` de oriunde din workspace. */
export interface Entity {
  id: string;
  cmd: Command;
  /** Fișierul .kn în care e scrisă comanda. */
  file: string;
  /** Cea mai apropiată comandă-părinte cu `id`. */
  parent: Entity | null;
  /** Textul fișierului .md legat cu `file:` (fără frontmatter). */
  content?: string;
  /** Calea fișierului .md legat. */
  contentFile?: string;
  /** Rândul (de la 1) din fișierul .md unde începe conținutul: heading-ul secțiunii. */
  contentLine?: number;
  /** Titlul secțiunii, cu `file: "x.md#Titlu"`. */
  contentSection?: string;
}

/** Conținutul unei comenzi legate de un .md: tot fișierul sau o secțiune. */
interface Content {
  file: string;
  /** Textul de după frontmatter (tot fișierul, pentru `withoutRanges`). */
  text: string;
  line: number;
  section?: string;
  /** Întinderea secțiunii în `text`. */
  range?: { start: number; end: number };
}

/** Comenzile dintr-o listă de noduri (fără apeluri `➡️ @ID`). */
export function commandsOf(nodes: readonly Node[]): Command[] {
  return nodes.filter((n): n is Command => n.kind === "command");
}

/** Afișarea unei valori: `@A::@B` pentru referințe. */
export function show(v: Value | undefined): string {
  if (v === undefined) return "";
  return isRef(v) ? v.ref.map((r) => `@${r}`).join("::") : String(v);
}

/** Valoarea unui atribut, dacă e șir. */
/**
 * Comenzile în care runtime-ul intră și le rulează pașii (un 🧠 rulează când e chemat).
 * Orice alt emoji e o fațetă: ca pas, doar apare în trace.
 */
const RUNNABLE = new Set([
  "👤",
  "📄",
  "📑",
  "🧠",
  "📌",
  "📡",
  "💬",
  "🧬",
  "🔀",
  "⚓",
  "🔁",
]);

/** Ref-urile dintr-o expresie care trebuie să ducă la o intrare: `@X::@Y` și `has @X`. */
function exprRefs(e: Expr): [Value, string][] {
  if (isRef(e))
    return e.ref.length > 1 ? [[e, `în @${e.ref.join("::@")},`]] : [];
  if (typeof e !== "object" || e === null) return [];
  if ("args" in e) return e.args.flatMap(exprRefs);
  if ("arg" in e) return exprRefs(e.arg);
  const right: [Value, string][] =
    e.op === "has" && isRef(e.right) && e.right.ref.length === 1
      ? [[e.right, "has"]]
      : [];
  return [...exprRefs(e.left), ...exprRefs(e.right), ...right];
}

/** Simbolurile rezervate (docs/kn-dsl.md §8): nu sunt id-uri de intrări. */
const RESERVED = new Set([
  "SELF",
  "PLAYER",
  "USER",
  "INPUT",
  "GLOBAL",
  "HABITAT",
  "SCENE",
  "EVENT",
  "JOURNAL",
  "ARGS",
  "TURN",
  "ROLL",
]);

export function attrText(cmd: Command, key: string): string | undefined {
  const v = getAttr(cmd, key);
  return typeof v === "string" ? v : undefined;
}

/** Numele unei comenzi: prima valoare text din atribute („Krakoa” în `🧠(concept: "Krakoa")`). */
export function titleOf(cmd: Command): string {
  // `file:` e locul conținutului, nu un titlu (`📝(file: "#Scop")`)
  const attr = cmd.attrs?.find(
    (a) => typeof a.value === "string" && canonicalKey(a.key) !== "file",
  );
  // un titlu gol (`paper: ""`, cât încă îl scrii) nu e un nume: id-ul, apoi emoji-ul
  const title = (attr?.value as string | undefined)?.trim();
  return title || getId(cmd) || cmd.emoji;
}

/** `hide: "signal, meaning"`: coloane pentru program (rutare), nu pentru agent. */
export function hiddenColumns(cmd: Command): Set<string> {
  return new Set(
    (attrText(cmd, "hide") ?? "")
      .split(",")
      .map((c) => canonicalKey(c.trim()))
      .filter(Boolean),
  );
}

/** `@InsulaVie` → „Insula Vie”, `@HOUSE_OF_X` → „HOUSE OF X”. */
export function humanize(name: string): string {
  return name
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .replace(/_/g, " ");
}

/** Termenii `🔑[ ... ]` ai unei comenzi, în formă citibilă. */
export function keysOf(cmd: Command): string[] {
  return commandsOf(cmd.body ?? [])
    .filter((c) => c.emoji === E.keys)
    .flatMap((c) => c.data ?? [])
    .map((v) => (isRef(v) ? humanize(v.ref.at(-1)!) : String(v)));
}

/** Cât de gravă e o problemă: o eroare strică ceva, un avertisment probabil, o sugestie e de stil. */
export type Severity = "error" | "warning" | "hint";

/** O problemă la încărcare, cu locul ei (pentru editor și `genesis check`). */
export interface Problem {
  severity: Severity;
  /** Mesajul, fără loc. */
  message: string;
  /** Mesajul cu locul în față, cum îl afișează consola: `fișier:linie: mesaj`. */
  text: string;
  /** Fișierul, relativ la workspace. */
  file?: string;
  line?: number;
  col?: number;
  /** Offset-urile UTF-16 în fișier, dacă se știu exact. */
  start?: number;
  end?: number;
  /** Textul de subliniat pe linie (de ex. `@ID`), când nu se știe coloana. */
  token?: string;
  /** O reparație: înlocuiește `from` cu `to` (pe linie, la poziția problemei). */
  fix?: { from: string; to: string };
  /** O reparație ca editare: textul dintre offset-urile `start` și `end` devine `newText`. */
  edit?: TextEdit;
}

/** O editare a textului unui fișier (offset-uri UTF-16), cu titlul ei pentru editor. */
export interface TextEdit {
  title: string;
  start: number;
  end: number;
  newText: string;
}

/**
 * Aplică editările pe un text, de la sfârșit spre început; o editare care se suprapune cu
 * una deja aplicată se sare (o prinde rularea următoare). Întoarce textul și câte s-au aplicat.
 */
export function applyEdits(
  text: string,
  edits: readonly Omit<TextEdit, "title">[],
): { text: string; applied: number } {
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;
  let limit = Infinity;
  let applied = 0;
  for (const e of sorted) {
    if (e.end > limit || e.start > e.end) continue;
    out = out.slice(0, e.start) + e.newText + out.slice(e.end);
    limit = e.start;
    applied++;
  }
  return { text: out, applied };
}

/** Opțiuni de încărcare. */
export interface LoadOptions {
  /** Conținutul unor fișiere, după calea absolută (editorul trimite ce n-a salvat). */
  overlay?: ReadonlyMap<string, string>;
  /**
   * Încarcă și codul `.ts` al schemelor și rulează verificările lui (`check`). Codul e al
   * workspace-ului: îl rulează consola și `genesis check`, iar editorul doar într-un
   * workspace de încredere.
   */
  code?: boolean;
  /**
   * Ultimul text care s-a parsat, al fiecărui fișier din `overlay`. Editorul îl ține între
   * încărcări: cât timp scrii o comandă neterminată (`🧬(target: @X::@`), fișierul nu se
   * parsează, iar intrările lui s-ar pierde (completarea n-ar mai găsi `@X`). Cu el, se
   * folosește ultima variantă bună: eroarea de sintaxă rămâne, restul problemelor din
   * fișierul acela (cu rânduri vechi) nu se arată.
   */
  lastGood?: Map<string, string>;
}

/**
 * Workspace-ul: dosarul cu `index.kn`. Se încarcă pornind de la index și
 * urmând legăturile `file:` (docs/kn-dsl.md §6). Un fișier nelegat nu intră în joc.
 */
export class Workspace {
  readonly root: string;
  readonly entities = new Map<string, Entity>();
  /** Agenții (`👤(agent: ...)`), după `id` (sau nume, dacă nu au id). */
  readonly agents = new Map<string, Agent>();
  /** Jucătorii (`👤(player: ...)`): personaje jucate de un om, după `id`. */
  readonly players = new Map<string, Player>();
  /** Habitatele, după `id`. */
  readonly habitats = new Map<string, Habitat>();
  /** Fișierele .kn și .md legate din index (căi absolute). */
  readonly linked = new Set<string>();
  /** Fiecare fișier .kn încărcat și locul `file:` care l-a importat. */
  private readonly importedFrom = new Map<string, string>();
  /** Problemele de la încărcare, cu loc. Nu opresc încărcarea. */
  readonly issues: Problem[] = [];
  /** Limbajul workspace-ului: registrul, plus schemele `🧱` scrise aici. */
  language = new Language();
  /** Fișierele parsate, verificate după ce se cunosc schemele. */
  private readonly parsed: [Node[], string, string][] = [];
  /** Codul `.ts` al schemelor (`🧱(..., file: "reguli.ts")`), după comandă. */
  private readonly code = new WeakMap<Command, string>();
  /** Modulele încărcate ale codului (vezi `loadCode`). */
  readonly modules = new CodeCache();
  /** Problemele, ca text (fără sugestii): ce afișează consola. */
  get problems(): string[] {
    return this.issues.filter((i) => i.severity !== "hint").map((i) => i.text);
  }
  private readonly overlay: ReadonlyMap<string, string>;
  private readonly lastGood?: Map<string, string>;
  /** Fișierele (relative) încărcate din ultima variantă bună: problemele lor nu se raportează. */
  private readonly stale = new Set<string>();
  /** Comenzile de top din `index.kn`. */
  body: Node[] = [];
  /** Glosarul întregului workspace (folosit de `has`). */
  glossary = new Glossary([]);

  private readonly imports = new WeakMap<Command, Node[]>();
  private readonly files = new WeakMap<Node, string>();
  private readonly contents = new WeakMap<Command, Content>();
  /** Secțiunile luate din fiecare .md: intrarea legată de tot fișierul nu le mai repetă. */
  private readonly claimed = new Map<
    string,
    { start: number; end: number; span?: Command["span"] }[]
  >();
  private readonly habitatRoots = new WeakSet<Command>();
  private readonly agentsByCmd = new WeakMap<Command, Agent>();
  /** Rolurile `👤(actor: @ID)`, după cheia agentului. */
  private readonly roles = new Map<string, Command[]>();
  private readonly actorsByCmd = new WeakMap<Command, string>();
  private readonly pendingActors: [Command, string][] = [];
  /** Agentul în al cărui corp (sau rol) e declarată o entitate: cine vorbește în fragmentele ei. */
  private readonly speakers = new Map<string, string>();
  private readonly habitatEntities: Entity[] = [];
  /** Comenzile cu `id`, înainte de înregistrare: fragmentele și tabelele chemate la desfacere. */
  private readonly defs = new Map<string, Command>();

  private constructor(root: string, options: LoadOptions) {
    this.root = root;
    this.overlay = options.overlay ?? new Map();
    if (options.lastGood) this.lastGood = options.lastGood;
  }

  static async load(
    root: string,
    options: LoadOptions = {},
  ): Promise<Workspace> {
    const ws = new Workspace(root, options);
    const index = join(root, INDEX_FILE);
    if (!existsSync(index)) {
      ws.report(`Lipsește ${INDEX_FILE} în ${root}`);
      return ws;
    }
    ws.body = await ws.loadFile(index, []);
    ws.collect(ws.body);
    ws.body = ws.expandNodes(ws.body, index, []);
    ws.register(ws.body, null, null);
    ws.language = Language.build(
      ws.body,
      (c) => ws.children(c),
      (c) => ws.code.get(c),
      (c) => declarationsOf(c, ws),
    );
    for (const p of ws.language.problems)
      ws.report(`${ws.where(p.cmd)}: ${p.message}`, p.severity, {
        ...(p.token !== undefined && { token: p.token }),
      });
    for (const [body, file, text] of ws.parsed) ws.lintFile(body, file, text);
    ws.checkExports();
    if (options.code) await ws.runChecks();
    ws.checkTypesFile();
    for (const [cmd, key] of ws.pendingActors) {
      if (!ws.agents.has(key))
        ws.report(
          `${ws.rel(ws.fileOf(cmd))}:${cmd.span?.line}: 👤(actor: @${key}) nu e un agent`,
          "error",
          { token: `@${key}` },
        );
    }
    ws.checkReferences(ws.body);
    ws.checkLostRecalls(ws.body, false);
    ws.checkEmptyCalls(ws.body);
    ws.checkUnknownFacets();
    ws.checkHiddenColumns();
    ws.checkTypes();
    for (const entity of ws.habitatEntities) {
      ws.checkHabitatSteps(entity);
      ws.habitats.set(entity.id, new Habitat(ws, entity));
    }
    ws.checkMain();
    ws.checkCalleeSelectors();
    ws.checkImplicitReplacements();
    ws.glossary = new Glossary(
      [...ws.entities.values()]
        .filter((e) => !isTemplate(e.cmd))
        .map((e) => ({
          id: e.id,
          labels: [
            titleOf(e.cmd),
            ...keysOf(e.cmd),
            ...(ws.agentOf(e.cmd)?.aliases ?? []),
            ...(ws.players.get(e.id)?.aliases ?? []),
          ],
        })),
    );
    return ws;
  }

  /**
   * Legăturile rupte: un `@ID` care nu duce nicăieri. Se uită unde un id trebuie să fie o
   * intrare: datele `🔗` și `🛰️`, apelurile `@ID(...)`, destinatarii și țintele (`to:`,
   * `from:`, `target:`, `listener:`, `for:`, `each:`) și valorile din rândurile unui tabel
   * (în afară de cheie). Simbolurile rezervate (§8) și `@ARGS` nu sunt id-uri.
   */
  /** `📌(type: ...)`: un tip cunoscut și o valoare scrisă care i se potrivește. */
  private lintField(cmd: Command, rel: string): void {
    const type = attrText(cmd, "type");
    if (type === undefined) return;
    const at = `${rel}:${cmd.span?.line ?? "?"}`;
    if (!FIELD_TYPES.includes(type as FieldType)) {
      this.report(
        `${at}: type: "${type}" nu e un tip de variabilă (${FIELD_TYPES.join(", ")})`,
        "error",
        { token: type },
      );
      return;
    }
    const value = getAttr(cmd, "value");
    const actual = typeOfValue(value);
    if (actual && actual !== type && !(type === "text" && actual === "ref"))
      this.report(
        `${at}: «${attrText(cmd, "set")}» e de tipul ${type}, dar primește ${actual}`,
        "error",
      );
    if (type === "list" && value !== undefined)
      this.report(
        `${at}: o listă își ia valorile din date: 📌(set: "${attrText(cmd, "set")}", type: "list") [ ... ]`,
        "error",
      );
  }

  /**
   * `@X::@A::@B`: fiecare membru există? Se verifică doar unde membrii sunt ficși: tabele,
   * rânduri și obiecte cu tip 🧱. Variabilele unei entități obișnuite pot apărea la
   * rulare, iar o cheie din execuție (`@EVENT`, `@SELF`, ...) nu se știe dinainte.
   */
  private checkChain(node: Node, ref: string[]): void {
    const [head = "", ...path] = ref;
    let cmd = this.entities.get(head)?.cmd ?? this.agents.get(head)?.cmd;
    for (const name of path) {
      if (!cmd || RESERVED.has(name)) return;
      const strict =
        cmd.emoji === E.table || cmd.emoji === E.row || !!structOf(this, cmd);
      const m = memberOf(this, cmd, name);
      if (!m) {
        // o variabilă pusă la rulare (`📌(set: "X")` oriunde) poate apărea pe orice intrare
        if (!strict && this.setNames().has(memberKey(name))) return;
        const has = membersOf(this, cmd).map((x) => x.name);
        this.report(
          `${this.rel(this.fileOf(node as Command))}:${node.span?.line ?? "?"}: @${ref.join("::@")}: «${name}» nu e în ${titleOf(cmd)}${has.length ? ` (are: ${has.slice(0, 10).join(", ")}${has.length > 10 ? ", ..." : ""})` : ""}`,
          "warning",
          { token: `@${name}` },
        );
        return;
      }
      if (m.cmd && m.kind !== "field") {
        cmd = m.cmd;
        continue;
      }
      const v = m.value;
      if (!isRef(v) || v.ref.length !== 1) return;
      cmd =
        this.entities.get(v.ref[0]!)?.cmd ?? this.agents.get(v.ref[0]!)?.cmd;
    }
  }

  private setNamesCache?: Set<string>;
  /** Numele tuturor variabilelor `📌(set: ...)` din workspace (pentru `checkChain`). */
  private setNames(): Set<string> {
    if (this.setNamesCache) return this.setNamesCache;
    const out = new Set<string>();
    const seen = new Set<Node>();
    const visit = (nodes: readonly Node[]) => {
      for (const n of nodes) {
        if (seen.has(n) || n.kind !== "command") continue;
        seen.add(n);
        if (n.emoji === E.state) {
          const name = attrText(n, "set");
          if (name) out.add(memberKey(name));
        }
        visit(this.children(n));
      }
    };
    for (const [body] of this.parsed) visit(body);
    return (this.setNamesCache = out);
  }

  /**
   * Tipurile 🧱: `type: @TIP` duce la un 🧱; obiectul are câmpurile cerute, nu are câmpuri
   * străine, iar valorile se potrivesc cu tipul câmpului. Fațetele cu același nume în
   * aceeași comandă nu se pot deosebi după `::@` (sugestie: un `id:`).
   */
  private checkTypes(): void {
    for (const entity of this.entities.values()) {
      const { cmd } = entity;
      const where = `${this.rel(entity.file)}:${cmd.span?.line ?? "?"}`;
      // un cerc de moștenire: modelul ajunge să se moștenească pe sine
      const reach = new Set<Command>();
      const stack = parentsOf(cmd, this);
      while (stack.length) {
        const p = stack.pop()!;
        if (reach.has(p)) continue;
        reach.add(p);
        stack.push(...parentsOf(p, this));
      }
      if (reach.has(cmd))
        this.report(
          `${where}: moștenirea face un cerc (@${entity.id} ajunge să se moștenească pe sine)`,
          "error",
          { token: `@${entity.id}` },
        );
      for (const name of duplicateFacets(cmd, this.language))
        this.report(
          `${where}: două fațete se numesc «${name}»; @${entity.id}::@${name} o găsește doar pe prima (pune-le id:)`,
          "hint",
        );
      const source = sourcesOf(cmd, this).find((c) => {
        const t = getAttr(c, "type");
        return isRef(t) && t.ref.length === 1;
      });
      const type = source && getAttr(source, "type");
      if (!isRef(type) || type.ref.length !== 1) continue;
      const target = this.entities.get(type.ref[0]!);
      if (!target) continue; // legătură ruptă: o raportează checkReferences
      if (source !== cmd && target.cmd.emoji !== STRUCT) continue;
      if (target.cmd.emoji !== STRUCT) {
        if (cmd.emoji !== E.link)
          this.report(`${where}: type: @${target.id} nu e un tip 🧱`, "error", {
            token: `@${target.id}`,
          });
        continue;
      }
      const struct = titleOf(target.cmd);
      const fields = new Map(
        fieldsOf(this, target.cmd).map((f) => [f.name.toUpperCase(), f]),
      );
      const own = commandsOf(this.children(cmd)).filter(
        (c) => c.emoji === E.state && !c.step,
      );
      // câmpurile moștenite dintr-un model contează ca date
      const given = new Set<string>(
        declarationsOf(cmd, this)
          .filter((c) => c.emoji === E.state)
          .map((c) => (attrText(c, "set") ?? "").toUpperCase()),
      );
      for (const c of own) {
        const name = attrText(c, "set") ?? "";
        const at = `${this.rel(this.fileOf(c))}:${c.span?.line ?? "?"}`;
        const f = fields.get(name.toUpperCase());
        if (!f) {
          this.report(
            `${at}: «${name}» nu e un câmp al lui ${struct} (câmpuri: ${[...fields.values()].map((x) => x.name).join(", ")})`,
            "error",
            { token: name },
          );
          continue;
        }
        const value =
          getAttr(c, "value") ??
          (attrText(c, "type") === "list" ? (c.data ?? []) : undefined);
        const actual = typeOfValue(value);
        if (
          f.type &&
          actual &&
          actual !== f.type &&
          !(f.type === "text" && actual === "ref")
        )
          this.report(
            `${at}: «${name}» e de tipul ${f.type} în ${struct}, dar primește ${actual}`,
            "error",
            { token: name },
          );
      }
      // un model poate lăsa câmpuri cerute: le dă cine îl moștenește
      if (isTemplate(cmd)) continue;
      for (const f of fields.values())
        if (f.required && !given.has(f.name.toUpperCase()))
          this.report(
            `${where}: lipsește câmpul «${f.name}», cerut de ${struct}`,
            "error",
            { token: `@${target.id}` },
          );
    }
  }

  /** `🗂️(hide: "signal")`: o coloană ascunsă care nu e în niciun rând e o greșeală. */
  private checkHiddenColumns(): void {
    for (const e of this.entities.values()) {
      if (e.cmd.emoji !== E.table) continue;
      const cols = new Set(
        commandsOf(e.cmd.body ?? [])
          .filter((r) => r.emoji === E.row)
          .flatMap((r) => (r.attrs ?? []).map((a) => canonicalKey(a.key))),
      );
      for (const c of hiddenColumns(e.cmd))
        if (!cols.has(c))
          this.report(
            `${this.where(e.cmd)}: hide: «${c}» nu e o coloană a tabelului „${titleOf(e.cmd)}”`,
            "warning",
            { token: c },
          );
    }
  }

  /**
   * Fațetele fără schemă (nici ale limbajului, nici `🧱(facet:)` din workspace): merg, dar
   * în prompt apar în forma generică, iar atributele lor nu se verifică. O sugestie pe emoji,
   * la primul loc, cu numărul de folosiri.
   */
  /**
   * Un `➡️ 🔀` fără ramură „altfel” în pașii a ceva chemat cu `➡️ @ID`: când nicio
   * condiție nu se potrivește, 🔀 eșuează, iar ramura care l-a chemat nu încearcă alta
   * (ramura aleasă a unui 🔀 e definitivă). De obicei, tăcere: nimeni nu răspunde.
   */
  private checkCalleeSelectors(): void {
    const called = new Map<string, Call>();
    const seen = new Set<Node>();
    const visit = (nodes: readonly Node[]) => {
      for (const node of nodes) {
        if (seen.has(node)) continue;
        seen.add(node);
        if (node.kind === "call") {
          if (node.step && node.target.ref.length === 1)
            called.set(
              node.target.ref[0]!,
              called.get(node.target.ref[0]!) ?? node,
            );
          continue;
        }
        if (node.kind === "command") visit(this.children(node));
      }
    };
    visit(this.body);
    for (const id of called.keys()) {
      const entity = this.entities.get(id);
      if (!entity || this.agentOf(entity.cmd)) continue;
      for (const sel of commandsOf(this.children(entity.cmd))) {
        if (
          !sel.step ||
          sel.emoji !== E.select ||
          getAttr(sel, "on") !== undefined
        )
          continue;
        const anchors = commandsOf(this.children(sel)).filter(
          (c) => c.emoji === E.anchor,
        );
        if (
          !anchors.length ||
          anchors.some((a) => getAttr(a, "condition") === undefined)
        )
          continue;
        this.report(
          `${this.where(sel)}: ➡️ 🔀 din „${titleOf(entity.cmd)}” (chemat cu ➡️ @${id}) n-are ramură altfel: dacă nicio condiție nu se potrivește, eșuează, iar ramura care l-a chemat nu mai încearcă alta; adaugă la final ⚓️ { … }`,
          "hint",
          { token: "🔀" },
        );
      }
    }
  }

  private checkUnknownFacets(): void {
    const found = new Map<string, { cmd: Command; count: number }>();
    const seen = new Set<Node>();
    const visit = (nodes: readonly Node[]) => {
      for (const node of nodes) {
        if (node.kind !== "command" || seen.has(node)) continue;
        seen.add(node);
        if (!this.language.emojiSpec(node.emoji)) {
          const key = node.emoji.replace(/\uFE0F/g, "");
          const f = found.get(key);
          if (f) f.count++;
          else found.set(key, { cmd: node, count: 1 });
        }
        visit(this.children(node));
      }
    };
    visit(this.body);
    for (const { cmd, count } of found.values())
      this.report(
        `${this.where(cmd)}: ${cmd.emoji} nu are schemă${count > 1 ? ` (${count} folosiri)` : ""}: în prompt apare în forma generică, iar atributele nu se verifică; o definești cu 🧱(facet: "…", emoji: "${cmd.emoji}")`,
        "hint",
        { token: cmd.emoji },
      );
  }

  /**
   * Un RECALL aduce intrări în contextul rulării curente: le vede doar un 💬 de după el.
   * Într-un program (nu într-un agent), fără niciun 💬 după, ce aduce se pierde.
   */
  private checkLostRecalls(
    nodes: readonly Node[],
    inAgent: boolean,
    seen = new Set<Node>(),
    parent?: Command,
  ): void {
    // un 💬 după RECALL: scris acolo sau în ce cheamă un pas `➡️ @X` (un protocol, un fragment)
    const visited = new Set<Node>();
    const hasMessage = (list: readonly Node[]): boolean =>
      list.some((n) => {
        if (visited.has(n)) return false;
        visited.add(n);
        if (n.kind === "call") {
          const called =
            this.defs.get(n.target.ref.at(-1)!) ??
            this.entities.get(n.target.ref.at(-1)!)?.cmd;
          return !!called && hasMessage(this.children(called));
        }
        return (
          n.kind === "command" &&
          (n.emoji === E.message || hasMessage(this.children(n)))
        );
      });
    nodes.forEach((node, i) => {
      // ➡️ @CUNOAȘTERE e tot un RECALL
      if (node.kind === "call") {
        const called = this.entities.get(node.target.ref.at(-1)!);
        visited.clear();
        if (
          !inAgent &&
          node.step &&
          !node.args?.length &&
          node.target.ref.length === 1 &&
          called &&
          this.recallsOnCall(called.cmd) &&
          !hasMessage(nodes.slice(i + 1))
        )
          this.report(
            `${this.rel(parent ? this.fileOf(parent) : join(this.root, INDEX_FILE))}:${node.span?.line ?? "?"}: ➡️ @${called.id} aduce cunoștințe în context, dar într-un program, fără niciun 💬 după: nu ajung la niciun agent`,
            "warning",
            { token: `@${called.id}` },
          );
        return;
      }
      if (node.kind !== "command" || seen.has(node)) return;
      seen.add(node);
      visited.clear();
      if (
        !inAgent &&
        node.emoji === E.op &&
        attrText(node, "op")?.toUpperCase() === "RECALL" &&
        // în fișa unui agent sau a unui model (fără ➡️), e o cunoaștere permanentă
        !(!node.step && parent?.emoji === E.agent) &&
        !hasMessage(nodes.slice(i + 1))
      )
        this.report(
          `${this.where(node)}: RECALL într-un program, fără niciun 💬 după el: ce aduce nu ajunge la niciun agent (pune RECALL-ul în agent, înaintea răspunsului)`,
          "warning",
          { token: "RECALL" },
        );
      this.checkLostRecalls(
        this.children(node),
        // un fragment 📑 sau un concept chemat 🧠 rulează în contextul celui care îl cheamă:
        // ce aduce ajunge la răspunsul lui
        inAgent ||
          !!this.agentOf(node) ||
          getAttr(node, "actor") !== undefined ||
          node.emoji === E.fragment ||
          node.emoji === E.concept,
        seen,
        node,
      );
    });
  }

  private checkReferences(
    nodes: readonly Node[],
    seen = new Set<Node>(),
  ): void {
    const ATTRS = new Set([
      "to",
      "from",
      "target",
      "listener",
      "for",
      "each",
      "type",
    ]);
    const report = (node: Node, value: unknown, what: string) => {
      if (!isRef(value)) return;
      const id = value.ref[0]!;
      if (this.entities.has(id) || this.agents.has(id)) {
        this.checkChain(node, value.ref);
        return;
      }
      if (RESERVED.has(id)) return;
      this.report(
        `${this.rel(this.fileOf(node as Command))}:${node.span?.line ?? "?"}: ${what} @${id} nu există (legătură ruptă)`,
        "error",
        { token: `@${id}` },
      );
    };
    for (const node of nodes) {
      if (seen.has(node)) continue;
      seen.add(node);
      if (node.kind === "call") {
        report(node, node.target, "apelul");
        continue;
      }
      // lista unei fațete cu schemă `📥(data: "ref")` e făcută din legături, ca la 🔗
      if (
        node.emoji === E.link ||
        node.emoji === E.channel ||
        this.language.facet(node.emoji)?.data?.type === "ref"
      )
        for (const v of node.data ?? []) report(node, v, node.emoji);
      for (const a of node.attrs ?? []) {
        const key = canonicalKey(a.key);
        if (ATTRS.has(key)) report(node, a.value, `${a.key}:`);
        else if (node.emoji === E.row && key !== "key")
          report(node, a.value, `${a.key}:`);
      }
      if (node.emoji === E.row)
        for (const v of node.data ?? []) report(node, v, "🔹");
      // în expresii: `@X::@Y` cere un @X care există; `has @X` la fel. Un `@NUME` singur
      // poate fi o variabilă 📌, deci rămâne liber
      for (const a of node.attrs ?? [])
        if (
          canonicalKey(a.key) === "condition" ||
          (node.emoji === E.state && canonicalKey(a.key) === "value")
        )
          for (const [ref, what] of exprRefs(a.value))
            report(node, ref, `${a.key}: ${what}`);
      // pașii ➡️ dintr-o fațetă nu rulează: runtime-ul nu intră în ea
      // (afară de schema unei fațete: pașii ei rulează când fațeta e chemată)
      if (
        !RUNNABLE.has(node.emoji) &&
        !(node.emoji === "🧱" && getAttr(node, "facet") !== undefined)
      ) {
        const inner = this.children(node).find((n) => n.step);
        if (inner)
          this.report(
            `${this.rel(this.fileOf(node))}:${inner.span?.line ?? node.span?.line ?? "?"}: pașii ➡️ din ${node.emoji} nu rulează: runtime-ul intră doar în ${[...RUNNABLE].join(" ")}`,
            "warning",
          );
      }
      this.checkReferences(this.children(node), seen);
    }
  }

  /** `main: true`: cel mult un habitat și un agent principal; pe un 📄, doar la un habitat. */
  private checkMain(): void {
    const habitats = this.mainHabitats();
    const agents = this.mainAgents();
    const programs = this.mainPrograms();
    for (const [list, what] of [
      [habitats.map((h) => h.entity.cmd), "habitate"],
      [agents.map((a) => a.cmd), "agenți"],
      [programs.map((p) => p.cmd), "programe"],
    ] as const)
      if (list.length > 1)
        this.report(
          `${this.where(list[1]!)}: mai mulți ${what} principali (main: true): ${list.map((c) => titleOf(c)).join(", ")}; consola pornește cu primul`,
          "warning",
        );
    const marked = (nodes: readonly Node[]) => {
      for (const cmd of commandsOf(nodes)) {
        if (
          cmd.emoji === E.paper &&
          getAttr(cmd, "main") === true &&
          !cmd.step &&
          !habitats.some(
            (h) =>
              h.entity.cmd === cmd ||
              commandsOf(this.imports.get(cmd) ?? []).includes(h.entity.cmd),
          )
        )
          this.report(
            `${this.where(cmd)}: main: true pe „${titleOf(cmd)}”, care nu e nici habitat (un 📄 fără ➡️ în capul unui fișier importat, cu id), nici program (➡️ 📄)`,
            "warning",
          );
        if (
          cmd.emoji === E.agent &&
          getAttr(cmd, "main") === true &&
          !this.agentOf(cmd)
        )
          this.report(
            `${this.where(cmd)}: main: true merge doar pe un agent 👤(agent: …)`,
            "warning",
          );
        marked(cmd.body ?? []);
      }
    };
    for (const [body] of this.parsed) marked(body);
    // programul de pornire cu un 💬 fără text fix: fiecare pornire cheamă LLM-ul (cost)
    const main = programs[0];
    if (main) {
      // doar ce rulează la pornire: pașii ➡️ și ramurile ⚓️ ale unui ➡️ 🔀 (nu regulile
      // de INPUT, nici protocoalele din bibliotecă, care rulează doar când sunt chemate)
      const seen = new Set<Node>();
      const visit = (nodes: readonly Node[], branch = false) => {
        for (const c of commandsOf(nodes)) {
          if (seen.has(c)) continue;
          const runs =
            c.step ||
            (branch &&
              c.emoji === E.anchor &&
              getAttr(c, "event") === undefined);
          if (!runs) continue;
          seen.add(c);
          if (
            c.emoji === E.message &&
            !commandsOf(this.children(c)).some((x) => x.emoji === E.content)
          )
            this.report(
              `${this.where(c)}: programul de pornire „${titleOf(main.cmd)}” cheamă LLM-ul aici (un 💬 fără text fix 📂): la fiecare pornire a consolei, un apel plătit`,
              "hint",
              { token: "💬" },
            );
          visit(this.children(c), c.emoji === E.select);
        }
      };
      visit(this.children(main.cmd));
    }
  }

  /**
   * `➡️ @X` pe cunoștințe: un `🧠` fără pași, un actor fără `agent:`, o fișă, orice intrare
   * care nu e agent, program `📄`, fragment `📑` sau model. Chemarea o aduce în context,
   * ca `🧬(op: "RECALL", target: @X)`; un agent vorbește, un protocol sau un fragment rulează.
   */
  /** Un protocol: un `🧠` cu pași `➡️`. Se cheamă ca un program, cu parametri `📥`. */
  isProtocol(cmd: Command): boolean {
    return (
      cmd.emoji === E.concept &&
      !isTemplate(cmd) &&
      this.children(cmd).some((n) => n.kind === "call" || n.step)
    );
  }

  recallsOnCall(cmd: Command): boolean {
    if (this.agentOf(cmd) || isTemplate(cmd)) return false;
    // o fațetă cu schemă, chemată, face ce spune schema (vezi Runtime.call)
    if (this.language.facet(cmd.emoji)) return false;
    if (cmd.emoji === E.paper || cmd.emoji === E.fragment) return false;
    return !this.children(cmd).some((n) => n.kind === "call" || n.step);
  }

  /**
   * `➡️ @X` spre ceva care nu face nimic: un fragment sau un program fără pași, un agent
   * fără pași `➡️`. (Cunoștințele chemate intră în context: `recallsOnCall`.)
   */
  private checkEmptyCalls(nodes: Node[], file = INDEX_FILE): void {
    for (const node of nodes) {
      if (node.kind === "call") {
        if (!node.step) continue;
        const id = node.target.ref.at(-1)!;
        const entity = this.entities.get(id);
        if (!entity || node.target.ref.length > 1) continue;
        // argumentele date, sau parametrii obligatorii ai unui program chemat fără ele
        const facet = this.language.facet(entity.cmd.emoji);
        if (
          node.args?.length ||
          facet ||
          ((entity.cmd.emoji === E.paper || this.actorOf(entity.cmd)) &&
            this.paramsOf(entity.cmd).length)
        )
          this.checkCallArgs(node, entity, file);
        // o fațetă cu schemă face ce spune schema (sau un speech, implicit)
        if (facet) continue;
        const agent = this.agentOf(entity.cmd);
        const steps = agent
          ? agent.steps(this)
          : this.children(entity.cmd).filter(
              (n) => n.kind === "call" || n.step,
            );
        if (!steps.length && !this.recallsOnCall(entity.cmd))
          this.report(
            `${file}:${node.span?.line ?? "?"}: ➡️ @${id} n-are pași, deci nu face nimic`,
            "warning",
            { token: `@${id}` },
          );
        continue;
      }
      // un 💬 fără text fix într-un 🔁: un apel LLM la fiecare tură a repetiției
      if (node.kind === "command" && node.emoji === E.repeat) {
        const max = getAttr(node, "max");
        const visit = (nodes: readonly Node[]) => {
          for (const c of commandsOf(nodes)) {
            if (
              c.emoji === E.message &&
              !commandsOf(this.children(c)).some((x) => x.emoji === E.content)
            )
              this.report(
                `${this.rel(this.fileOf(c))}:${c.span?.line ?? "?"}: 💬 fără text fix 📂 într-un 🔁: cheamă LLM-ul la fiecare tură a repetiției${typeof max === "number" ? ` (până la ${max})` : ""}; mută-l după 🔁 sau dă-i un 📂`,
                "warning",
                { token: "💬" },
              );
            visit(this.children(c));
          }
        };
        visit(this.children(node));
      }
      // 📡 doar emite: un corp sub el nu rulează niciodată (voiai să asculți evenimentul)
      if (
        node.kind === "command" &&
        node.emoji === E.signal &&
        node.body?.length
      ) {
        const event = JSON.stringify(attrText(node, "event") ?? "…");
        this.report(
          `${this.rel(this.fileOf(node))}:${node.span?.line ?? "?"}: 📡(event: ${event}) emite evenimentul, iar corpul lui nu rulează niciodată; ca să-l asculți: 🔀(on: ${event}) { … } sau ⚓️(event: ${event}) { … }`,
          "warning",
          { token: "📡" },
        );
      }
      // în corpul unui agent, ➡️ 🔀(on: "INPUT") e un pas, nu o regulă: agentul n-ar
      // mai reacționa la mesaje (într-un program chemat, e doar un pas)
      if (node.kind === "command" && this.agentOf(node))
        for (const rule of commandsOf(this.children(node))) {
          const on = rule.emoji === E.select && getAttr(rule, "on");
          if (rule.step && on !== undefined && on !== false)
            this.report(
              `${this.rel(this.fileOf(rule))}:${rule.span?.line ?? "?"}: ➡️ 🔀(on: ${JSON.stringify(on)}) e un pas, nu o regulă: fără ➡️, ${this.agentOf(node)!.name} reacționează la ${String(on)}`,
              "warning",
              { token: "🔀" },
            );
        }
      this.checkEmptyCalls(this.children(node), this.rel(this.fileOf(node)));
    }
  }

  /**
   * Argumentele unui `➡️ @X(...)`: le primesc doar fragmentele `📑` (legate la rulare),
   * programele `📄` și rolurile `👤(actor: @AGENT, id: @ROL)` cu parametri `📥` (legate
   * aici, ca greșelile să se vadă la încărcare).
   */
  private checkCallArgs(node: Call, entity: Entity, file: string): void {
    const where = `${file}:${node.span?.line ?? "?"}`;
    const { emoji } = entity.cmd;
    if (emoji === E.fragment) return;
    // o fațetă cu schemă se cheamă cu parametrii de apel ai schemei (📥(call: true))
    const facet = this.language.facet(emoji);
    if (facet) {
      const allowed = new Map(facet.callParams.map((p) => [p.name, p]));
      const given = new Set<string>();
      for (const a of node.args ?? []) {
        const k = canonicalKey(a.key);
        given.add(k);
        if (!allowed.has(k))
          this.report(
            `${where}: ${facet.display} „${facet.name}” nu are parametrul de apel «${a.key}» (are: ${[...allowed.keys()].join(", ") || "niciunul"}; îl declari în schemă cu 📥(param: "${a.key}", call: true))`,
            "error",
            { token: `@${entity.id}` },
          );
      }
      for (const p of facet.callParams)
        if (p.required && !given.has(p.name))
          this.report(
            `${where}: ${facet.display} „${facet.name}” cere la apel parametrul «${p.name}»`,
            "error",
            { token: `@${entity.id}` },
          );
      return;
    }
    const role = !!this.actorOf(entity.cmd);
    const protocol = this.isProtocol(entity.cmd);
    if ((emoji !== E.paper && !role && !protocol) || this.agentOf(entity.cmd)) {
      this.report(
        `${where}: @${entity.id} nu primește argumente: doar un fragment 📑, un program 📄, un protocol 🧠 (cu pași) sau un rol 👤(actor:) cu parametri 📥`,
        "error",
        { token: `@${entity.id}` },
      );
      return;
    }
    const given = node.args ?? [];
    const args = given.filter(
      (a) => !["each", "for"].includes(canonicalKey(a.key)),
    );
    if (args.length < given.length)
      this.report(
        `${where}: each:/for: merg doar la fragmente 📑, nu la un program 📄, un protocol sau un rol`,
        "error",
        { token: `@${entity.id}` },
      );
    if (args.length && !this.paramsOf(entity.cmd).length) {
      this.report(
        `${where}: @${entity.id} nu are parametri 📥: declară-i în el, de exemplu 📥(param: "${args[0]!.key}")`,
        "error",
        { token: `@${entity.id}` },
      );
      return;
    }
    this.bind(entity.cmd, args, where, true);
  }

  /**
   * Un habitat e un namespace, nu un program: pașii `➡️` scriși direct în el nu pornesc
   * singuri (doar cu `/run`). Regulile cu eveniment sau condiție ascultă oricum.
   */
  private checkHabitatSteps(entity: Entity): void {
    for (const node of entity.cmd.body ?? []) {
      if (!node.step) continue;
      // programul principal (➡️ 📄(main: true)) pornește singur, la deschiderea consolei
      if (
        node.kind === "command" &&
        node.emoji === E.paper &&
        getAttr(node, "main") === true
      )
        continue;
      this.report(
        `${this.rel(this.fileOf(entity.cmd))}:${node.span?.line ?? "?"}: 📄 „${titleOf(entity.cmd)}” e un habitat (namespace), nu un program: pașii lui ➡️ nu pornesc singuri. Pentru un program, pune ➡️ în fața declarației: ➡️ 📄(paper: …)`,
        "warning",
      );
      return;
    }
  }

  /** Corpul unei comenzi, cu tot ce a importat prin `file:`. */
  children(cmd: Command): Node[] {
    const imported = this.imports.get(cmd);
    return imported ? [...(cmd.body ?? []), ...imported] : (cmd.body ?? []);
  }

  /** Fișierul .kn în care e scrisă o comandă (sau un apel `➡️ @F`). */
  fileOf(node: Node): string {
    return this.files.get(node) ?? join(this.root, INDEX_FILE);
  }

  agentOf(cmd: Command): Agent | undefined {
    return this.agentsByCmd.get(cmd);
  }

  /** Agentul pe care îl joacă un rol `👤(actor: @ID)`. */
  actorOf(cmd: Command): Agent | undefined {
    const key = this.actorsByCmd.get(cmd);
    return key === undefined ? undefined : this.agents.get(key);
  }

  /** Rolurile unui agent în scene (`👤(actor: @ID) { ... }`), în ordinea din fișiere. */
  /**
   * Habitatele marcate `main: true` (pe `📄`-ul habitatului sau pe cel care îl importă cu
   * `file:`), în ordinea din fișiere. Consola pornește cu primul.
   */
  mainHabitats(): Habitat[] {
    const out: Habitat[] = [];
    const byCmd = new Map(
      [...this.habitats.values()].map((h) => [h.entity.cmd, h] as const),
    );
    const visit = (nodes: readonly Node[]) => {
      for (const cmd of commandsOf(nodes)) {
        if (cmd.emoji === E.paper && getAttr(cmd, "main") === true) {
          const root = byCmd.has(cmd)
            ? cmd
            : commandsOf(this.imports.get(cmd) ?? []).find((c) => byCmd.has(c));
          const habitat = root && byCmd.get(root);
          if (habitat && !out.includes(habitat)) out.push(habitat);
        }
        visit(cmd.body ?? []);
      }
    };
    for (const [body] of this.parsed) visit(body);
    return out;
  }

  /**
   * Biblioteca unui agent: intrările din programul lui, un `➡️ 📄` (cu id) care conține un
   * singur agent. Implicit intră în prompt cu agentul; cu `semantic: true` pe `📄`, se
   * caută după sens la fiecare mesaj.
   */
  libraryOf(
    agent: Agent,
  ): { paper: Entity; entries: Entity[]; semantic: boolean } | undefined {
    const paper = this.entities.get(agent.key)?.parent;
    if (!paper || paper.cmd.emoji !== E.paper || !paper.cmd.step) return;
    const agents = commandsOf(this.children(paper.cmd)).filter((c) =>
      this.agentOf(c),
    );
    if (agents.length !== 1 || agents[0] !== agent.cmd) return;
    const entries = [...this.entities.values()].filter(
      (e) =>
        e.parent === paper &&
        e.cmd.emoji !== E.agent &&
        e.cmd.emoji !== E.paper &&
        !isTemplate(e.cmd) &&
        !isHidden(e.cmd),
    );
    return {
      paper,
      entries,
      semantic: getAttr(paper.cmd, "semantic") === true,
    };
  }

  /** Programele `➡️ 📄(main: true)`: primul rulează la pornirea consolei, fără LLM. */
  mainPrograms(): Entity[] {
    return [...this.entities.values()].filter(
      (e) =>
        e.cmd.emoji === E.paper &&
        e.cmd.step === true &&
        getAttr(e.cmd, "main") === true,
    );
  }

  /** Agenții marcați `👤(agent: …, main: true)`. Consola pornește cu primul. */
  mainAgents(): Agent[] {
    return [...this.agents.values()].filter(
      (a) => getAttr(a.cmd, "main") === true,
    );
  }

  rolesOf(agent: Agent): Command[] {
    return this.roles.get(agent.key) ?? [];
  }

  /** Rândurile unui tabel `🗂️`, în ordine. */
  rowsOf(table: Command): Row[] {
    return commandsOf(this.children(table))
      .filter((c) => c.emoji === E.row)
      .map((cmd) => {
        const key = getAttr(cmd, "key");
        return { key: isRef(key) ? key.ref.at(-1)! : String(key ?? ""), cmd };
      });
  }

  /** E un tabel `🗂️(table: ..., id: @ID)`? */
  isTable(id: string): boolean {
    return this.entities.get(id)?.cmd.emoji === E.table;
  }

  /** Rândul cu cheia dată (fără majuscule și diacritice). */
  row(table: string, key: string): Row | undefined {
    const entity = this.entities.get(table);
    if (entity?.cmd.emoji !== E.table) return undefined;
    const rows = this.rowsOf(entity.cmd);
    const n = normalize(key);
    return (
      rows.find((r) => r.key === key) ??
      rows.find((r) => normalize(r.key) === n)
    );
  }

  /**
   * Un apel `➡️ @F(...)` rulat acum: pașii fragmentului, cu argumentele puse în locul
   * lui `@ARGS`. Cu `each: @TABEL`, o dată pe rând; un rând al cărui cheie e un agent
   * rulează ca rolul lui. `problems` primește ce nu s-a putut lega.
   */
  instantiate(call: Call, problems: string[]): Node[] {
    const before = this.issues.length;
    const nodes = this.include(call, this.root, [], true);
    problems.push(...this.issues.splice(before).map((i) => i.text));
    return nodes;
  }

  /** Parametrii `📥` declarați direct în corpul unei comenzi. */
  paramsOf(cmd: Command): Command[] {
    return commandsOf(this.children(cmd)).filter((c) => c.emoji === E.param);
  }

  /**
   * Argumentele unui program `📄` (`➡️ @SCENA(song: true)`, `/run @SCENA(song: true)`):
   * legate de parametrii lui `📥`, cu valorile implicite pentru cei nedați. Scena nu se
   * copiază (agenții ei rămân ei înșiși): runtime-ul pune valorile în contextul rulării,
   * de unde le citește `@ARGS::@NUME`. `problems`: parametri necunoscuți sau lipsă.
   */
  bindArgs(
    cmd: Command,
    attrs: readonly Attribute[],
    where: string,
    problems: string[],
  ): Map<string, Expr> {
    const before = this.issues.length;
    const { values } = this.bind(cmd, [...attrs], where, true);
    problems.push(...this.issues.splice(before).map((i) => i.text));
    return values;
  }

  /** Agentul care „deține” o entitate (un fragment din corpul sau din rolul lui). */
  speakerOf(id: string): Agent | undefined {
    const key = this.speakers.get(id);
    return key === undefined ? undefined : this.agents.get(key);
  }

  rel(path: string): string {
    return relative(this.root, path) || ".";
  }

  /**
   * O problemă. `text` începe cu locul (`fișier:linie: ...`), ca până acum; din el se
   * scot fișierul și linia, dacă nu vin în `extra`.
   */
  private report(
    text: string,
    severity: Severity = "error",
    extra: Partial<Omit<Problem, "text" | "severity">> = {},
  ): void {
    const m = /^(.+?\.(?:kn|md)):(\d+)(?::\d+)?: ([\s\S]*)$/.exec(text);
    const file = extra.file ?? m?.[1];
    if (file !== undefined && this.stale.has(file)) return;
    this.issues.push({
      severity,
      text,
      message: m?.[3] ?? text,
      ...(m ? { file: m[1], line: Number(m[2]) } : {}),
      ...extra,
    });
  }

  /** Textul unui fișier: din editor (overlay), altfel de pe disc. */
  private async read(file: string): Promise<string> {
    return this.overlay.get(file) ?? (await readFile(file, "utf8"));
  }

  /**
   * Verificările din registrul limbajului (`schema.ts`), pe un fișier abia parsat:
   * atribute necunoscute pe comenzile închise, atribute obligatorii lipsă și aliasuri
   * românești ale cheilor de limbaj (sugestie: numele englez).
   */
  private lintFile(nodes: readonly Node[], file: string, text: string): void {
    const rel = this.rel(file);
    const at = (
      span:
        { line: number; col: number; start?: number; end?: number } | undefined,
    ) =>
      span
        ? { line: span.line, col: span.col, start: span.start, end: span.end }
        : {};
    const alias = (a: Attribute) => {
      const k = canonicalKey(a.key);
      if (!KEYS[k] || k === a.key) return;
      this.report(
        `${rel}:${a.span?.line ?? "?"}: «${a.key}» e aliasul lui «${k}»; numele limbajului e ${k}`,
        "hint",
        { ...at(a.span), token: a.key, fix: { from: a.key, to: k } },
      );
    };
    for (const node of nodes) {
      if (node.kind === "call") {
        for (const a of node.args ?? []) {
          const k = canonicalKey(a.key);
          if (k === "each" || k === "for") alias(a);
        }
        continue;
      }
      const lang = this.language;
      const spec = lang.emojiSpec(node.emoji);
      const op = spec?.emoji === "🧬" ? attrText(node, "op") : undefined;
      const known = lang.attrsFor(node.emoji, op);
      const names = new Set(known.map((a) => a.name));
      const closed = spec && (!spec.open || (op && lang.opSpec(op)));
      const shown = lang.facet(node.emoji)?.display ?? spec?.emoji;
      for (const a of node.attrs ?? []) {
        const k = canonicalKey(a.key);
        const line = a.span?.line ?? node.span?.line ?? "?";
        this.lintCalls(a.value, `${rel}:${line}`, at(a.span));
        if (closed && !names.has(k)) {
          this.report(
            `${rel}:${line}: ${shown} nu știe atributul «${a.key}» (știe: ${[...names].join(", ")})`,
            "error",
            { ...at(a.span), token: a.key },
          );
          continue;
        }
        alias(a);
        // un atribut dintr-o schemă a workspace-ului: tipul și valorile se verifică
        const s = known.find((x) => x.name === k);
        if (!s?.schema) continue;
        const actual = literalType(a.value);
        if (actual && !fitsAttrType(s.type, actual))
          this.report(
            `${rel}:${line}: «${a.key}» e ${s.type} în schema lui ${shown}, dar primește ${actual}`,
            "error",
            { ...at(a.span), token: a.key },
          );
        else if (
          s.values?.length &&
          typeof a.value === "string" &&
          !s.values.includes(a.value)
        )
          this.report(
            `${rel}:${line}: ${shown} ${a.key}: "${a.value}" nu e în schemă (${s.values.join(", ")})`,
            s.strict ? "error" : "warning",
            { ...at(a.span), token: a.value },
          );
      }
      const facet = lang.facet(node.emoji);
      if (facet && node.data?.length) {
        const where = `${rel}:${node.span?.line ?? "?"}`;
        if (!facet.data)
          this.report(
            `${where}: ${facet.display} nu primește date [ ] (schema nu are 📥(data: ...))`,
            "error",
            { line: node.span?.line, col: node.span?.col, token: node.emoji },
          );
        else
          for (const v of node.data) {
            const actual = literalType(v);
            if (actual && !fitsAttrType(facet.data.type, actual))
              this.report(
                `${where}: ${facet.display} primește în [ ] ${facet.data.type}, nu ${actual}`,
                "error",
                { token: isRef(v) ? `@${v.ref.join("::@")}` : String(v) },
              );
          }
      }
      for (const req of known.filter((a) => a.required))
        if (getAttr(node, req.name) === undefined)
          this.report(
            `${rel}:${node.span?.line ?? "?"}: ${node.emoji} cere atributul «${req.name}»`,
            "error",
            { line: node.span?.line, col: node.span?.col, token: node.emoji },
          );
      // 🧩 e atitudine: în prompt intră doar stance:, iar restul atributelor se pierd
      if (
        node.emoji === "🧩" &&
        !lang.facet("🧩") &&
        getAttr(node, "stance") === undefined
      ) {
        const other = node.attrs?.find((a) => canonicalKey(a.key) !== "id");
        this.report(
          `${rel}:${node.span?.line ?? "?"}: 🧩 fără stance: nu intră în prompt ca atitudine${other ? ` («${other.key}» se pierde)` : ""}; pentru o regulă fixă scrie ⚖️(intent: "...") [ "..." ]`,
          "warning",
          { line: node.span?.line, col: node.span?.col, token: node.emoji },
        );
      }
      if (
        node.emoji === E.param &&
        getAttr(node, "param") === undefined &&
        getAttr(node, "data") === undefined
      )
        this.report(
          `${rel}:${node.span?.line ?? "?"}: 📥 cere param: (un parametru sau un atribut din schemă) sau data: (lista dintre [ ], într-o schemă)`,
          "error",
          { line: node.span?.line, col: node.span?.col, token: node.emoji },
        );
      if (node.emoji === E.state) this.lintField(node, rel);
      this.lintConvention(node, rel, text);
      for (const child of node.body ?? [])
        if (
          child.kind === "command" &&
          isImplicitStep(node, child) &&
          child.span?.start !== undefined
        ) {
          const arrow = /^➡\uFE0F?[ \t]*/u.exec(text.slice(child.span.start));
          if (arrow)
            this.report(
              `${rel}:${child.span.line}: convenție: în corpul unui ${node.emoji === E.repeat ? "🔁" : "⚓️"}, ${child.emoji} e pas și fără ➡️`,
              "hint",
              {
                line: child.span.line,
                col: child.span.col,
                token: "➡️",
                edit: {
                  title: "Scoate ➡️",
                  start: child.span.start,
                  end: child.span.start + arrow[0].length,
                  newText: "",
                },
              },
            );
        }
      if (node.body) this.lintFile(node.body, file, text);
    }
  }

  /**
   * Convenția Krakoan pe o comandă (docs/kn-dsl.md §4): felurile care se exclud (`👤`, `🧱`,
   * `📥`), atributele fără efect pentru felul ales, `template: true` pe un `👤`, apoi ordinea:
   * numele primul și `id` imediat după el (sugestii, cu reparație).
   */
  private lintConvention(node: Command, rel: string, text: string): void {
    const spec = this.language.emojiSpec(node.emoji);
    const attrs = node.attrs ?? [];
    if (!spec || !attrs.length) return;
    const shown = this.language.facet(node.emoji)?.display ?? spec.emoji;
    const keys = attrs.map((a) => canonicalKey(a.key));
    const lineOf = (a: Attribute) => a.span?.line ?? node.span?.line ?? "?";
    const at = (a: Attribute) => ({
      line: a.span?.line ?? node.span?.line,
      col: a.span?.col ?? node.span?.col,
      token: a.key,
    });
    // reface atributele dintre primul și ultimul, cu separatorii lor (virgule, rânduri noi)
    const spans = attrs.every(
      (a) => a.span?.start !== undefined && a.span.end !== undefined,
    );
    const rewrite = (parts: string[]) => {
      const first = attrs[0]!.span!.start!;
      const last = attrs.at(-1)!.span!.end!;
      const seps = attrs
        .slice(1)
        .map((a, i) => text.slice(attrs[i]!.span!.end!, a.span!.start!));
      return {
        start: first,
        end: last,
        newText: parts.map((p, i) => (i ? seps[i - 1]! : "") + p).join(""),
      };
    };
    const slice = (a: Attribute) => text.slice(a.span!.start!, a.span!.end!);
    if (spec.kinds) {
      const kinds = spec.kinds;
      // la 👤, template: e un fel (cu nume); template: true nu e
      const marker =
        node.emoji === E.agent
          ? attrs.findIndex(
              (a, i) => keys[i] === "template" && typeof a.value !== "string",
            )
          : -1;
      const found = keys
        .map((k, i) => ({ k, i }))
        .filter((x) => x.k in kinds && x.i !== marker);
      if (marker >= 0) {
        const a = attrs[marker]!;
        const agent = found.find((x) => x.k === "agent");
        const name = agent && attrs[agent.i]!.value;
        this.report(
          `${rel}:${lineOf(a)}: la 👤, template e un fel, nu un marcaj; scrie 👤(template: ${typeof name === "string" ? JSON.stringify(name) : '"Nume"'})`,
          "error",
          {
            ...at(a),
            ...(agent &&
              typeof name === "string" &&
              spans &&
              found.length === 1 && {
                edit: {
                  title: `Fă-l model: 👤(template: ${JSON.stringify(name)})`,
                  ...rewrite(
                    attrs
                      .map((x, i) =>
                        i === agent.i
                          ? `template: ${text.slice(x.span!.start!, x.span!.end!).replace(/^[^:]*:\s*/u, "")}`
                          : i === marker
                            ? ""
                            : slice(x),
                      )
                      .filter(Boolean),
                  ),
                },
              }),
          },
        );
      }
      if (found.length > 1) {
        for (const x of found.slice(1))
          this.report(
            `${rel}:${lineOf(attrs[x.i]!)}: ${shown} e deja «${found[0]!.k}»; «${attrs[x.i]!.key}» e alt fel de ${shown}`,
            "error",
            at(attrs[x.i]!),
          );
        return;
      }
      const kind = found[0]?.k;
      if (kind) {
        const own = new Set(spec.attrs.map((a) => a.name));
        const ok = new Set([...kinds[kind]!, ...COMMON_KIND_ATTRS, kind]);
        attrs.forEach((a, i) => {
          const k = keys[i]!;
          if (i === marker || !own.has(k) || ok.has(k)) return;
          this.report(
            `${rel}:${lineOf(a)}: «${a.key}» nu are efect pe un ${shown} «${kind}» (are sens pentru: ${[...kinds[kind]!].join(", ") || "niciun atribut în afară de id"})`,
            "warning",
            at(a),
          );
        });
      }
    }
    const names = nameKeys(spec);
    const n = keys.findIndex((k) => names.includes(k));
    if (n < 0) return;
    const id = keys.indexOf("id");
    if (n === 0 && (id < 0 || id === 1)) return;
    const order = [n, ...(id >= 0 ? [id] : [])];
    order.push(...attrs.map((_, i) => i).filter((i) => !order.includes(i)));
    const a = n > 0 ? attrs[n]! : attrs[id]!;
    this.report(
      n > 0
        ? `${rel}:${lineOf(a)}: convenție: «${a.key}» e numele comenzii și stă primul`
        : `${rel}:${lineOf(a)}: convenție: id-ul stă imediat după nume`,
      "hint",
      {
        ...at(a),
        ...(spans && {
          edit: {
            title: "Ordinea Krakoan: numele, id, restul",
            ...rewrite(order.map((i) => slice(attrs[i]!))),
          },
        }),
      },
    );
  }

  /**
   * O declarație fără nume scris care înlocuiește una moștenită cu același nume implicit
   * (`🔑[…]` peste cheile modelului): de obicei voiai să le aduni. Cu un nume (`🔑(keys:
   * "Beast")`) se adaugă; cu același nume scris, înlocuirea e voită și nu se semnalează.
   */
  private checkImplicitReplacements(): void {
    const seen = new Set<Command>();
    for (const entity of this.entities.values()) {
      const own = new Set(commandsOf(this.children(entity.cmd)));
      for (const r of lineageOf(entity.cmd, this).replaced) {
        if (seen.has(r.by) || !own.has(r.by)) continue;
        seen.add(r.by);
        const name = commandName(r.by, this.language);
        const spec = this.language.emojiSpec(r.by.emoji);
        if (!name?.implicit || !spec) continue;
        const key = nameKeys(spec)[0];
        this.report(
          `${this.where(r.by)}: ${r.by.emoji} înlocuiește ${r.cmd.emoji} moștenit din «${titleOf(r.from)}» (același nume implicit «${name.value}»); ca să se adune, dă-i alt nume: ${r.by.emoji}(${key}: "…")`,
          "hint",
          {
            line: r.by.span?.line,
            col: r.by.span?.col,
            token: r.by.emoji,
          },
        );
      }
    }
  }

  /**
   * `genesis.d.ts` (prelude.ts): când a rămas în urmă față de schemele `🧱`, un avertisment;
   * când lipsește, dar workspace-ul are cod `.ts`, o sugestie.
   */
  private checkTypesFile(): void {
    const file = join(this.root, TYPES_FILE);
    const exists = existsSync(file);
    const lang = this.language;
    const hasCode =
      [
        ...lang.facets.values(),
        ...lang.functions.values(),
        ...lang.ops.values(),
      ].some((s) => s.file) || existsSync(join(this.root, "ops"));
    if (!exists && !hasCode) return;
    const text = workspaceTypes(lang);
    if (text === undefined) return;
    if (!exists)
      this.report(
        `${TYPES_FILE}: lipsește; \`genesis types\` (sau /types) scrie tipurile pentru codul .ts: ce primesc fațetele, funcțiile și operațiile`,
        "hint",
      );
    else if (readFileSync(file, "utf8") !== text)
      this.report(
        `${TYPES_FILE}:1: a rămas în urmă față de schemele 🧱 sau de GenesisAI; rescrie-l cu \`genesis types\` (sau /types)`,
        "warning",
      );
  }

  /** Fișierele `.ts` ale schemelor. */
  codeFiles(): string[] {
    const lang = this.language;
    return [
      ...new Set(
        [
          ...[...lang.facets.values()].map((f) => f.file),
          ...[...lang.ops.values()].map((o) => o.file),
          ...[...lang.functions.values()].map((f) => f.file),
        ].filter((f): f is string => !!f),
      ),
    ];
  }

  /** Încarcă (sau reîncarcă, dacă s-au schimbat) modulele codului. */
  async loadCode(): Promise<void> {
    if (canRunTypeScript()) await this.modules.load(this.codeFiles());
  }

  /** Fiecare schemă cu cod are exportul ei în fișier (citit din text, fără să ruleze). */
  private checkExports(): void {
    const lang = this.language;
    const schemas: [Command, string, string | undefined][] = [
      ...[...lang.facets.values()].map(
        (f) => [f.cmd, f.name, f.file] as [Command, string, string | undefined],
      ),
      ...[...lang.ops.values()].map(
        (o) =>
          [o.cmd, attrText(o.cmd, "op") ?? o.name, o.file] as [
            Command,
            string,
            string | undefined,
          ],
      ),
      ...[...lang.functions.values()].map(
        (f) =>
          [f.cmd!, f.name, f.file] as [Command, string, string | undefined],
      ),
    ];
    for (const [cmd, name, file] of schemas) {
      if (!file) continue;
      const text = this.overlay.get(file) ?? readCode(file);
      if (text === undefined) continue; // lipsa fișierului e raportată la file:
      if (!pickExport(scanExports(text), name))
        this.report(
          `${this.where(cmd)}: ${this.rel(file)} nu exportă ${name} (caut: ${exportList(name)})`,
          "error",
          { token: name },
        );
    }
  }

  /**
   * Rulează codul schemelor: întâi încărcarea (o eroare de sintaxă în .ts e o problemă a
   * schemei), apoi `check(fațeta)` pe fiecare fațetă de felul ei.
   */
  private async runChecks(): Promise<void> {
    if (!canRunTypeScript()) return;
    await this.loadCode();
    for (const [file, error] of this.modules.errors)
      this.report(`${this.rel(file)}:1: nu se încarcă: ${error}`, "error");
    const visit = (nodes: readonly Node[]) => {
      for (const cmd of commandsOf(nodes)) {
        const schema = this.language.facet(cmd.emoji);
        const check =
          schema?.file && this.modules.hooks(schema.file, schema.name)?.check;
        if (check && !cmd.step) {
          let found: unknown;
          try {
            found = check(facetView(cmd, this.language));
          } catch (err) {
            found = `check a eșuat: ${(err as Error).message}`;
          }
          const list = Array.isArray(found) ? found : [found];
          for (const m of list)
            if (typeof m === "string" && m)
              this.report(
                `${this.where(cmd)}: ${schema.display} ${m}`,
                "error",
                {
                  line: cmd.span?.line,
                  col: cmd.span?.col,
                  token: cmd.emoji,
                },
              );
        }
        visit(this.children(cmd));
      }
    };
    visit(this.body);
  }

  /** Apelurile de funcții dintr-o expresie: funcția există, câte argumente, notația zarurilor. */
  private lintCalls(e: Expr, where: string, pos: Partial<Problem>): void {
    if (typeof e !== "object" || e === null || isRef(e)) return;
    if ("arg" in e) return this.lintCalls(e.arg, where, pos);
    if ("left" in e) {
      this.lintCalls(e.left, where, pos);
      return this.lintCalls(e.right, where, pos);
    }
    for (const a of e.args) this.lintCalls(a, where, pos);
    if (e.op !== "call") return;
    const spec = this.language.func(e.name);
    if (!spec) {
      const all = this.language.allFunctions().map((f) => f.name);
      this.report(
        `${where}: ${e.name}() nu e o funcție (sunt: ${all.join(", ")}; zarurile și funcțiile tale se declară cu 🧱)`,
        "error",
        { ...pos, token: e.name },
      );
      return;
    }
    const min = spec.params.filter((p) => p.required).length;
    const max = spec.variadic
      ? Infinity
      : spec.params.length + (spec.label ? 1 : 0);
    if (e.args.length < min || e.args.length > max)
      this.report(
        `${where}: ${spec.name}(${spec.params.map((p) => p.name).join(", ")}${spec.label ? ", etichetă?" : ""}) primește ${min === max ? min : max === Infinity ? `cel puțin ${min}` : `${min}–${max}`} argumente, nu ${e.args.length}`,
        "error",
        { ...pos, token: e.name },
      );
    const notation = e.args[0];
    if (spec.name === "roll" && typeof notation === "string") {
      const bad = checkNotation(notation);
      if (bad)
        this.report(`${where}: roll("${notation}"): ${bad}`, "error", {
          ...pos,
          token: notation,
        });
    }
  }

  /** Caută un agent după id (`@X` sau `X`) ori după nume (fără majuscule, prefix). */
  findAgent(query: string): Agent | undefined {
    const n = normalize(query.replace(/^@/, ""));
    const byAlias = [...this.agents.values()].find((a) =>
      a.aliases.some((alias) => normalize(alias) === n),
    );
    const found = findByName(this.agents, query, (a) => a.name);
    // un alias exact bate un prefix de nume („wade” → Deadpool, nu „Wade Wilson Base”)
    return found &&
      (!byAlias ||
        normalize(found.name) === n ||
        found.key === query.replace(/^@/, ""))
      ? found
      : (byAlias ?? found);
  }

  /** Un jucător după id (`@X` sau `X`), nume sau alias (fără majuscule și diacritice). */
  findPlayer(query: string): Player | undefined {
    const q = query.replace(/^@/, "");
    const n = normalize(q);
    return (
      this.players.get(q) ??
      [...this.players.values()].find((p) =>
        [p.name, ...p.aliases].some((name) => normalize(name) === n),
      )
    );
  }

  /** `Kurt: text`: un mesaj scris de un jucător anume (doar cu un jucător declarat). */
  spokenBy(line: string): { player: Player; text: string } | undefined {
    const m = /^([^,:]{2,40}):\s*(\S[\s\S]*)$/u.exec(line);
    const player = m && this.findPlayer(m[1]!.trim());
    return player ? { player, text: m[2]! } : undefined;
  }

  /**
   * Un mesaj din consolă adresat unui agent anume, fără `/agent`:
   * - `@deadpool text`: doar textul ajunge la agent;
   * - `Deadpool, text` / `Deadpool: text` / `Deadpool! text`, cu un salut înainte sau nu
   *   (`Hei Wade, …`, `Salut, Wade! …`, `Hey Cypher știai…`);
   * - vocativul la final: `…, ce zici, Wade?`.
   * Mesajul rămâne cum e scris. Un nume în mijlocul propoziției e o menționare, nu o
   * adresare: de ea se ocupă regulile agenților (`@INPUT has @SELF`).
   */
  addressed(line: string): { agent: Agent; text: string } | undefined {
    const at = /^@(\S+)\s+(\S[\s\S]*)$/u.exec(line);
    if (at) {
      const agent = this.findAgent(at[1]!);
      return agent && { agent, text: at[2]! };
    }
    const byName = (text: string) => {
      const n = normalize(text);
      return n
        ? [...this.agents.values()].find((a) =>
            a.names.some((name) => normalize(name) === n),
          )
        : undefined;
    };
    // la început: salutul (opțional), apoi numele; fără salut, numele cere , : sau !
    const words = line.trim().split(/\s+/u);
    const greeted = GREETINGS.has(normalize(words[0] ?? ""));
    const from = greeted ? 1 : 0;
    for (let n = Math.min(4, words.length - from - 1); n >= 1; n--) {
      const name = words.slice(from, from + n);
      if (!greeted && !/[,:!]$/u.test(name.at(-1)!)) continue;
      const agent = byName(name.join(" "));
      if (agent) return { agent, text: line };
    }
    // la final: „…, Wade?”
    const tail = /,\s*([^,:;!?]{2,40}?)\s*[?!.…]*\s*$/u.exec(line);
    const agent = tail && byName(tail[1]!);
    return agent ? { agent, text: line } : undefined;
  }

  findHabitat(query: string): Habitat | undefined {
    return findByName(this.habitats, query, (h) => h.name);
  }

  findEntity(query: string): Entity | undefined {
    return findByName(this.entities, query, (e) => titleOf(e.cmd));
  }

  /** Entitatea `id` și tot ce e declarat (sau importat) în ea. */
  within(id: string): Entity[] {
    const root = this.entities.get(id);
    if (!root) return [];
    return [...this.entities.values()].filter((e) => {
      for (let p: Entity | null = e; p; p = p.parent)
        if (p === root) return true;
      return false;
    });
  }

  /**
   * Intrările menționate în text, după glosar (termenii lungi primii).
   * Cu `scope`, doar cele din entitatea respectivă (de ex. un habitat).
   */
  mentioned(text: string, scope?: string): Entity[] {
    const allowed = scope ? new Set(this.within(scope)) : null;
    return this.glossary
      .match(text)
      .map((id) => this.entities.get(id)!)
      .filter((e) => !allowed || allowed.has(e));
  }

  /**
   * Fișierele .kn și .md din workspace pe care nu le leagă nimic. Nu se uită în
   * `archive/` (documente păstrate doar ca referință), `sessions/` (sesiuni salvate, încărcate
   * cu /session load), `ops/`, `node_modules/` și dosarele ascunse.
   */
  async unlinkedFiles(): Promise<string[]> {
    const entries = await readdir(this.root, {
      recursive: true,
      withFileTypes: true,
    });
    return entries
      .filter((e) => e.isFile() && /\.(kn|md)$/.test(e.name))
      .map((e) => join(e.parentPath, e.name))
      .filter(
        (p) =>
          !/(^|\/)(node_modules|ops|archive|sessions|drafts|\.[^/]+)\//.test(
            this.rel(p),
          ),
      )
      .filter((p) => !this.linked.has(p))
      .sort();
  }

  // ── Încărcare ─────────────────────────────────────────────────────────

  private async loadFile(
    file: string,
    stack: string[],
    from = "",
    /** Fișierul .md al blocului care importă: `file: "#Titlu"` caută în el și aici. */
    md?: string,
  ): Promise<Node[]> {
    if (stack.includes(file)) {
      this.report(
        `Import circular: ${[...stack, file].map((f) => this.rel(f)).join(" → ")}`,
      );
      return [];
    }
    // un fișier importat din două locuri s-ar declara de două ori: îl încarc o dată
    const first = this.importedFrom.get(file);
    if (first !== undefined) {
      this.report(
        `${this.rel(file)} e importat de două ori: din ${first} și din ${from}; contează doar primul`,
        "warning",
      );
      return [];
    }
    this.importedFrom.set(file, from);
    this.linked.add(file);
    let body: Node[];
    const text = await this.read(file);
    try {
      body = parse(text, this.rel(file)).body;
      if (this.lastGood && this.overlay.has(file))
        this.lastGood.set(file, text);
    } catch (err) {
      if (!(err instanceof KnSyntaxError)) throw err;
      this.report(err.format(), "error", {
        file: this.rel(file),
        line: err.span.line,
        col: err.span.col,
        start: err.span.start,
        message: err.message,
      });
      const good = this.overlay.has(file)
        ? this.lastGood?.get(file)
        : undefined;
      if (good === undefined || good === text) return [];
      try {
        body = parse(good, this.rel(file)).body;
      } catch {
        return [];
      }
      this.stale.add(this.rel(file));
    }
    this.parsed.push([body, file, text]);
    // Un 📄 fără ➡️ la începutul unui fișier importat e indexul unui habitat.
    if (stack.length > 0) {
      for (const cmd of commandsOf(body)) {
        if (cmd.emoji === E.paper && !cmd.step) this.habitatRoots.add(cmd);
      }
    }
    await this.resolveLinks(body, file, [...stack, file], md);
    return body;
  }

  private async resolveLinks(
    nodes: Node[],
    file: string,
    stack: string[],
    /** Fișierul .md al celui mai apropiat bloc-părinte: `file: "#Titlu"` caută în el. */
    md?: string,
  ): Promise<void> {
    for (const node of nodes)
      if (node.kind === "call") this.files.set(node, file);
    for (const cmd of commandsOf(nodes)) {
      this.files.set(cmd, file);
      const link = attrText(cmd, "file");
      if (link !== undefined) await this.follow(cmd, link, file, stack, md);
      if (cmd.body)
        await this.resolveLinks(
          cmd.body,
          file,
          stack,
          this.contents.get(cmd)?.file ?? md,
        );
    }
  }

  /** Textul legat: o secțiune întreagă; tot fișierul, fără secțiunile luate de alte intrări. */
  private contentText(c: Content): string {
    const claims = this.claimed.get(c.file) ?? [];
    const r = c.range;
    if (!r) return withoutRanges(c.text, claims);
    // subsecțiunile luate de alte intrări rămân ale lor
    const inner = claims
      .filter((o) => o.start > r.start && o.end <= r.end)
      .map((o) => ({ start: o.start - r.start, end: o.end - r.start }));
    return withoutRanges(c.text.slice(r.start, r.end), inner);
  }

  /** Conținutul unei comenzi legate de un .md: fișierul, rândul (heading-ul secțiunii), textul. */
  contentOf(
    cmd: Command,
  ):
    { file: string; line: number; section?: string; text: string } | undefined {
    const c = this.contents.get(cmd);
    return (
      c && {
        file: c.file,
        line: c.line,
        ...(c.section && { section: c.section }),
        text: this.contentText(c),
      }
    );
  }

  /** `file: "x.md#Titlu"` (sau `"#"`: titlul intrării): bucata de sub heading. */
  private async linkSection(
    cmd: Command,
    target: string,
    anchor: string,
    where: string,
    link: string,
  ): Promise<void> {
    if (!existsSync(target)) {
      this.report(`${where}: file: "${link}" nu există`, "error", {
        token: link,
      });
      return;
    }
    this.linked.add(target);
    const md = (await this.read(target)).replace(/\r\n?/g, "\n");
    const { body } = parseFrontmatter(md);
    const offset = md.split("\n").length - body.split("\n").length;
    const title = anchor.trim() || titleOf(cmd);
    const section = findSection(body, title);
    if (!section) {
      this.report(
        `${where}: ${this.rel(target)} nu are un heading «${title}»`,
        "error",
        { token: link },
      );
      return;
    }
    const claims = this.claimed.get(target) ?? [];
    // un clon din `each:` sau dintr-o moștenire are aceeași comandă-sursă: nu se numără
    const twice = claims.find((c) => c.start === section.start);
    if (twice && twice.span !== cmd.span)
      this.report(
        `${where}: secțiunea «${section.title}» din ${this.rel(target)} e legată și la rândul ${twice.span?.line ?? "?"}: agentul ar primi același text de două ori`,
        "warning",
        { token: link },
      );
    claims.push({ ...section, span: cmd.span });
    this.claimed.set(target, claims);
    this.contents.set(cmd, {
      file: target,
      text: body,
      line: offset + section.line,
      section: section.title,
      range: { start: section.start, end: section.end },
    });
  }

  /** `file:` → .md = conținut (`#Titlu`: o secțiune), .kn sau dosar = import. */
  private async follow(
    cmd: Command,
    link: string,
    file: string,
    stack: string[],
    md?: string,
  ): Promise<void> {
    const where = `${this.rel(file)}:${cmd.span?.line ?? "?"}`;
    const hash = link.indexOf("#");
    if (hash >= 0) {
      const path = link.slice(0, hash);
      const target = path ? resolve(dirname(file), path) : md;
      if (!target) {
        this.report(
          `${where}: file: "${link}" fără fișier: un bloc-părinte legat de un .md lipsește`,
          "error",
          { token: link },
        );
        return;
      }
      if (!target.endsWith(".md")) {
        this.report(
          `${where}: o secțiune (#…) se ia doar dintr-un .md`,
          "error",
          { token: link },
        );
        return;
      }
      await this.linkSection(cmd, target, link.slice(hash + 1), where, link);
      return;
    }
    const target = resolve(dirname(file), link);
    if (!existsSync(target)) {
      this.report(`${where}: file: "${link}" nu există`);
      return;
    }
    if (statSync(target).isDirectory()) {
      const nodes: Node[] = [];
      for (const f of await knFiles(target))
        nodes.push(
          ...(await this.loadFile(
            f,
            stack,
            `${where} (dosarul „${link}”)`,
            md,
          )),
        );
      this.imports.set(cmd, nodes);
    } else if (target.endsWith(".kn")) {
      this.imports.set(cmd, await this.loadFile(target, stack, where, md));
    } else if (target.endsWith(".ts")) {
      // codul unei scheme: o fațetă, o operație, o funcție, un zar
      if (cmd.emoji !== "🧱")
        this.report(
          `${where}: un .ts se leagă doar de o schemă 🧱 (facet:, op:, function:, dice:)`,
          "error",
          { token: link },
        );
      else this.code.set(cmd, target);
    } else if (target.endsWith(".md")) {
      this.linked.add(target);
      // terminațiile Windows (\r\n) nu au ce căuta în prompt
      const md = (await this.read(target)).replace(/\r\n?/g, "\n");
      const { data, body } = parseFrontmatter(md);
      this.contents.set(cmd, {
        file: target,
        text: body,
        line: md.split("\n").length - body.split("\n").length + 1,
      });
      const id = getId(cmd);
      if (typeof data.id === "string" && id && data.id !== id)
        this.report(
          `${where}: ${this.rel(target)} are id: ${data.id}, dar intrarea are @${id}`,
          "warning",
        );
    } else {
      this.report(
        `${where}: nu știu să leg «${link}» (doar .kn, .md, un dosar sau, la o schemă 🧱, un .ts)`,
      );
    }
  }

  // ── Funcții și tabele: apelurile fără ➡️ se desfac la încărcare ────────

  /** Comenzile cu `id`, din tot arborele (și din importuri), înainte de desfacere. */
  private collect(nodes: Node[]): void {
    for (const cmd of commandsOf(nodes)) {
      const id = getId(cmd);
      if (id && !this.defs.has(id)) this.defs.set(id, cmd);
      const seen = new Set<string>();
      for (const a of cmd.attrs ?? []) {
        const k = canonicalKey(a.key);
        if (seen.has(k))
          this.report(
            `${this.where(cmd)}: atributul «${a.key}» spune același lucru ca altul din aceeași comandă`,
            "warning",
            { token: a.key },
          );
        seen.add(k);
      }
      this.collect(this.children(cmd));
    }
  }

  where(cmd: Command, file?: string): string {
    return `${this.rel(file ?? this.fileOf(cmd))}:${cmd.span?.line ?? "?"}`;
  }

  /** Desface apelurile fără `➡️` dintr-o listă de noduri (și din corpurile comenzilor). */
  private expandNodes(nodes: Node[], file: string, stack: string[]): Node[] {
    const out: Node[] = [];
    for (const node of nodes) {
      if (node.kind === "call" && !node.step) {
        out.push(...this.include(node, file, stack, false));
        continue;
      }
      if (node.kind === "command") {
        const inner = this.fileOf(node);
        if (node.body) node.body = this.expandNodes(node.body, inner, stack);
        const imported = this.imports.get(node);
        if (imported)
          this.imports.set(node, this.expandNodes(imported, inner, stack));
      }
      out.push(node);
    }
    return out;
  }

  /** Conținutul unui apel: fragmentul cu argumentele puse, o dată sau pe fiecare rând. */
  private include(
    call: Call,
    file: string,
    stack: string[],
    asStep: boolean,
  ): Node[] {
    const id = call.target.ref.at(-1)!;
    const where = `${this.rel(file)}:${call.span?.line ?? "?"}`;
    const def = this.defs.get(id);
    if (def?.emoji !== E.fragment) {
      this.report(
        def?.emoji === E.paper
          ? `${where}: @${id} e un program 📄: se cheamă ca pas, ➡️ @${id}(...)`
          : `${where}: @${id} nu e un fragment 📑`,
      );
      return [];
    }
    if (stack.includes(id) || stack.length >= MAX_EXPANSION) {
      this.report(
        `${where}: @${id} se cheamă pe sine (${[...stack, id].map((s) => `@${s}`).join(" → ")})`,
      );
      return [];
    }
    // each: @TABEL (o dată pe rând) și for: @AGENT (un singur rând) nu sunt parametri
    const args = (call.args ?? []).filter(
      (a) => !["each", "for"].includes(canonicalKey(a.key)),
    );
    const each = getAttr({ attrs: call.args }, "each");
    const target = getAttr({ attrs: call.args }, "for");
    const expand = (attrs: Attribute[], strict: boolean): Node[] => {
      const bound = this.bind(def, attrs, where, strict);
      const nodes = this.cloneNodes(
        this.children(def).filter(
          (n) => !(n.kind === "command" && n.emoji === E.param),
        ),
        bound,
        where,
      );
      return this.expandNodes(nodes, this.fileOf(def), [...stack, id]);
    };
    // cheia e un agent: conținutul devine rolul lui
    const asRole = (key: string, nodes: Node[]): Command => {
      const role: Command = {
        kind: "command",
        step: asStep,
        emoji: E.agent,
        attrs: [{ key: "actor", value: { ref: [key] } }],
        body: nodes,
      };
      this.files.set(role, file);
      if (asStep) this.actorsByCmd.set(role, key);
      return role;
    };
    const isAgent = (key: string) => {
      const cmd = this.defs.get(key);
      return cmd?.emoji === E.agent && attrText(cmd, "agent") !== undefined;
    };
    if (each === undefined) {
      if (target === undefined) return expand(args, true);
      const key = isRef(target) ? target.ref.at(-1)! : "";
      if (!isAgent(key)) {
        this.report(
          `${where}: for: ${show(target as Value)} nu e un agent`,
          "error",
          { token: `@${key}` },
        );
        return [];
      }
      return [
        asRole(key, expand([...args, { key: "key", value: target }], true)),
      ];
    }
    const tableId = isRef(each) ? each.ref.at(-1)! : "";
    const source = this.defs.get(tableId);
    // each: @TABEL, sau each: @ENTITATE: toate tabelele din ea care au coloanele cerute
    const tables =
      source?.emoji === E.table
        ? [source]
        : source
          ? this.tablesFor(source, def)
          : [];
    if (!tables.length) {
      this.report(
        source
          ? `${where}: each: @${tableId} nu e un tabel 🗂️ și nu conține tabele cu coloanele lui @${id} (${this.requiredParams(def).join(", ") || "—"})`
          : `${where}: each: @${tableId} nu e un tabel 🗂️`,
      );
      return [];
    }
    return tables.flatMap((table) =>
      this.rowsOf(table).flatMap((row) => {
        const nodes = expand([...(row.cmd.attrs ?? []), ...args], false);
        return isAgent(row.key) ? [asRole(row.key, nodes)] : nodes;
      }),
    );
  }

  /** Parametrii `📥` ai unui fragment fără valoare implicită: un rând trebuie să-i dea. */
  private requiredParams(def: Command): string[] {
    return commandsOf(this.children(def))
      .filter((c) => c.emoji === E.param && getAttr(c, "value") === undefined)
      .map((c) => canonicalKey(attrText(c, "param") ?? ""))
      .filter(Boolean);
  }

  /**
   * Tabelele dintr-o entitate (la orice adâncime, cu fișierele importate) ale căror rânduri
   * au toate coloanele cerute de fragment: `each: @PROTOCOALE` ia toate tacticile de acolo.
   */
  private tablesFor(source: Command, def: Command): Command[] {
    const need = this.requiredParams(def);
    const out: Command[] = [];
    const visit = (cmd: Command) => {
      for (const child of commandsOf(this.children(cmd))) {
        if (child.step) continue;
        if (child.emoji === E.table) {
          const rows = this.rowsOf(child);
          const fits = rows.every((r) => {
            const cols = new Set(
              (r.cmd.attrs ?? []).map((a) => canonicalKey(a.key)),
            );
            return need.every((n) => cols.has(n));
          });
          if (rows.length && fits) out.push(child);
        } else visit(child);
      }
    };
    visit(source);
    return out;
  }

  /** Argumentele unui apel, după parametrii `📥` ai fragmentului (dacă îi declară). */
  private bind(
    def: Command,
    attrs: Attribute[],
    where: string,
    strict: boolean,
  ): Bound {
    const params = commandsOf(this.children(def)).filter(
      (c) => c.emoji === E.param,
    );
    const names = new Map<string, string>();
    for (const p of params) {
      const name = canonicalKey(attrText(p, "param") ?? "");
      names.set(name, name);
      for (const alias of p.data ?? [])
        if (typeof alias === "string") names.set(canonicalKey(alias), name);
    }
    const values = new Map<string, Expr>();
    const title = `@${getId(def)}`;
    for (const a of attrs) {
      const k = canonicalKey(a.key);
      // key: cheia rândului (sau agentul din for:), mereu citibilă cu @ARGS::@KEY
      const name =
        params.length && k !== "key" && k !== "item" ? names.get(k) : k;
      if (name !== undefined) values.set(name, a.value);
      else if (strict)
        this.report(`${where}: ${title} nu are parametrul «${a.key}»`);
    }
    for (const p of params) {
      const name = canonicalKey(attrText(p, "param") ?? "");
      if (values.has(name)) continue;
      const fallback = getAttr(p, "value");
      if (fallback !== undefined) values.set(name, fallback);
      else
        this.report(
          `${where}: ${title} cere parametrul «${attrText(p, "param")}»`,
        );
    }
    return { values, names };
  }

  /** O copie a nodurilor, cu `@ARGS::@NUME` înlocuit de argument. */
  private cloneNodes(nodes: Node[], bound: Bound, where: string): Node[] {
    const missing = new Set<string>();
    const arg = (ref: string[]): Expr | undefined => {
      if (ref[0]?.toUpperCase() !== "ARGS" || ref.length < 2) return undefined;
      const k = canonicalKey(ref[1]!);
      const value = bound.values.get(bound.names.get(k) ?? k);
      if (value === undefined) {
        missing.add(ref[1]!);
        return undefined;
      }
      // @ARGS::@CINE::@STARE, cu CINE = @X → @X::@STARE
      if (ref.length > 2)
        return isRef(value) ? { ref: [...value.ref, ...ref.slice(2)] } : value;
      return value;
    };
    const expr = (e: Expr): Expr => {
      if (isRef(e)) return arg(e.ref) ?? e;
      if (typeof e !== "object" || e === null) return e;
      if ("args" in e) return { ...e, args: e.args.map(expr) };
      if ("arg" in e) return { ...e, arg: expr(e.arg) };
      return { ...e, left: expr(e.left), right: expr(e.right) };
    };
    const value = (v: Value): Value => {
      const e = expr(v);
      if (typeof e === "object" && e !== null && !isRef(e)) {
        this.report(
          `${where}: o expresie nu poate sta într-o listă [ ]; dă-o ca text`,
        );
        return v;
      }
      return e;
    };
    const attrs = (list: Attribute[] | undefined) =>
      list?.map((a) => ({ ...a, value: expr(a.value) }));
    const clone = (node: Node): Node => {
      if (node.kind === "call") {
        const target = arg(node.target.ref);
        if (target !== undefined && !isRef(target))
          this.report(
            `${where}: ➡️ @${node.target.ref.join("::@")} primește ${JSON.stringify(typeof target === "object" ? "o expresie" : target)}, nu un id: se cheamă doar o intrare (@ID)`,
            "error",
          );
        const copy: Call = {
          ...node,
          target: isRef(target) ? target : node.target,
        };
        if (node.args) copy.args = attrs(node.args);
        this.files.set(copy, this.fileOf(node));
        return copy;
      }
      const copy: Command = { ...node };
      if (node.attrs) copy.attrs = attrs(node.attrs);
      if (node.data) copy.data = node.data.map(value);
      if (node.body) copy.body = node.body.map(clone);
      this.files.set(copy, this.fileOf(node));
      const imported = this.imports.get(node);
      if (imported) this.imports.set(copy, imported.map(clone));
      const content = this.contents.get(node);
      if (content) this.contents.set(copy, content);
      return copy;
    };
    const out = nodes.map(clone);
    for (const name of missing)
      this.report(`${where}: lipsește argumentul «${name}» (@ARGS::@${name})`);
    return out;
  }

  /** `speaker`: cheia agentului în al cărui corp (sau rol) ne aflăm. */
  private register(
    nodes: Node[],
    parent: Entity | null,
    speaker: string | null,
  ): void {
    for (const cmd of commandsOf(nodes)) {
      const id = getId(cmd);
      let scope = parent;
      if (id) {
        const existing = this.entities.get(id);
        if (existing) {
          this.report(
            `@${id} e declarat de două ori: ${this.rel(existing.file)}:${existing.cmd.span?.line} și ${this.rel(this.fileOf(cmd))}:${cmd.span?.line}`,
          );
        } else {
          const content = this.contents.get(cmd);
          scope = {
            id,
            cmd,
            file: this.fileOf(cmd),
            parent,
            ...(content && {
              content: this.contentText(content),
              contentFile: content.file,
              contentLine: content.line,
              ...(content.section && { contentSection: content.section }),
            }),
          };
          this.entities.set(id, scope);
          if (speaker) this.speakers.set(id, speaker);
        }
      }
      let inside = speaker;
      if (cmd.emoji === E.agent && attrText(cmd, "player") !== undefined) {
        const id = getId(cmd);
        const where = `${this.rel(this.fileOf(cmd))}:${cmd.span?.line ?? "?"}`;
        // agent și jucător deodată: eroarea o dă Convenția (felurile unui 👤 se exclud)
        if (attrText(cmd, "agent") !== undefined) {
          /* nu e jucător */
        } else if (!id)
          this.report(
            `${where}: jucătorul «${attrText(cmd, "player")}» are nevoie de id: (fișa lui e @ID, iar @PLAYER duce la ea)`,
            "error",
            { token: "player" },
          );
        else
          this.players.set(id, {
            id,
            name: attrText(cmd, "player")!,
            cmd,
            aliases: (cmd.data ?? []).filter(
              (v): v is string => typeof v === "string",
            ),
          });
      }
      if (cmd.emoji === E.agent && attrText(cmd, "agent") !== undefined) {
        const agent = new Agent(cmd, this.fileOf(cmd));
        this.agents.set(agent.key, agent);
        this.agentsByCmd.set(cmd, agent);
        inside = agent.key;
      }
      const actor = cmd.emoji === E.agent ? getAttr(cmd, "actor") : undefined;
      if (actor !== undefined && isRef(actor)) {
        const key = actor.ref.at(-1)!;
        this.actorsByCmd.set(cmd, key);
        this.roles.set(key, [...(this.roles.get(key) ?? []), cmd]);
        this.pendingActors.push([cmd, key]);
        inside = key;
      }
      if (this.habitatRoots.has(cmd) && scope?.cmd === cmd)
        this.habitatEntities.push(scope);
      this.register(this.children(cmd), scope, inside);
    }
  }
}

/** Numele de export încercate pentru o schemă, pentru mesaje. */
function exportList(name: string): string {
  return exportNameList(name).join(", ");
}

/**
 * O fațetă, cum o văd `check` și `text` (api.ts, `FacetView`): atributele (referințele ca
 * `@ID`), datele, locul și fațetele cu schemă din corpul ei. La rulare, `run` primește în
 * plus starea (vezi runtime.ts).
 */
export function facetView(cmd: Command, lang?: Language): FacetView {
  const plainValue = (v: Value): StateValue | undefined =>
    isRef(v)
      ? `@${v.ref.join("::@")}`
      : Array.isArray(v)
        ? v.map((x) => plainValue(x as Value) ?? "")
        : typeof v === "object" && v !== null
          ? undefined
          : (v as StateValue);
  const args: Record<string, StateValue | undefined> = {};
  for (const a of cmd.attrs ?? []) {
    const v = plainValue(a.value as Value);
    if (v !== undefined) args[canonicalKey(a.key)] = v;
  }
  const facets: Record<string, FacetView> = {};
  for (const child of commandsOf(cmd.body ?? [])) {
    const schema = lang?.facet(child.emoji);
    const key = schema && camelName(schema.name);
    if (key && !(key in facets)) facets[key] = facetView(child, lang);
  }
  return {
    emoji: cmd.emoji,
    name: facetName(cmd, lang) ?? "",
    args,
    data: (cmd.data ?? []).map((v) => plainValue(v as Value) ?? ""),
    ...(cmd.span?.line !== undefined && { line: cmd.span.line }),
    facets: facets as FacetView["facets"],
  };
}

/** Încarcă workspace-ul din dosarul `root` (care conține `index.kn`). */
export function loadWorkspace(
  root: string,
  options: LoadOptions = {},
): Promise<Workspace> {
  return Workspace.load(root, options);
}

export function isWorkspace(dir: string): boolean {
  return existsSync(join(dir, INDEX_FILE));
}

async function knFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.endsWith(".kn"))
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

function findByName<T>(
  map: Map<string, T>,
  query: string,
  name: (item: T) => string,
): T | undefined {
  const q = query.replace(/^@/, "");
  const exact = map.get(q);
  if (exact) return exact;
  const n = normalize(q);
  if (!n) return undefined;
  const items = [...map.values()];
  return (
    items.find((i) => normalize(name(i)) === n) ??
    items.find((i) => normalize(name(i)).startsWith(n))
  );
}

// ── Habitat ──────────────────────────────────────────────────────────────

/**
 * Un habitat = o temă: un 📄 cu propriul fișier index. Intrările lui (🧠, 📑, ...)
 * leagă fișiere markdown, iar din cheile 🔑 se construiește glosarul.
 */
export class Habitat {
  readonly entity: Entity;
  readonly entries: Entity[];
  readonly glossary: Glossary;

  constructor(ws: Workspace, entity: Entity) {
    this.entity = entity;
    this.entries = [...ws.entities.values()].filter((e) => {
      for (let p = e.parent; p; p = p.parent) if (p === entity) return true;
      return false;
    });
    this.glossary = new Glossary(
      this.entries
        .filter((e) => !isTemplate(e.cmd))
        .map((e) => ({
          id: e.id,
          labels: [titleOf(e.cmd), ...keysOf(e.cmd)],
        })),
    );
  }

  get id(): string {
    return this.entity.id;
  }

  get name(): string {
    return titleOf(this.entity.cmd);
  }

  /** Fișierul index al habitatului. */
  get file(): string {
    return this.entity.file;
  }
}

// ── Glosar ───────────────────────────────────────────────────────────────

/** Normalizează un termen: fără diacritice, litere mici, doar litere și cifre. */
/** Saluturile dinaintea unui nume: „Hei Wade, …” e o adresare către Wade. */
const GREETINGS = new Set([
  "hei",
  "hey",
  "salut",
  "buna",
  "hello",
  "hi",
  "yo",
  "mai",
  "auzi",
]);

export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export interface GlossaryEntry {
  /** Termenul normalizat. */
  term: string;
  /** Forma originală, pentru afișare. */
  label: string;
  /** Intrarea la care duce termenul. */
  id: string;
}

/**
 * Glosarul: fiecare termen (titlul intrării și cheile ei 🔑) duce la un `id`,
 * ca intrarea să fie recunoscută în textul utilizatorului.
 */
export class Glossary {
  readonly entries: GlossaryEntry[] = [];

  constructor(items: Iterable<{ id: string; labels: string[] }>) {
    for (const { id, labels } of items) {
      for (const label of new Set(labels)) {
        const term = normalize(label);
        if (term) this.entries.push({ term, label, id });
      }
    }
    // termenii lungi primii, ca „insula vie” să fie găsit înaintea lui „insula”
    this.entries.sort((a, b) => b.term.length - a.term.length);
  }

  /**
   * Id-urile intrărilor menționate în text (fără duplicate, în ordinea găsirii).
   * Un termen de cel puțin 5 litere se potrivește și cu o terminație scurtă:
   * „evantai” găsește „evantaiele”, „insula” găsește „insulei”.
   */
  match(text: string): string[] {
    const haystack = ` ${normalize(text)} `;
    const found = new Set<string>();
    for (const entry of this.entries) {
      if (
        haystack.includes(` ${entry.term} `) ||
        this.inflected(haystack, entry.term)
      )
        found.add(entry.id);
    }
    return [...found];
  }

  private inflected(haystack: string, term: string): boolean {
    if (term.length < 5) return false;
    for (
      let i = haystack.indexOf(` ${term}`);
      i >= 0;
      i = haystack.indexOf(` ${term}`, i + 1)
    ) {
      const rest = haystack.slice(i + term.length + 1);
      const suffix = rest.slice(0, rest.indexOf(" "));
      if (suffix.length <= 4 && /^\p{L}*$/u.test(suffix)) return true;
    }
    return false;
  }

  mentions(text: string, id: string): boolean {
    return this.match(text).includes(id);
  }
}

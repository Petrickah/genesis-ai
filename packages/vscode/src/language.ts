// Ce știe editorul despre KN-DSL, fără VS Code: diagnostice, completare, hover,
// definiție, referințe și simboluri. Totul vine din același workspace pe care îl
// încarcă `genesis` (aceleași probleme, aceleași id-uri), iar vocabularul din registru.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  canonicalKey,
  displayEmoji,
  isRef,
  KEYS,
  type Command,
  type Node,
} from "@genesis/kn-dsl";
import {
  attrText,
  commandsOf,
  E,
  explain,
  FIELD_TYPES,
  isWorkspace,
  memberKey,
  isTemplate,
  memberOf,
  membersOf,
  STRUCT,
  titleOf,
  type Member,
  type Problem,
  type Workspace,
} from "@genesis/core";

/** O poziție în document: rând și caracter (UTF-16), de la 0, ca în LSP. */
export interface Pos {
  line: number;
  character: number;
}
export interface Range {
  start: Pos;
  end: Pos;
}

/** Textul unui fișier (din editor, dacă e deschis; altfel de pe disc). */
export type ReadText = (file: string) => string | undefined;

export const readFromDisk: ReadText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
};

/**
 * Workspace-ul unui fișier: cel mai de sus dosar cu index.kn, de la fișier în sus (fără să
 * treacă de dosarul home). Un habitat își are propriul index.kn, dar e o parte din
 * workspace-ul mare: încărcat singur, n-ar vedea agenții și id-urile din restul lui.
 */
export function findRoot(file: string, home = homedir()): string | undefined {
  let found: string | undefined;
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    if (dir === home || dirname(dir) === dir) return found;
    if (isWorkspace(dir)) found = dir;
  }
}

// ── Poziții ─────────────────────────────────────────────────────────────

function lines(text: string): string[] {
  return text.split("\n");
}

/** Offset UTF-16 → poziție. */
export function positionAt(text: string, offset: number): Pos {
  const before = text.slice(0, offset);
  const line = before.split("\n").length - 1;
  return { line, character: offset - (before.lastIndexOf("\n") + 1) };
}

/** Coloana în code point-uri (1-based, ca în `Span`) → caracter UTF-16 (0-based). */
function characterAt(lineText: string, col: number): number {
  return Array.from(lineText)
    .slice(0, Math.max(0, col - 1))
    .join("").length;
}

/** Locul unei probleme, cât de exact se poate: offset, token pe linie, apoi toată linia. */
export function problemRange(p: Problem, text: string | undefined): Range {
  const line = Math.max(0, (p.line ?? 1) - 1);
  const lineText = text ? (lines(text)[line] ?? "") : "";
  if (text && p.start !== undefined) {
    const start = positionAt(text, p.start);
    if (start.line === line) {
      const end =
        p.token && lineText.startsWith(p.token, start.character)
          ? { line, character: start.character + p.token.length }
          : p.end !== undefined && positionAt(text, p.end).line === line
            ? positionAt(text, p.end)
            : { line, character: start.character + 1 };
      return { start, end };
    }
  }
  if (p.token) {
    const at = lineText.indexOf(p.token);
    if (at >= 0)
      return {
        start: { line, character: at },
        end: { line, character: at + p.token.length },
      };
  }
  if (p.col)
    return {
      start: { line, character: characterAt(lineText, p.col) },
      end: { line, character: lineText.length },
    };
  const indent = lineText.length - lineText.trimStart().length;
  return {
    start: { line, character: indent },
    end: { line, character: Math.max(indent + 1, lineText.length) },
  };
}

// ── Diagnostice ─────────────────────────────────────────────────────────

export interface Diagnostic {
  /** Calea absolută a fișierului. */
  file: string;
  range: Range;
  severity: Problem["severity"];
  message: string;
  fix?: { from: string; to: string };
}

/** Problemele workspace-ului, pe fișiere (cele fără fișier merg la index.kn). */
export function diagnostics(ws: Workspace, read: ReadText): Diagnostic[] {
  return ws.issues.map((p) => {
    const file = join(ws.root, p.file ?? "index.kn");
    return {
      file,
      range: p.file
        ? problemRange(p, read(file))
        : { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      severity: p.severity,
      message: p.message.split("\n")[0]!,
      ...(p.fix && { fix: p.fix }),
    };
  });
}

// ── Referințe sub cursor ────────────────────────────────────────────────

const REF = /@[\p{L}\p{N}_-]+(?:::@[\p{L}\p{N}_-]+)*/gu;
const RESERVED = [
  "INPUT",
  "SELF",
  "USER",
  "HABITAT",
  "JOURNAL",
  "EVENT",
  "ARGS",
  "SCENE",
  "GLOBAL",
  "TURN",
  "ROLL",
];

/** Referința `@A::@B` de sub cursor: segmentele până la cel atins inclusiv și locul lui. */
export function refAt(
  lineText: string,
  character: number,
):
  | { segments: string[]; full: string[]; range: Range; line?: number }
  | undefined {
  for (const m of lineText.matchAll(REF)) {
    const start = m.index;
    const end = start + m[0].length;
    if (character < start || character > end) continue;
    const parts = m[0].split("::");
    let offset = start;
    for (const [i, part] of parts.entries()) {
      const partEnd = offset + part.length;
      if (character <= partEnd) {
        const full = parts.map((p) => p.slice(1));
        return {
          segments: full.slice(0, i + 1),
          full,
          range: {
            start: { line: 0, character: offset },
            end: { line: 0, character: partEnd },
          },
        };
      }
      offset = partEnd + 2;
    }
  }
  return undefined;
}

/** Comanda declarată într-un fișier care cuprinde rândul (cea mai apropiată de deasupra). */
function enclosing(
  ws: Workspace,
  file: string,
  line: number,
  keep: (cmd: Command) => boolean,
): Command | undefined {
  let best: Command | undefined;
  const visit = (nodes: readonly Node[]) => {
    for (const cmd of commandsOf(nodes)) {
      const at = cmd.span?.line;
      if (at !== undefined && at <= line + 1 && ws.fileOf(cmd) === file) {
        if (keep(cmd) && (!best || at >= (best.span?.line ?? 0))) best = cmd;
      }
      visit(ws.children(cmd));
    }
  };
  visit(ws.body);
  return best;
}

/** Câmpurile cunoscute ale evenimentelor: cele de bază și atributele oricărui `📡`. */
function eventFields(ws: Workspace): string[] {
  const out = new Set(["NAME", "FROM", "TEXT", "TO", "SUBIECT", "TIP"]);
  const visit = (nodes: readonly Node[], seen: Set<Command>) => {
    for (const cmd of commandsOf(nodes)) {
      if (seen.has(cmd)) continue;
      seen.add(cmd);
      if (cmd.emoji === E.signal)
        for (const a of cmd.attrs ?? []) {
          const k = canonicalKey(a.key);
          if (k !== "event" && k !== "listener" && k !== "max")
            out.add(a.key.toUpperCase());
        }
      visit(ws.children(cmd), seen);
    }
  };
  visit(ws.body, new Set());
  return [...out];
}

/** Parametrii fragmentului în care e cursorul: `📥(param: "x") [ "alias" ]`. */
function argsAt(ws: Workspace, file: string, line: number): string[] {
  const fragment = enclosing(
    ws,
    file,
    line,
    (c) =>
      c.emoji === E.fragment &&
      commandsOf(c.body ?? []).some((p) => p.emoji === E.param),
  );
  if (!fragment) return [];
  return commandsOf(fragment.body ?? [])
    .filter((p) => p.emoji === E.param)
    .flatMap((p) => [attrText(p, "param") ?? ""].filter(Boolean))
    .map((n) => n.toUpperCase())
    .concat("KEY");
}

/** Valorile-text ale unei chei pe un emoji, în tot workspace-ul, cu numărul lor. */
function usedValues(
  ws: Workspace,
  emoji: string,
  key: string,
): Map<string, number> {
  const out = new Map<string, number>();
  const bare = emoji.replace(/\uFE0F/g, "");
  const visit = (nodes: readonly Node[], seen: Set<Command>) => {
    for (const cmd of commandsOf(nodes)) {
      if (seen.has(cmd)) continue;
      seen.add(cmd);
      if (cmd.emoji === bare) {
        const v = cmd.attrs?.find((a) => canonicalKey(a.key) === key)?.value;
        if (typeof v === "string") out.set(v, (out.get(v) ?? 0) + 1);
      }
      visit(ws.children(cmd), seen);
    }
  };
  visit(ws.body, new Set());
  return out;
}

/** Comanda la care duce un lanț, ca să i se listeze membrii (fără rulare). */
function commandOf(
  ws: Workspace,
  segments: string[],
  file: string,
  line: number,
): Command | undefined {
  const [head = "", ...rest] = segments;
  let cmd: Command | undefined =
    head === "SELF"
      ? enclosing(ws, file, line, (c) => c.emoji === E.agent)
      : (ws.entities.get(head)?.cmd ?? ws.agents.get(head)?.cmd);
  for (const name of rest) {
    if (!cmd) return undefined;
    const m = memberOf(ws, cmd, name);
    if (!m) return undefined;
    if (m.cmd && m.kind !== "field") cmd = m.cmd;
    else if (isRef(m.value) && m.value.ref.length === 1)
      cmd =
        ws.entities.get(m.value.ref[0]!)?.cmd ??
        ws.agents.get(m.value.ref[0]!)?.cmd;
    else return undefined;
  }
  return cmd;
}

// ── Completare ──────────────────────────────────────────────────────────

/**
 * Ce fel de lucru propune completarea (editorul îi pune o iconiță după asta): o comandă
 * întreagă, un simbol, un id (după ce e: agent, concept, fragment, tabel, tip, program),
 * un membru (câmp, atribut, fațetă, rând, coloană), o cheie, un parametru, o valoare.
 */
export type CompletionKind =
  | "command"
  | "symbol"
  | "reserved"
  | "agent"
  | "concept"
  | "paper"
  | "fragment"
  | "table"
  | "struct"
  | "entity"
  | "field"
  | "attr"
  | "facet"
  | "row"
  | "column"
  | "key"
  | "param"
  | "event"
  | "op"
  | "function"
  | "value";

const MEMBER_KIND: Record<Member["kind"], CompletionKind> = {
  attr: "attr",
  field: "field",
  child: "entity",
  facet: "facet",
  row: "row",
  column: "column",
  text: "field",
};

/** Tipul de completare al unei comenzi cu id, după emoji-ul ei. */
function entityKind(cmd: Command): CompletionKind {
  switch (cmd.emoji) {
    case E.agent:
      return "agent";
    case E.concept:
      return "concept";
    case E.paper:
      return "paper";
    case E.fragment:
      return "fragment";
    case E.table:
      return "table";
    case STRUCT:
      return "struct";
    default:
      return "entity";
  }
}

export interface Completion {
  label: string;
  kind: CompletionKind;
  /** Textul de pus (pentru `snippet`: în sintaxa de snippet a VS Code). */
  insert: string;
  /** Caracterul (pe rândul cursorului) de la care se înlocuiește. */
  from: number;
  detail?: string;
  doc?: string;
  /** Ordinea (mai mic = mai sus). */
  sort?: string;
  /** `insert` e un snippet (cu `$1`), nu text simplu. */
  snippet?: boolean;
}

/** Cursorul e într-un șir sau într-un comentariu? (pe rândul curent) */
function inStringOrComment(before: string): {
  string: boolean;
  comment: boolean;
} {
  let string = false;
  for (let i = 0; i < before.length; i++) {
    const c = before[i];
    if (c === '"' && before[i - 1] !== "\\") string = !string;
    else if (c === "#" && !string) return { string: false, comment: true };
  }
  return { string, comment: false };
}

/** Paranteza `(` încă deschisă pe rând și ce e înaintea ei: un emoji sau `@APEL`. */
/**
 * Paranteza comenzii în care e cursorul: a unui emoji (`🧬(`) sau a unui apel (`@FRG(`).
 * Parantezele unei funcții (`max(`) sau ale unei expresii nu contează aici; cea mai
 * dinăuntru funcție deschisă vine în `fn`, cu argumentul la care e cursorul.
 */
function openParen(before: string):
  | {
      emoji?: string;
      call?: string;
      inside: string;
      fn?: { name: string; arg: number };
    }
  | undefined {
  const open: number[] = [];
  const commas = new Map<number, number>();
  let string = false;
  for (let i = 0; i < before.length; i++) {
    const c = before[i];
    if (c === '"' && before[i - 1] !== "\\") string = !string;
    if (string) continue;
    if (c === "(") open.push(i);
    else if (c === ")") open.pop();
    else if (c === "," && open.length)
      commas.set(open.at(-1)!, (commas.get(open.at(-1)!) ?? 0) + 1);
  }
  let fn: { name: string; arg: number } | undefined;
  for (let k = open.length - 1; k >= 0; k--) {
    const at = open[k]!;
    const head = before.slice(0, at);
    const inside = before.slice(at + 1);
    const call = /@([\p{L}\p{N}_-]+)\s*$/u.exec(head)?.[1];
    if (call) return { call, inside, ...(fn && { fn }) };
    const emoji = /(\p{Extended_Pictographic})\uFE0F?\s*$/u.exec(head)?.[1];
    if (emoji) return { emoji, inside, ...(fn && { fn }) };
    const name = /(?:^|[^@\p{L}\p{N}_:-])([\p{L}_][\p{L}\p{N}_]*)$/u.exec(
      head,
    )?.[1];
    if (name && !fn) fn = { name, arg: commas.get(at) ?? 0 };
  }
  return undefined;
}

/**
 * Cursorul e într-o valoare (după `cheie:`, nu după o virgulă care începe altă cheie)?
 * Parantezele funcțiilor și ale expresiilor sunt sărite.
 */
function inValue(inside: string): boolean {
  let depth = 0;
  let string = false;
  let value = false;
  for (let i = 0; i < inside.length; i++) {
    const c = inside[i];
    if (c === '"' && inside[i - 1] !== "\\") string = !string;
    if (string) continue;
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && c === ",") value = false;
    else if (
      depth === 0 &&
      c === ":" &&
      inside[i + 1] !== ":" &&
      inside[i - 1] !== ":"
    )
      value = true;
  }
  return value;
}

/** Funcțiile limbajului și ale workspace-ului, pentru completare. */
function functionItems(ws: Workspace, from: number): Completion[] {
  return ws.language.allFunctions().map((f) => {
    let n = 0;
    const args = f.params.map((p) => `\${${++n}:${p.name}}`).join(", ");
    return {
      label: f.name,
      kind: "function" as const,
      insert: `${f.name}(${args})`,
      snippet: true,
      from,
      detail: `${f.name}(${f.params.map((p) => p.name).join(", ")}${f.variadic ? ", ..." : ""}${f.label ? ", etichetă?" : ""})${f.kind === "dice" ? ` 🎲 ${f.dice?.roll}` : ""}`,
      doc: f.doc,
    };
  });
}

function idItems(
  ws: Workspace,
  from: number,
  structs = false,
  models = false,
): Completion[] {
  const items: Completion[] = [];
  for (const e of ws.entities.values()) {
    if (structs && e.cmd.emoji !== STRUCT) continue;
    const model = isTemplate(e.cmd);
    items.push({
      label: e.id,
      kind: entityKind(e.cmd),
      insert: e.id,
      from,
      detail: `${displayEmoji(e.cmd.emoji)} ${titleOf(e.cmd)}${model ? " (model)" : ""}`,
      doc: `${ws.rel(e.file)}:${e.cmd.span?.line ?? "?"}`,
      // după `Inheritance [ @`, modelele întâi
      ...(models && { sort: model ? "0" : "1" }),
    });
  }
  if (structs) return items;
  for (const a of ws.agents.values())
    if (!ws.entities.has(a.key))
      items.push({
        label: a.key,
        kind: "agent",
        insert: a.key,
        from,
        detail: `👤 ${a.name}`,
      });
  for (const r of RESERVED)
    items.push({
      label: r,
      kind: "reserved",
      insert: r,
      from,
      detail: "simbol rezervat",
      sort: "z",
    });
  return items;
}

function memberDetail(m: Member): string {
  const kind = {
    attr: "atribut",
    field: "câmp",
    child: "copil",
    facet: "fațetă",
    row: "rând",
    column: "coloană",
    text: "text",
  }[m.kind];
  const type = m.type ? ` ${m.type}` : "";
  const value =
    m.value === undefined
      ? m.required
        ? " (cerut)"
        : ""
      : ` = ${Array.isArray(m.value) ? `[${m.value.length}]` : isRef(m.value) ? `@${m.value.ref.join("::@")}` : JSON.stringify(m.value)}`;
  const origin = m.inherited ? ` ← @${m.inherited}` : "";
  return `${kind}${type}${value}${origin}`;
}

/**
 * Ce se poate scrie la cursor: un cuvânt la început de rând → o comandă cu emoji-ul ei;
 * `@` → id-urile; `@X::@` → membrii lui X; în `( )` → atributele comenzii (sau parametrii
 * fragmentului chemat); după `cheie: "` → valorile cunoscute.
 */
export function complete(
  ws: Workspace,
  text: string,
  pos: Pos,
  file: string,
): Completion[] {
  const lineText = lines(text)[pos.line] ?? "";
  const before = lineText.slice(0, pos.character);
  const where = inStringOrComment(before);
  if (where.comment) return [];

  // un simbol greu de tastat: \\approx → ≈, \\chat → 💬, \\step → ➡️
  const symbol = /\\([\p{L}_]*)$/u.exec(before);
  if (symbol && !where.string) {
    const partial = symbol[1]!.toLowerCase();
    const from = pos.character - symbol[0].length;
    return ws.language.symbols
      .filter((s) => !partial || s.words.some((w) => w.startsWith(partial)))
      .map((s) => ({
        label: `\\${s.words.find((w) => w.startsWith(partial)) ?? s.words[0]!}`,
        kind: "symbol",
        insert: s.symbol,
        from,
        detail: s.symbol,
        doc: s.doc,
      }));
  }

  // un lanț: @X::@Y::@parțial
  const chain = /@((?:[\p{L}\p{N}_-]+::@)+)([\p{L}\p{N}_-]*)$/u.exec(before);
  if (chain && !where.string) {
    const segments = chain[1]!.split("::@").filter(Boolean);
    const from = pos.character - chain[2]!.length;
    const head = segments[0]!;
    if (head === "ARGS" && segments.length === 1)
      return argsAt(ws, file, pos.line).map((n) => ({
        label: n,
        kind: "param",
        insert: n,
        from,
        detail: "parametrul fragmentului",
      }));
    if (head === "ROLL" && segments.length === 1)
      return [
        ["TOTAL", "totalul aruncării"],
        ["FACES", "fețele zarurilor (listă)"],
        ["NOTATION", "notația aruncată"],
        ["LABEL", "eticheta aruncării"],
        ["TEXT", "aruncarea, pe scurt"],
        ...[...ws.language.functions.values()].flatMap((f) =>
          (f.dice?.rules ?? [])
            .filter((r) => r.label)
            .map((r) => [
              memberKey(r.label!),
              `true dacă s-a aplicat „${r.label}” (${f.name})`,
            ]),
        ),
      ].map(([n, d]) => ({
        label: n!,
        kind: "field" as const,
        insert: n!,
        from,
        detail: d,
      }));
    if (head === "EVENT" && segments.length === 1)
      return eventFields(ws).map((n) => ({
        label: n,
        kind: "event",
        insert: n,
        from,
        detail: "câmp al evenimentului",
      }));
    const cmd = commandOf(ws, segments, file, pos.line);
    if (!cmd) return [];
    return membersOf(ws, cmd).map((m, i) => ({
      label: m.name,
      kind: MEMBER_KIND[m.kind],
      insert: m.name,
      from,
      detail: memberDetail(m),
      sort: String(i).padStart(4, "0"),
    }));
  }

  // un id: @parțial
  const id = /@([\p{L}\p{N}_-]*)$/u.exec(before);
  if (id && !where.string) {
    const from = pos.character - id[1]!.length;
    return idItems(
      ws,
      from,
      /\btype\s*:\s*@[\p{L}\p{N}_-]*$/u.test(before),
      /Inheritance"\s*\)\s*\[[^\]]*@[\p{L}\p{N}_-]*$/u.test(before),
    );
  }

  const paren = openParen(before);
  if (paren) {
    // o valoare: cheie: "parțial
    const value = /([\p{L}_]+)\s*:\s*"([^"]*)$/u.exec(paren.inside);
    if (value && where.string) {
      const key = canonicalKey(value[1]!);
      const from = pos.character - value[2]!.length;
      if (key === "op")
        return ws.language.allOps().map((o) => ({
          label: o.name,
          kind: "op",
          insert: o.name,
          from,
          detail: "🧬 operație",
          doc: o.doc,
        }));
      const op = /\bop\s*:\s*"([^"]+)"/u.exec(paren.inside)?.[1];
      const spec = paren.emoji
        ? ws.language.attrsFor(paren.emoji, op).find((a) => a.name === key)
        : undefined;
      // valorile deja folosite în workspace pentru aceeași cheie, pe același emoji
      // (de ex. tipurile tale de 🔗: „Guvernează”, „Derivat din”), după cât de des apar
      const used = paren.emoji ? usedValues(ws, paren.emoji, key) : new Map();
      const values = [
        ...new Set([
          ...(key === "type" && paren.emoji === E.state
            ? FIELD_TYPES
            : (spec?.values ?? [])),
          ...[...used.keys()].sort((a, b) => used.get(b)! - used.get(a)!),
        ]),
      ];
      return values.map((v, i) => ({
        label: v,
        kind: "value",
        insert: v,
        from,
        detail:
          spec?.docs?.[v] ??
          (used.has(v)
            ? `folosit de ${used.get(v)} ori`
            : spec?.schema
              ? "din schemă"
              : "din limbaj"),
        ...(spec?.docs?.[v] &&
          used.has(v) && { doc: `folosit de ${used.get(v)} ori` }),
        sort: String(i).padStart(4, "0"),
      }));
    }
    // o funcție, într-o valoare: value: @TURN + ro → roll(...)
    const fnWord = /(?:^|[^@\p{L}\p{N}_:"-])([\p{L}_][\p{L}\p{N}_]*)$/u.exec(
      paren.inside,
    );
    if (!where.string && inValue(paren.inside)) {
      if (!fnWord) return [];
      return functionItems(ws, pos.character - fnWord[1]!.length);
    }
    // o cheie: ( sau , urmat de un cuvânt parțial
    const key = /(?:^|[(,])\s*([\p{L}_]*)$/u.exec(paren.inside);
    if (key && !where.string) {
      const from = pos.character - key[1]!.length;
      const used = new Set(
        [...paren.inside.matchAll(/([\p{L}_]+)\s*:/gu)].map((m) =>
          canonicalKey(m[1]!),
        ),
      );
      if (paren.call) {
        const fragment = ws.entities.get(paren.call)?.cmd;
        const params = fragment
          ? commandsOf(fragment.body ?? [])
              .filter((p) => p.emoji === E.param)
              .map((p) => attrText(p, "param") ?? "")
              .filter(Boolean)
          : [];
        return [...params, "each", "for"]
          .filter((p) => !used.has(canonicalKey(p)))
          .map((p) => ({
            label: p,
            kind: params.includes(p) ? "param" : "key",
            insert: `${p}: `,
            from,
            detail: params.includes(p) ? "parametru" : KEYS[p]?.doc,
          }));
      }
      if (!paren.emoji) return [];
      const op = /\bop\s*:\s*"([^"]+)"/u.exec(paren.inside)?.[1];
      return ws.language
        .attrsFor(paren.emoji, op)
        .filter((a) => !used.has(a.name))
        .map((a, i) => ({
          label: a.name,
          kind: "key",
          insert: `${a.name}: `,
          from,
          detail: `${a.type}${a.required ? ", cerut" : ""}`,
          doc: a.doc ?? KEYS[a.name]?.doc,
          sort: `${a.required ? "0" : "1"}${String(i).padStart(3, "0")}`,
        }));
    }
    return [];
  }

  // un cuvânt la început de rând: o comandă
  const word = /^\s*(?:➡️?\s*)?([\p{L}_]*)$/u.exec(before);
  if (word && !where.string) {
    const partial = word[1]!.toLowerCase();
    const from = pos.character - word[1]!.length;
    return ws.language.snippets
      .filter((s) => !partial || s.words.some((w) => w.startsWith(partial)))
      .map((s) => ({
        label: s.words.find((w) => w.startsWith(partial)) ?? s.words[0]!,
        kind: "command",
        insert: s.body,
        from,
        detail: s.label,
        doc: s.doc,
      }));
  }
  return [];
}

// ── Hover, definiție, referințe ─────────────────────────────────────────

/** Câte rânduri din /explică arată hover-ul (doar o plasă pentru intrări uriașe). */
const MAX_HOVER = 400;

/** Ce apare când ții mouse-ul pe un `@ID`, pe un membru, pe un emoji sau pe o cheie. */
export function hover(
  ws: Workspace,
  text: string,
  pos: Pos,
  file: string,
): string | undefined {
  const lineText = lines(text)[pos.line] ?? "";
  const ref = refAt(lineText, pos.character);
  if (ref) {
    const [head = ""] = ref.segments;
    if (ref.segments.length === 1) {
      const entity = ws.entities.get(head);
      const agent = ws.agents.get(head);
      if (!entity && !agent)
        return RESERVED.includes(head)
          ? `\`@${head}\`: simbol rezervat`
          : undefined;
      const summary = explain(ws, `@${head}`) ?? [];
      return [
        "```",
        // tot rezumatul: hover-ul are bară de derulare, iar „La /run” e la final
        ...summary.slice(0, MAX_HOVER),
        ...(summary.length > MAX_HOVER ? ["…"] : []),
        "```",
      ].join("\n");
    }
    const parent = commandOf(ws, ref.segments.slice(0, -1), file, pos.line);
    const m = parent && memberOf(ws, parent, ref.segments.at(-1)!);
    if (!m) return undefined;
    return `**${m.name}** (${memberDetail(m)}) în ${titleOf(parent)}`;
  }
  // un emoji de comandă
  const emoji = [
    ...lineText.matchAll(/\p{Extended_Pictographic}\uFE0F?/gu),
  ].find(
    (m) => pos.character >= m.index && pos.character <= m.index + m[0].length,
  );
  if (emoji) {
    const spec = ws.language.emojiSpec(emoji[0]);
    const facet = ws.language.facet(emoji[0]);
    if (spec)
      return [
        `${facet?.display ?? displayEmoji(spec.emoji)} **${spec.name}**${spec.runnable ? "" : " (fațetă)"}${facet ? " — schemă din workspace" : ""}: ${spec.doc}`,
        "",
        ...(facet
          ? [
              ...spec.attrs.map(
                (a) =>
                  `- \`${a.name}\`${a.required ? "*" : ""} (${a.type})${a.doc ? `: ${a.doc}` : ""}${a.values?.length ? ` — ${a.values.join(", ")}` : ""}`,
              ),
              ...(facet.data
                ? [
                    `- \`[ ]\` ${facet.data.label ?? "date"} (${facet.data.type})${facet.data.doc ? `: ${facet.data.doc}` : ""}`,
                  ]
                : []),
            ]
          : [
              spec.attrs
                .map((a) => `\`${a.name}\`${a.required ? "*" : ""}`)
                .join(", "),
            ]),
      ].join("\n");
  }
  // o valoare dintr-o schemă: `status: "READY"` → ce înseamnă READY
  const value = [
    ...lineText.matchAll(/([\p{L}_][\p{L}\p{N}_-]*)\s*:\s*"([^"]*)"/gu),
  ].find((m) => {
    const start = m.index + m[0].length - m[2]!.length - 1;
    return pos.character >= start && pos.character < m.index + m[0].length;
  });
  if (value) {
    const owner = [
      ...lineText
        .slice(0, value.index)
        .matchAll(/\p{Extended_Pictographic}\uFE0F?/gu),
    ].at(-1)?.[0];
    const spec = owner
      ? ws.language
          .attrsFor(owner, /\bop\s*:\s*"([^"]+)"/u.exec(lineText)?.[1])
          .find((a) => a.name === canonicalKey(value[1]!))
      : undefined;
    const doc = spec?.docs?.[value[2]!];
    if (doc) return `\`${value[2]}\`: ${doc}`;
  }
  // o cheie: cuvânt urmat de `:`
  const key = [
    ...lineText.matchAll(/([\p{L}_][\p{L}\p{N}_-]*)\s*:(?!:)/gu),
  ].find(
    (m) => pos.character >= m.index && pos.character <= m.index + m[1]!.length,
  );
  if (key) {
    const k = canonicalKey(key[1]!);
    const op = /\bop\s*:\s*"([^"]+)"/u.exec(lineText)?.[1];
    // emoji-ul comenzii: ultimul dinaintea cheii, pe același rând
    const owner = [
      ...lineText
        .slice(0, key.index)
        .matchAll(/\p{Extended_Pictographic}\uFE0F?/gu),
    ].at(-1)?.[0];
    const spec = owner
      ? ws.language.attrsFor(owner, op).find((a) => a.name === k)
      : op
        ? ws.language.opSpec(op)?.attrs.find((a) => a.name === k)
        : undefined;
    const doc =
      (spec?.schema ? spec.doc : undefined) ?? spec?.doc ?? KEYS[k]?.doc;
    if (doc)
      return `\`${k}\`${k !== key[1] ? ` (scris ${key[1]})` : ""}: ${doc}`;
  }
  return undefined;
}

/** Unde e declarat: fișierul și rândul (1-based) și coloana (code point-uri). */
export interface Location {
  file: string;
  line: number;
  col: number;
}

function locationOf(ws: Workspace, cmd: Command): Location {
  return {
    file: ws.fileOf(cmd),
    line: cmd.span?.line ?? 1,
    col: cmd.span?.col ?? 1,
  };
}

/** Ctrl+click pe `@ID` (sau pe un membru cu o comandă în spate): declarația. */
export function definition(
  ws: Workspace,
  text: string,
  pos: Pos,
  file: string,
): Location | undefined {
  const ref = refAt(lines(text)[pos.line] ?? "", pos.character);
  if (!ref) return undefined;
  if (ref.segments.length === 1) {
    const cmd =
      ws.entities.get(ref.segments[0]!)?.cmd ??
      ws.agents.get(ref.segments[0]!)?.cmd;
    return cmd && locationOf(ws, cmd);
  }
  const parent = commandOf(ws, ref.segments.slice(0, -1), file, pos.line);
  const m = parent && memberOf(ws, parent, ref.segments.at(-1)!);
  return m?.cmd ? locationOf(ws, m.cmd) : parent && locationOf(ws, parent);
}

/** Toate locurile unde apare `@ID` (ca referință întreagă sau capăt de lanț). */
export function references(
  ws: Workspace,
  text: string,
  pos: Pos,
  read: ReadText,
): { file: string; range: Range }[] {
  const ref = refAt(lines(text)[pos.line] ?? "", pos.character);
  if (!ref || ref.segments.length !== 1) return [];
  const id = ref.segments[0]!;
  const out: { file: string; range: Range }[] = [];
  const files = [...ws.linked].filter((f) => f.endsWith(".kn"));
  const pattern = new RegExp(
    `@${id.replace(/[-]/g, "\\-")}(?![\\p{L}\\p{N}_-])`,
    "gu",
  );
  for (const f of files) {
    const t = read(f);
    if (!t) continue;
    lines(t).forEach((l, line) => {
      if (l.trimStart().startsWith("#")) return;
      for (const m of l.matchAll(pattern))
        out.push({
          file: f,
          range: {
            start: { line, character: m.index },
            end: { line, character: m.index + m[0].length },
          },
        });
    });
  }
  return out;
}

/** Simbolurile unui fișier (pentru Outline): comenzile cu id, în ordine. */
export function symbols(
  ws: Workspace,
  file: string,
): { name: string; detail: string; line: number; kind: string }[] {
  return [...ws.entities.values()]
    .filter((e) => e.file === file)
    .map((e) => ({
      name: titleOf(e.cmd),
      detail: `@${e.id}`,
      line: (e.cmd.span?.line ?? 1) - 1,
      kind: ws.language.emojiSpec(e.cmd.emoji)?.name ?? "facet",
    }));
}

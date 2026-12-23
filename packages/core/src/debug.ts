// Depanarea: ce vede debugger-ul din VS Code (packages/vscode/src/debug.ts) când oprește
// execuția. Runtime-ul cheamă `pause` înaintea fiecărui pas, la ramura aleasă de un `🔀`,
// la o regulă care se declanșează și chiar înainte să trimită un prompt la LLM.
import {
  getAttr,
  isRef,
  printNode,
  type Command,
  type Node,
  type Value as KnValue,
} from "@genesis/kn-dsl";
import { isRule } from "./agent.ts";
import type { StateValue } from "./api.ts";
import { isHidden, lineageOf } from "./inherit.ts";
import type { ChatMessage } from "./llm.ts";
import { identityLine } from "./prompt.ts";
import { attrText, E, titleOf, type Workspace } from "./workspace.ts";

/** Unde s-a oprit: un pas, ramura aleasă de `🔀`, o regulă `⚓️`, sau un prompt gata de trimis. */
export type PauseKind = "step" | "branch" | "rule" | "prompt";

/** Un loc din execuție, așa cum îl vede debugger-ul. */
export interface DebugFrame {
  node: Node;
  /** Fișierul .kn (cale absolută) și rândul (de la 1). */
  file: string;
  line: number;
  /** Adâncimea în arbore (`ctx.run.depth`): step over / out se uită la ea. */
  depth: number;
  /** Ce scrie în call stack: `📌(set: "ATAC", …)`, `🔀 ramura 2/3 (…)`. */
  label: string;
  kind: PauseKind;
  /** Contextul execuției (opac): îl primesc înapoi `debugEval` și `debugScopes`. */
  readonly handle: unknown;
  /** La `prompt`: exact mesajele care pleacă la LLM. */
  messages?: readonly ChatMessage[];
  /** Runtime-ul care s-a oprit (o simulare `/dry` are runtime-ul ei). */
  runtime: DebugRuntime;
}

/** Ce poate întreba debugger-ul runtime-ul oprit. */
export interface DebugRuntime {
  debugEval(text: string, frame: DebugFrame): Promise<StateValue | undefined>;
  debugScopes(frame: DebugFrame): DebugScope[];
  /** O valoare (din watch sau din REPL), ca variabilă: o referință se desface în entitate. */
  debugInspect(name: string, value: StateValue | undefined): DebugVariable;
}

/** Cârligele debugger-ului (`RuntimeOptions.debug`). Fără ele, runtime-ul nu se oprește. */
export interface DebugHooks {
  /** Înaintea fiecărui loc din execuție; execuția așteaptă promise-ul. */
  pause(frame: DebugFrame): void | Promise<void>;
  /** Fiecare rând din trace, pe loc. */
  log?(line: string): void;
}

/** Un loc dintr-un fișier .kn (cale absolută, rând de la 1). */
export interface DebugLocation {
  file: string;
  line: number;
}

/**
 * O variabilă din panoul debugger-ului; `children` o face expandabilă (o funcție: se
 * calculează doar la deschidere, ca referințele care se cheamă una pe alta să nu cicleze).
 * `location`: unde e declarată.
 */
export interface DebugVariable {
  name: string;
  value: string;
  children?: DebugVariable[] | (() => DebugVariable[]);
  location?: DebugLocation;
}

export interface DebugScope {
  name: string;
  variables: DebugVariable[];
}

/** Ce se întâmplă cu o declarație a unei entități, în prompt. */
export type SheetStatus =
  | "in"
  | "replaced"
  | "hidden"
  | "rule"
  | "recall"
  | "state"
  | "out"
  | "ignored";

export interface SheetEntry {
  node: Node;
  /** Modelul din care vine, sau `null` dacă e proprie. */
  from: Command | null;
  status: SheetStatus;
  /** `in`: textul cu care intră în prompt; `recall`: ce aduce. */
  text?: string;
  /** `replaced`: declarația proprie care o înlocuiește. */
  by?: Command;
}

/**
 * Fișa unei entități (un agent, un rol), declarație cu declarație: dacă intră în prompt și
 * cu ce text (același randator ca `buildPrompt`), ce e înlocuit, ascuns sau doar regulă.
 */
export function sheetOf(ws: Workspace, cmd: Command): SheetEntry[] {
  const lineage = lineageOf(cmd, ws);
  const out: SheetEntry[] = [];
  for (const { cmd: c, from } of lineage.kept) {
    if (c === cmd || c.emoji === E.link) continue;
    if (isRule(c)) out.push({ node: c, from, status: "rule" });
    else if (
      c.emoji === E.op &&
      attrText(c, "op")?.toUpperCase() === "RECALL"
    ) {
      const target = getAttr(c, "target");
      const entity = isRef(target)
        ? ws.entities.get(target.ref.at(-1)!)
        : undefined;
      out.push({
        node: c,
        from,
        status: "recall",
        text: entity
          ? `${titleOf(entity.cmd)} (@${entity.id})`
          : "ținta nu există",
      });
    } else if (c.emoji === E.state)
      out.push({ node: c, from, status: "state", text: attrText(c, "set") });
    else if (isHidden(c) || ws.language.facet(c.emoji)?.hidden)
      out.push({ node: c, from, status: "hidden" });
    else {
      const text = identityLine(c, ws);
      out.push(
        text
          ? { node: c, from, status: "in", text }
          : { node: c, from, status: "out" },
      );
    }
  }
  for (const r of lineage.replaced)
    out.push({ node: r.cmd, from: r.from, status: "replaced", by: r.by });
  for (const i of lineage.ignored)
    out.push({ node: i.node, from: i.from, status: "ignored" });
  return out;
}

/** Valoarea unei intrări din fișă, cum o arată debugger-ul. */
export function sheetValue(e: SheetEntry): string {
  switch (e.status) {
    case "in":
      return `intră: ${e.text}`;
    case "replaced":
      return `înlocuit de rândul ${e.by?.span?.line ?? "?"}`;
    case "hidden":
      return "ascuns (prompt: false): nu intră";
    case "rule":
      return "regulă: decide, nu intră în prompt";
    case "recall":
      return `mereu în context: ${e.text}`;
    case "ignored":
      return "pas ➡️ din model: nu se moștenește";
    case "state":
      return `variabilă: intră la stare, cu valoarea curentă (${e.text ?? "?"})`;
    case "out":
      return e.node.kind === "command" && e.node.emoji === "🧩"
        ? "nu intră: 🧩 fără stance:"
        : "nu intră";
  }
}

// ── Controlerul: breakpoints și pași ────────────────────────────────────

/** Un breakpoint pe un rând: cu o condiție KN, sau un logpoint (`{expresie}` în text). */
export interface Breakpoint {
  line: number;
  condition?: string;
  logMessage?: string;
}

/** De ce s-a oprit: ca în DAP (`stopped.reason`). */
export type StopReason = "breakpoint" | "step" | "entry" | "pause";

type Mode =
  | { kind: "run" }
  | { kind: "in" }
  | { kind: "over"; depth: number }
  | { kind: "out"; depth: number }
  | { kind: "pause" };

type Value = string | number | boolean | Value[];

const truthy = (v: Value | undefined): boolean =>
  Array.isArray(v)
    ? v.length > 0
    : v !== undefined && v !== false && v !== 0 && v !== "";

/**
 * Debugger-ul, fără VS Code: ține breakpoint-urile și stiva, decide unde se oprește și
 * așteaptă să fie lăsat mai departe. Adaptorul DAP (packages/vscode/src/debug.ts) îl
 * învelește: `onStop` devine un eveniment `stopped`, `continue()`/`next()` vin din editor.
 *
 * Stiva: un cadru pe adâncime. Ramura aleasă de un `🔀` și o regulă stau între pasul care le-a
 * pornit și pașii din corpul lor. Step over se oprește la următorul loc de pe aceeași
 * adâncime sau mai sus, step into la următorul loc oricare (și la promptul unui `💬`), step out
 * la primul loc mai sus. Promptul unui `💬` oprește doar la step into (sau la pauză).
 */
export class DebugController implements DebugHooks {
  /** Breakpoint-urile, după fișier (cale absolută). */
  readonly breakpoints = new Map<string, Breakpoint[]>();
  /** Stiva, de la rădăcină la locul curent. */
  frames: DebugFrame[] = [];
  /** Unde e oprit acum, dacă e oprit. */
  current: DebugFrame | undefined;
  /** Se cheamă la fiecare oprire. */
  onStop: (frame: DebugFrame, reason: StopReason) => void = () => {};
  /** Trace-ul și logpoint-urile. */
  onLog: (line: string) => void = () => {};
  /** Evaluează o expresie KN la un loc (Runtime.debugEval), pentru condiții și logpoints. */
  evaluate: (text: string, frame: DebugFrame) => Promise<Value | undefined> =
    async () => undefined;
  private mode: Mode;
  private entry: boolean;
  private resume: (() => void) | undefined;

  constructor({ stopOnEntry = false }: { stopOnEntry?: boolean } = {}) {
    this.entry = stopOnEntry;
    this.mode = { kind: "run" };
  }

  log(line: string): void {
    this.onLog(line);
  }

  async pause(frame: DebugFrame): Promise<void> {
    const order = (f: DebugFrame) =>
      f.depth + (f.kind === "branch" || f.kind === "rule" ? 0.5 : 0);
    this.frames = [
      ...this.frames.filter((f) => order(f) < order(frame)),
      frame,
    ];
    const reason = await this.reason(frame);
    if (!reason) return;
    this.entry = false;
    this.mode = { kind: "run" };
    this.current = frame;
    await new Promise<void>((resolve) => {
      this.resume = resolve;
      this.onStop(frame, reason);
    });
    this.current = undefined;
  }

  private async reason(frame: DebugFrame): Promise<StopReason | undefined> {
    if (this.entry) return "entry";
    const m = this.mode;
    if (m.kind === "pause") return "pause";
    if (m.kind === "in") return "step";
    if (frame.kind !== "prompt") {
      if (m.kind === "over" && frame.depth <= m.depth) return "step";
      if (m.kind === "out" && frame.depth < m.depth) return "step";
      for (const bp of this.breakpoints.get(frame.file) ?? []) {
        if (bp.line !== frame.line) continue;
        if (bp.condition && !truthy(await this.evaluate(bp.condition, frame)))
          continue;
        if (bp.logMessage !== undefined) {
          this.onLog(await this.interpolate(bp.logMessage, frame));
          continue;
        }
        return "breakpoint";
      }
    }
    return undefined;
  }

  /** `HP: {@SELF::@HP}` → `HP: 12`. */
  private async interpolate(text: string, frame: DebugFrame): Promise<string> {
    let out = "";
    let last = 0;
    for (const m of text.matchAll(/\{([^}]+)\}/g)) {
      out += text.slice(last, m.index);
      const v = await this.evaluate(m[1]!, frame).catch(() => undefined);
      out += v === undefined ? "—" : String(v);
      last = m.index + m[0].length;
    }
    return out + text.slice(last);
  }

  private go(mode: Mode): void {
    this.mode = mode;
    const resume = this.resume;
    this.resume = undefined;
    resume?.();
  }

  continue(): void {
    this.go({ kind: "run" });
  }

  next(): void {
    this.go({ kind: "over", depth: this.current?.depth ?? 0 });
  }

  stepIn(): void {
    this.go({ kind: "in" });
  }

  stepOut(): void {
    this.go({ kind: "out", depth: this.current?.depth ?? 0 });
  }

  /** Oprește la primul loc care urmează (stopOnEntry). */
  stopAtNext(): void {
    this.entry = true;
  }

  /** Debugger-ul pleacă: fără breakpoints, execuția oprită merge mai departe. */
  detach(): void {
    this.breakpoints.clear();
    this.entry = false;
    this.go({ kind: "run" });
  }

  /** Oprește la următorul loc (butonul Pause). */
  requestPause(): void {
    if (!this.current) this.mode = { kind: "pause" };
  }
}

// ── Ce vede debugger-ul într-o declarație ──────────────────────────────────

/** Rândul unei declarații, fără corp și fără comentariile de deasupra: `🧩(stance: "Calm")`. */
export function nodeHead(node: Node, max = 80): string {
  const text = printNode(
    node.kind === "command"
      ? { ...node, body: undefined, comments: undefined }
      : node,
  )
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("#"));
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Unde e un nod (fișierul lui și rândul), dacă se știe. */
export function locationOf(
  ws: Workspace,
  node: Node,
): DebugLocation | undefined {
  const file = ws.fileOf(node);
  const line = node.span?.line;
  return file && line ? { file, line } : undefined;
}

/**
 * Rândurile dintr-un fișier pe care debugger-ul se poate opri: pașii (`➡️`, cei impliciți din
 * corpul unui `⚓️`/`🔁`, apelurile `➡️ @F`) și `⚓️` (ramura aleasă, regula declanșată).
 * Declarațiile (`🧩`, `🔑`, `📌` de pornire, `🔗`) nu se execută: intră în fișă și în prompt.
 */
export function executableLines(ws: Workspace, file: string): Set<number> {
  const lines = new Set<number>();
  const seen = new Set<Node>();
  const visit = (nodes: readonly Node[] | undefined) => {
    for (const node of nodes ?? []) {
      if (seen.has(node)) continue;
      seen.add(node);
      const line = node.span?.line;
      if (line && ws.fileOf(node) === file)
        if (
          (node.kind === "call" && node.step) ||
          (node.kind === "command" && (node.step || node.emoji === "⚓️"))
        )
          lines.add(line);
      if (node.kind === "command") visit(ws.children(node));
    }
  };
  visit(ws.body);
  return lines;
}

/** Sursa pentru desfacerea valorilor: workspace-ul și starea curentă. */
export interface Inspect {
  ws: Workspace;
  stateOf(owner: string): Record<string, StateValue>;
}

/** Comanda unei entități sau a unui agent, după id. */
function commandOf(ws: Workspace, id: string): Command | undefined {
  return ws.entities.get(id)?.cmd ?? ws.agents.get(id)?.cmd;
}

/** Id-ul unei comenzi (`id: @NEX_TPL_WADE`), dacă are. */
function idOf(cmd: Command): string | undefined {
  const v = getAttr(cmd, "id");
  if (isRef(v)) return v.ref.at(-1);
  return typeof v === "string" ? v.replace(/^@/, "") : undefined;
}

/** O referință (`NEX_AST_WADE_GEAR`) spre ceva declarat, sau nimic. */
export function referenced(ws: Workspace, v: unknown): string | undefined {
  return typeof v === "string" && commandOf(ws, v) ? v : undefined;
}

/** `scenes/x.kn:21`, relativ la workspace. */
function where(ws: Workspace, loc: DebugLocation | undefined): string {
  return loc ? `${ws.rel(loc.file)}:${loc.line}` : "—";
}

/** O valoare de stare ca variabilă: o referință se desface în entitatea ei. */
export function inspectValue(
  src: Inspect,
  name: string,
  v: StateValue | undefined,
  location?: DebugLocation,
): DebugVariable {
  const { ws } = src;
  const id = referenced(ws, v);
  if (id) {
    const cmd = commandOf(ws, id)!;
    return {
      name,
      value: `@${id} (${titleOf(cmd)})`,
      children: () => entityVariables(src, id),
      ...(location && { location }),
    };
  }
  if (Array.isArray(v))
    return {
      name,
      value: `[ ${v.map((x) => inspectValue(src, "", x).value).join(", ")} ]`,
      ...(v.some((x) => referenced(ws, x) || Array.isArray(x)) && {
        children: () => v.map((x, i) => inspectValue(src, `[${i}]`, x)),
      }),
      ...(location && { location }),
    };
  return {
    name,
    value:
      v === undefined
        ? "—"
        : typeof v === "string"
          ? JSON.stringify(v)
          : String(v),
    ...(location && { location }),
  };
}

/** Unde e declarată variabila `name` a unei entități (`📌(set: name)`, și din modele). */
function stateDeclaration(
  ws: Workspace,
  owner: string,
  name: string,
): DebugLocation | undefined {
  const cmd = commandOf(ws, owner);
  if (!cmd) return undefined;
  for (const { cmd: c } of lineageOf(cmd, ws).kept)
    if (c.emoji === E.state && attrText(c, "set") === name)
      return locationOf(ws, c);
  return undefined;
}

/** Variabilele unei entități, fiecare cu locul unde e declarată și desfăcută dacă e referință. */
export function stateVariables(src: Inspect, owner: string): DebugVariable[] {
  return Object.entries(src.stateOf(owner)).map(([name, v]) =>
    inspectValue(src, name, v, stateDeclaration(src.ws, owner, name)),
  );
}

/** Referințele dintr-o declarație (atribute și listă, fără corp): `🔗 [ @MODEL ]`, `value: @X`. */
function refsOf(node: Node): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (isRef(v as KnValue)) out.push((v as { ref: string[] }).ref[0]!);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v))
        if (k !== "span" && k !== "body") walk(x);
  };
  if (node.kind === "command") {
    walk(node.attrs);
    walk(node.data);
  } else walk(node);
  return [...new Set(out)];
}

/** Fișa unei entități în panou: fiecare declarație cu rândul, statutul și detaliile la deschidere. */
export function sheetVariables(src: Inspect, cmd: Command): DebugVariable[] {
  const { ws } = src;
  return sheetOf(ws, cmd).map((e) => {
    const location = locationOf(ws, e.node);
    return {
      name: `rând ${e.node.span?.line ?? "?"} · ${nodeHead(e.node, 60)}${e.from ? ` ← ${titleOf(e.from)}` : ""}`,
      value: sheetValue(e),
      ...(location && { location }),
      children: () => declarationDetails(src, e, location),
    };
  });
}

function declarationDetails(
  src: Inspect,
  e: SheetEntry,
  location: DebugLocation | undefined,
): DebugVariable[] {
  const { ws } = src;
  const out: DebugVariable[] = [
    {
      name: "declarat",
      value: where(ws, location),
      ...(location && { location }),
    },
  ];
  if (e.from) {
    const at = locationOf(ws, e.from);
    const id = idOf(e.from);
    out.push({
      name: "moștenit din",
      value: `${titleOf(e.from)}${id ? ` (@${id})` : ""} · ${where(ws, at)}`,
      ...(at && { location: at }),
      ...(id &&
        commandOf(ws, id) && { children: () => entityVariables(src, id) }),
    });
  }
  if (e.by) {
    const at = locationOf(ws, e.by);
    out.push({
      name: "înlocuit de",
      value: `${nodeHead(e.by, 60)} · ${where(ws, at)}`,
      ...(at && { location: at }),
    });
  }
  const text = printNode(
    e.node.kind === "command" ? { ...e.node, comments: undefined } : e.node,
  ).trimEnd();
  const lines = text.split("\n");
  out.push({
    name: "text",
    value: lines.length > 1 ? `${lines[0]!.trim()} …` : text,
    ...(lines.length > 1 && {
      children: lines.map((l, i) => ({ name: String(i + 1), value: l })),
    }),
  });
  for (const id of refsOf(e.node))
    if (commandOf(ws, id)) out.push(inspectValue(src, `@${id}`, id));
  const own = e.node.kind === "command" ? idOf(e.node) : undefined;
  if (own && commandOf(ws, own) && !refsOf(e.node).includes(own))
    out.push(inspectValue(src, `@${own}`, own));
  return out;
}

/** O entitate (sau un agent) desfăcută: unde e, starea ei și fișa, declarație cu declarație. */
export function entityVariables(src: Inspect, id: string): DebugVariable[] {
  const { ws } = src;
  const cmd = commandOf(ws, id);
  if (!cmd) return [];
  const at = locationOf(ws, cmd);
  const out: DebugVariable[] = [
    {
      name: "declarat",
      value: `${nodeHead(cmd, 60)} · ${where(ws, at)}`,
      ...(at && { location: at }),
    },
  ];
  const state = stateVariables(src, id);
  if (state.length)
    out.push({
      name: "stare",
      value: `${state.length} variabile`,
      children: state,
    });
  out.push(...sheetVariables(src, cmd));
  return out;
}

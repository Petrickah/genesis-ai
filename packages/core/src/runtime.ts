// Runtime-ul KN-DSL v0.3 (docs/kn-dsl.md §5): behavior tree pe AST.
//
// - pașii ➡️ dintr-un corp rulează în ordine, până la primul eșec (sequence);
// - 🔀 rulează doar prima ancoră ⚓️ potrivită (selector);
// - regulile ⚓️ sunt mereu active: cu event: la fiecare 📡, cu condition: după
//   fiecare schimbare de stare (o singură dată, când devine adevărată).
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  canonicalKey,
  expr as printExpr,
  getAttr,
  getId,
  isRef,
  parse as parseKn,
  printNode,
  type Attribute,
  type Call,
  type Command,
  type Expr,
  type Node,
  type Value,
} from "@genesis/kn-dsl";
import { Agent, isRule } from "./agent.ts";
import { declarationsOf, isHidden, isTemplate } from "./inherit.ts";
import { carve } from "./carve.ts";
import {
  sheetOf,
  sheetValue,
  type DebugFrame,
  type DebugHooks,
  type DebugScope,
  type DebugVariable,
  type PauseKind,
} from "./debug.ts";
import {
  Rng,
  roll,
  type DiceResult,
  type DiceRule,
  type RngState,
} from "./dice.ts";
import { camelName } from "./code.ts";
import { withParams, type FacetSchema, type FunctionSpec } from "./language.ts";
import {
  facetName,
  memberKey,
  memberOf,
  STRUCT,
  structOf,
  fieldsOf,
  textOf,
  type Member,
} from "./members.ts";
import { write } from "./write.ts";
import type { ChatMessage, Composer, LlmProvider } from "./llm.ts";
import type { AnyFacet, FacetHandle, OpContextApi, Status } from "./api.ts";
import {
  facetText,
  buildPrompt,
  entityText,
  identityLines,
  type Recipient,
  type StateValue,
} from "./prompt.ts";
import {
  alignVerses,
  parseVerses,
  type Beat,
  type SceneData,
  type Verse,
} from "./scene.ts";
import { MATCH_THRESHOLD, judgeMatches, type Match } from "./semantic.ts";
import {
  musicPrompt,
  parsePerformedText,
  parseSong,
  songText,
  type Song,
} from "./song.ts";
import {
  attrText,
  commandsOf,
  E,
  keysOf,
  normalize,
  show,
  titleOf,
  type Entity,
  type Workspace,
} from "./workspace.ts";

export type { Status } from "./api.ts";

/** Un mesaj `💬` rostit în timpul unei rulări. */
export interface Message {
  from: string;
  to: string;
  type?: string;
  text: string;
  /** Generat de LLM (fără `📂`). */
  generated: boolean;
  /** Strofele, pentru un `💬(format: "verses")` cu răspuns valid. */
  verses?: Verse[];
  /** Cântecul, pentru un `💬(format: "song")`: versurile și, cu un model de muzică, audio-ul. */
  song?: Song;
}

/** Ce s-a trimis la LLM pentru un mesaj (pentru `/prompt`). */
export interface PromptRecord {
  agent: string;
  model: string;
  temperature?: number;
  messages: ChatMessage[];
}

export interface RunResult {
  status: Status;
  messages: Message[];
  trace: string[];
  prompts: PromptRecord[];
  /** Momentele scenei, în ordine (libretul; vezi scene.ts). */
  beats: Beat[];
  /** Titlul a ce a rulat `/run`. */
  scene?: string;
}

/** Ce primește o operație `🧬` scrisă în TypeScript (`ops/<nume>.ts`); vezi api.ts. */
export type OpContext = OpContextApi<Workspace, LlmProvider, Expr>;

export type { FacetHandle } from "./api.ts";

export type OpHandler = (
  ctx: OpContext,
  args: Record<string, StateValue>,
) => Status | void | Promise<Status | void>;

/** Operațiile `🧬` care vin cu GenesisAI. Se pot înregistra altele. */
export const ops = new Map<string, OpHandler>([
  [
    "RECALL",
    // target: @ID                       → o intrare anume
    // query: @INPUT, from: @HAB, limit  → ce găsește glosarul în text (implicit 5 intrări)
    // query: @INPUT, from: @HAB, semantic: true → ce e despre text, după sens (implicit 4)
    async (ctx, args) => {
      if (truthy(args.semantic) && args.query !== undefined)
        return recallByMeaning(ctx, args);
      // target: @X::@CÂMP → doar membrul acela
      const raw = ctx.expr("target");
      if (isRef(raw) && raw.ref.length > 1 && args.query === undefined) {
        // un lanț care duce la o intrare (☢️(value: @X), un copil cu id): intrarea întreagă
        const to = typeof args.target === "string" ? args.target : undefined;
        if (to && ctx.workspace.entities.has(to) && ctx.recall(to)) {
          ctx.log(`în context: @${to} (din @${raw.ref.join("::@")})`);
          return "success";
        }
        const ok = ctx.recallMember(raw.ref);
        if (ok) ctx.log(`în context: @${raw.ref.join("::@")}`);
        return ok ? "success" : "failure";
      }
      const ids =
        args.query === undefined
          ? [String(args.target ?? "")]
          : ctx
              .find(
                String(args.query),
                args.from === undefined ? undefined : String(args.from),
              )
              .slice(0, Number(args.limit ?? 5));
      const limit = Number(args.limit ?? 0) || undefined;
      // label: scopul RECALL-ului, în titlul secțiunii din prompt („Policy: Fundamental Laws”)
      const label = args.label === undefined ? undefined : String(args.label);
      const found = ids.filter((id) => ctx.recall(id, limit, label));
      if (found.length)
        ctx.log(`în context: ${found.map((id) => `@${id}`).join(", ")}`);
      return found.length ? "success" : "failure";
    },
  ],
  // Protocolul Carver: triere, fragmente, lentile (Cerebro), ciorne (carve.ts)
  ["CARVE", carve],
  // o notiță în memorie: ciornă, sau direct cu `direct: true` (write.ts)
  ["WRITE", write],
]);

/** O intrare `prompt: false`, sau dinăuntrul uneia: căutarea după sens n-o aduce. */
function hiddenWithin(e: Entity): boolean {
  for (let x: Entity | null = e; x; x = x.parent)
    if (isHidden(x.cmd)) return true;
  return false;
}

/**
 * `RECALL` după sens: clasificatorul `≈` primește titlurile intrărilor din `from` (cu
 * cheile lor, dacă au) și spune care sunt despre text. Intră cele mai potrivite, cel
 * mult `limit`. Fără `from`, caută în toate conceptele și fragmentele workspace-ului.
 */
async function recallByMeaning(
  ctx: OpContext,
  args: Record<string, StateValue>,
): Promise<Status> {
  const ws = ctx.workspace;
  const scope =
    args.from === undefined ? undefined : String(args.from).replace(/^@/, "");
  const candidates = (
    scope ? ws.within(scope) : [...ws.entities.values()]
  ).filter(
    (e) =>
      e.id !== scope &&
      (e.cmd.emoji === E.concept ||
        e.cmd.emoji === E.fragment ||
        e.cmd.emoji === E.table) &&
      !ws.agentOf(e.cmd) &&
      !isTemplate(e.cmd) &&
      !hiddenWithin(e),
  );
  if (!candidates.length) return "failure";
  const describe = (e: (typeof candidates)[number]) => {
    const keys = keysOf(e.cmd);
    return `${titleOf(e.cmd)}${keys.length ? ` (${keys.join(", ")})` : ""}`;
  };
  const found = await ctx.judge(
    String(args.query),
    candidates.map(describe),
    "recall",
  );
  const ids = candidates
    .map((e, i) => ({ id: e.id, score: found[i]?.score ?? 0 }))
    .filter((x) => x.score >= MATCH_THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .slice(0, Number(args.limit ?? 4))
    .map((x) => x.id)
    .filter((id) => ctx.recall(id));
  if (ids.length)
    ctx.log(`în context (după sens): ${ids.map((id) => `@${id}`).join(", ")}`);
  return ids.length ? "success" : "failure";
}

/** Răspunsul implicit al unui agent fără reguli pentru `INPUT`. */
const DEFAULT_REPLY: Command = {
  kind: "command",
  step: true,
  emoji: E.message,
  attrs: [
    { key: "type", value: "Reply" },
    { key: "to", value: { ref: ["USER"] } },
  ],
};

/** O intrare din jurnalul sesiunii: ce s-a întâmplat și unde (în consolă sau în ce scenă). */
export interface JournalEntry {
  where: string;
  text: string;
  /** Capitolul (indicele în `Runtime.chapters`); lipsă = primul. */
  chapter?: number;
}

/**
 * Un capitol al sesiunii: o conversație despre un lucru. Starea (consecințele) e a
 * sesiunii întregi; jurnalul apropiat (`RECALL @JOURNAL`), istoricul conversațiilor
 * și rezumatul sunt ale capitolului. Amintirile caută în toate capitolele.
 */
export interface Chapter {
  title: string;
  /** Rezumatul capitolului, scris de LLM la salvare. */
  summary?: string;
}

/** Titlul primului capitol, cât timp nu i s-a dat altul. */
export const FIRST_CHAPTER = "Început";

/** Câte intrări păstrează jurnalul și câte aduce implicit `RECALL @JOURNAL`. */
const JOURNAL_MAX = 200;
const JOURNAL_RECALL = 6;
/** Cât dintr-o replică intră în jurnal. */
const JOURNAL_TEXT = 280;
/** Câte amintiri primește un agent, cel mult (Date.memory). */
const MEMORY_MAX = 8;
/** Din câte capitole de dinainte primește un agent rezumatul, cel mult. */
const SUMMARY_CHAPTERS = 3;

/** Starea unei rulări (un mesaj din consolă sau `/run`). */
interface Run {
  input: string;
  event: string;
  /** Unde se petrece, pentru jurnal: „consolă” sau titlul scenei. */
  where: string;
  /** Jurnalul sesiunii (al runtime-ului): fiecare moment ajunge și acolo. */
  journal: JournalEntry[];
  /** Capitolul în care se scrie. */
  chapter: number;
  /** Intrările scrise de rularea asta (nu sunt amintiri). */
  written: Set<JournalEntry>;
  /** `RECALL @JOURNAL`: câte intrări din jurnal intră în prompt. */
  journalRecalled?: number;
  /** Agenții a căror bibliotecă s-a căutat deja după sens în rularea asta. */
  libraries?: Set<string>;
  /** Agentul căruia i-a scris utilizatorul (la `INPUT`). */
  addressee?: Agent;
  context: Entity[];
  /** `RECALL(label: "Policy")`: scopul fiecărei intrări aduse, după id. */
  labels?: Map<string, string>;
  trace: string[];
  messages: Message[];
  prompts: PromptRecord[];
  depth: number;
  beats: Beat[];
  /** Cheile agenților care au vorbit sau cărora li s-a vorbit. */
  cast: Set<string>;
  scene?: string;
  /** `🧬(op: "RECALL", target: @SCENE)`: transcrierea intră în prompt. */
  sceneRecalled: boolean;
  /** Ultimul eveniment emis (îl vede LLM-ul ca motiv al mesajului). */
  lastEvent?: string;
  /** Biletele încă nelivrate: se scriu în paralel, destinatarul le așteaptă. */
  notes: PendingNote[];
  /** Ce a decis harness-ul în rularea asta (zaruri, schimbări de stare): fapte pentru LLM. */
  mechanics: string[];
}

/** Un `💬(type: "Note", to: @AGENT)`: textul vine mai târziu (LLM-ul încă scrie). */
interface PendingNote {
  from: string;
  /** Cheia destinatarului. */
  to: string;
  toName: string;
  generated: boolean;
  text: Promise<string>;
}

type DeliveredNote = Omit<PendingNote, "text"> & { text: string };

/** Unde se află execuția: agentul (`@SELF`) și entitatea ale cărei variabile le schimbă `📌`. */
interface Ctx {
  run: Run;
  self: Agent | null;
  scope: string | null;
  /** Evenimentul la care reacționează regula curentă: `@EVENT::@NAME`, `@EVENT::@TEXT`, ... */
  event?: Record<string, StateValue>;
  /** Argumentele programului `📄` care rulează (`@ARGS::@NUME`), după numele parametrului. */
  args?: Map<string, StateValue>;
  /** Rolul `👤(actor: @AGENT)` din care vorbește agentul: fațetele lui intră în prompt. */
  role?: { cmd: Command; where?: string };
  /** Fără ≈ (fiecare ≈ e fals): o condiție adevărată și așa e o potrivire exactă. */
  exact?: boolean;
}

/**
 * Emis automat după fiecare `💬(to: @USER)`, către ceilalți agenți: așa un agent
 * poate reacționa la ce a spus altul (`@EVENT::@FROM`, `@EVENT::@TEXT`).
 */
export const REPLY_EVENT = "REPLY";

const MAX_DEPTH = 48;

export interface RuntimeOptions {
  llm: LlmProvider;
  defaultModel: string;
  /** Cine judecă condițiile `≈` (implicit `llm`); vezi `createMatcher`. */
  matcher?: LlmProvider;
  /** Modelul pentru `≈` (implicit `defaultModel`). */
  matchModel?: string;
  /** Seed-ul zarurilor (implicit, unul la întâmplare). */
  seed?: number;
  /** Cine cântă un `💬(format: "song")` (vezi `createComposer`); fără el, doar versurile. */
  composer?: Composer;
  /** Debugger-ul (debug.ts): se oprește înaintea pașilor; fără el, nicio pauză. */
  debug?: DebugHooks;
}

/** Ceasul sesiunii: tura și generatorul zarurilor (se salvează cu sesiunea). */
export interface Clock {
  turn: number;
  rng: RngState;
  /** Decoratorii ⚓️ (once:, cooldown:): tura în care a rulat ultima oară fiecare ancoră. */
  marks?: Record<string, number>;
}

export class Runtime {
  /** Decoratorii ⚓️ (once:, cooldown:): tura în care a rulat ultima oară fiecare ancoră. */
  marks = new Map<string, number>();
  readonly ws: Workspace;
  /** Variabilele `📌`, pe entitate (id) / agent (cheie). */
  readonly state = new Map<string, Map<string, StateValue>>();
  /** Habitatul activ (id-ul lui): ce înseamnă `@HABITAT`. Îl alege consola. */
  habitat: string | undefined;
  private readonly llm: LlmProvider;
  private readonly composer: Composer | undefined;
  private readonly debug: DebugHooks | undefined;
  private readonly defaultModel: string;
  private readonly matcher: LlmProvider;
  private readonly matchModel: string;
  /** Ce a judecat clasificatorul pentru `≈`, pe (text, descriere). */
  private readonly matches = new Map<string, Match>();
  /**
   * Jurnalul sesiunii: replicile, stările și evenimentele tuturor rulărilor, în ordine.
   * Așa un program află ce s-a întâmplat în altul (`RECALL @JOURNAL`, `@JOURNAL has @X`).
   */
  readonly journal: JournalEntry[] = [];
  /** Capitolele sesiunii, în ordine; ultimul e cel curent. */
  readonly chapters: Chapter[] = [{ title: FIRST_CHAPTER }];
  private fired = new WeakSet<Command>();
  /** Regulile care rulează acum: o regulă nu se trezește din nou cât încă rulează. */
  private readonly active = new Set<Command>();
  /** Regulile scenelor: `⚓️`/`🔀` cu eveniment sau condiție, direct în corpul unui 📄. */
  private readonly sceneRules: { rule: Command; scope: string }[];
  private checking = false;
  private readonly opCache = new Map<string, OpHandler | null>();
  /** Generatorul zarurilor: același seed dă aceleași aruncări. */
  readonly rng: Rng;
  /** Tura: crește la fiecare mesaj din consolă și la fiecare `/run` (`@TURN`). */
  turn = 0;
  /** Ultima aruncare (`@ROLL::@TOTAL`, `@ROLL::@CRITIC`...). */
  lastRoll: DiceResult | undefined;
  /** Jucătorul care scrie acum (`@PLAYER`): id-ul fișei lui, dacă workspace-ul are jucători. */
  player: string | undefined;

  constructor(ws: Workspace, opts: RuntimeOptions) {
    this.ws = ws;
    this.rng = new Rng(opts.seed);
    // cu un singur jucător declarat, el e cel care scrie
    if (ws.players.size === 1) this.player = [...ws.players.keys()][0];
    this.llm = opts.llm;
    this.composer = opts.composer;
    this.defaultModel = opts.defaultModel;
    this.matcher = opts.matcher ?? opts.llm;
    this.matchModel = opts.matchModel ?? opts.defaultModel;
    this.debug = opts.debug;
    this.sceneRules = [...ws.entities.values()]
      .filter((e) => e.cmd.emoji === E.paper && !ws.agentOf(e.cmd))
      .flatMap((e) =>
        commandsOf(ws.children(e.cmd))
          .filter((c) => !c.step && isRule(c))
          .map((rule) => ({ rule, scope: e.id })),
      );
    this.reset();
  }

  /**
   * Readuce starea la declarațiile `📌` inițiale și golește jurnalul. Cu `keepSession`
   * (ce face `/run`), jurnalul și rezumatul rămân: o scenă rulată e încă parte din
   * sesiune, iar ce s-a spus înainte nu se pierde.
   */
  reset(opts: { keepSession?: boolean } = {}): void {
    this.state.clear();
    this.marks = new Map();
    if (!opts.keepSession) {
      this.journal.length = 0;
      this.chapters.splice(0, this.chapters.length, { title: FIRST_CHAPTER });
    }
    this.fired = new WeakSet();
    const ctx: Ctx = {
      run: newRun("", "RESET", "", []),
      self: null,
      scope: null,
    };
    // starea inițială din rolurile agenților în scene
    for (const agent of this.ws.agents.values())
      for (const role of this.ws.rolesOf(agent))
        for (const c of commandsOf(this.ws.children(role)))
          if (!c.step && c.emoji === E.state)
            this.assign(c, { ...ctx, self: agent, scope: agent.key });
    for (const entity of this.ws.entities.values()) {
      // un tip 🧱 nu are stare: câmpurile lui le primesc obiectele
      if (entity.cmd.emoji === STRUCT) continue;
      const agent = this.ws.agentOf(entity.cmd);
      const decls = declarationsOf(entity.cmd, this.ws);
      const scoped = { ...ctx, self: agent ?? null, scope: entity.id };
      // întâi valorile implicite din tip, apoi câmpurile proprii le suprascriu
      const struct = structOf(this.ws, entity.cmd);
      if (struct)
        for (const f of fieldsOf(this.ws, struct))
          if (f.cmd && f.value !== undefined) this.assign(f.cmd, scoped);
      for (const c of decls.filter((c) => c.emoji === E.state))
        this.assign(c, scoped);
      // câmpurile de stare din schema fiecărei fațete (`📌` în 🧱 facet:): @X::@FAȚETA::@CÂMP
      for (const c of decls) {
        const schema = this.ws.language.facet(c.emoji);
        const name = schema?.fields.length && facetName(c, this.ws.language);
        if (!schema || !name) continue;
        const owner = `${entity.id}::${name}`;
        for (const f of schema.fields)
          if (f.cmd && this.state.get(owner)?.get(f.name) === undefined)
            this.assign(f.cmd, { ...ctx, self: agent ?? null, scope: owner });
      }
    }
  }

  /** Cine scrie în consolă: numele jucătorului curent, altfel „utilizator”. */
  speaker(): string {
    return (this.player && this.ws.players.get(this.player)?.name) ?? USER_NAME;
  }

  /** Schimbă jucătorul care scrie (`/joc Kurt`); `undefined` = utilizatorul, fără fișă. */
  setPlayer(id: string | undefined): void {
    if (id !== undefined && !this.ws.players.has(id))
      throw new Error(`@${id} nu e un jucător (👤(player: ...))`);
    this.player = id;
  }

  /** Tura și poziția zarurilor, ca să le reia o sesiune salvată sau o simulare. */
  clock(): Clock {
    return {
      turn: this.turn,
      rng: this.rng.snapshot(),
      ...(this.marks.size && { marks: Object.fromEntries(this.marks) }),
    };
  }

  setClock(c: Clock): void {
    this.turn = c.turn;
    this.rng.restore(c.rng);
    this.marks = new Map(Object.entries(c.marks ?? {}));
  }

  /** Cheia unei ancore pentru decoratori: cine o rulează, unde e scrisă și condiția ei. */
  private markKey(anchor: Command, ctx: Ctx): string {
    const condition = getAttr(anchor, "condition");
    return [
      ctx.self?.key ?? ctx.scope ?? "",
      this.ws.where(anchor),
      condition === undefined
        ? (attrText(anchor, "event") ?? "")
        : printExpr(condition),
    ].join(" | ");
  }

  /**
   * Decoratorii unei ancore adevărate: de ce nu rulează acum (`once:` a rulat deja,
   * `cooldown:` încă așteaptă, `chance:` a ratat zarul), sau `undefined` dacă rulează.
   */
  private blocked(anchor: Command, ctx: Ctx): string | undefined {
    const last = this.marks.get(this.markKey(anchor, ctx));
    if (
      last !== undefined &&
      truthy(this.evaluate(getAttr(anchor, "once") ?? false, ctx))
    )
      return "once: a rulat deja";
    const cooldown = getAttr(anchor, "cooldown");
    if (cooldown !== undefined && last !== undefined) {
      const left = Number(this.evaluate(cooldown, ctx)) - (this.turn - last);
      if (left > 0)
        return `cooldown: încă ${left} ${left === 1 ? "tură" : "ture"}`;
    }
    const chance = getAttr(anchor, "chance");
    if (chance !== undefined) {
      const p = Number(this.evaluate(chance, ctx));
      const r = this.rng.next();
      if (!(r < p)) return `chance: ${p} (zarul: ${r.toFixed(2)})`;
    }
    return undefined;
  }

  /** Ancora rulează acum: `once:` și `cooldown:` țin minte tura. */
  private mark(anchor: Command, ctx: Ctx): void {
    if (
      getAttr(anchor, "once") !== undefined ||
      getAttr(anchor, "cooldown") !== undefined
    )
      this.marks.set(this.markKey(anchor, ctx), this.turn);
  }

  /** Pornire (§5.2): comenzile de top cu `➡️` din `index.kn`. */
  async start(): Promise<RunResult> {
    await this.ws.loadCode();
    const run = newRun("", "START", "pornire", this.journal, this.chapter);
    const ctx: Ctx = { run, self: null, scope: null };
    let status = await this.steps(this.ws.body, ctx);
    // programul principal (➡️ 📄(main: true)): rulează la pornire. Dacă cheamă LLM-ul
    // e alegerea lui (genesis check --hints o arată), nu o regulă a runtime-ului
    const main = this.ws.mainPrograms()[0];
    if (main && !this.ws.body.includes(main.cmd)) {
      this.log(ctx, `▶ programul de pornire: ${titleOf(main.cmd)}`);
      const where = run.where;
      run.where = titleOf(main.cmd);
      try {
        if ((await this.block(main.cmd, ctx)) === "failure") status = "failure";
      } finally {
        run.where = where;
      }
    }
    return this.finish(status, run);
  }

  /** Un mesaj din consolă: evenimentul `INPUT`, trimis agentului activ. */
  async input(agent: Agent, text: string): Promise<RunResult> {
    await this.ws.loadCode();
    this.turn++;
    const run = newRun(text, "INPUT", "consolă", this.journal, this.chapter);
    run.addressee = agent;
    const ctx: Ctx = { run, self: agent, scope: agent.key };
    record(run, `${this.speaker()} → ${agent.name}: ${clip(text)}`);
    const rules = agent.rules(this.ws).filter((r) => eventOf(r) === "INPUT");
    let status: Status = "success";
    if (rules.length === 0) {
      this.log(
        ctx,
        `👤 ${agent.name}: nicio regulă pentru INPUT → răspuns direct`,
      );
      status = await this.step(DEFAULT_REPLY, ctx);
    } else {
      for (const rule of rules) {
        if ((await this.react(rule, ctx)) === "failure") status = "failure";
      }
    }
    // agentul întrebat ține minte schimbul; ce au spus ceilalți (reacțiile) e în jurnal
    const replies = run.messages.filter(
      (m) => m.from === agent.name && m.to === USER_NAME,
    );
    if (replies.length) {
      // capitolul, doar după primul (ca la jurnal)
      const chapter = run.chapter ? { chapter: run.chapter } : {};
      // cu mai mulți jucători, istoria spune cine a scris
      const content =
        this.player && this.ws.players.size > 1
          ? `${this.speaker()}: ${text}`
          : text;
      agent.history.push({ role: "user", content, ...chapter });
      for (const m of replies)
        agent.history.push({ role: "assistant", content: m.text, ...chapter });
    }
    return this.finish(status, run);
  }

  /** Rulează un agent (pașii lui) sau un 📄/📑 (pașii din corp). */
  /** `/run`: o scenă, un fragment sau un agent; `input` e `@INPUT` (implicit gol). */
  /**
   * `/run`: un agent, o scenă sau un fragment. `args` (`/run @SCENA(song: true)`) merg la
   * parametrii `📥` ai unui program `📄`; cei nedați își iau valoarea implicită.
   */
  async run(
    target: Agent | Entity,
    input = "",
    args: readonly Attribute[] = [],
  ): Promise<RunResult> {
    await this.ws.loadCode();
    this.turn++;
    const scene = target instanceof Agent ? target.name : titleOf(target.cmd);
    const run = newRun(input, "RUN", scene, this.journal, this.chapter);
    run.scene = scene;
    const ctx: Ctx = { run, self: null, scope: null };
    let status: Status;
    if (target instanceof Agent) status = await this.runAgent(target, ctx);
    else if (isTemplate(target.cmd)) {
      this.log(ctx, `${scene}: e un model (template), nu rulează`);
      status = "success";
    } else {
      const bound = this.programArgs(
        target.cmd,
        args,
        ctx,
        `/run @${target.id}`,
      );
      status =
        bound === "failure"
          ? "failure"
          : await this.block(target.cmd, bound ? { ...ctx, args: bound } : ctx);
    }
    return this.finish(status, run);
  }

  /**
   * Argumentele unui program `📄`, evaluate în contextul celui care cheamă, plus valorile
   * implicite ale parametrilor `📥`. `undefined`: nu e un program cu parametri și n-a
   * primit argumente; `"failure"`: argumente necunoscute sau lipsă (scrise în trace).
   */
  private programArgs(
    cmd: Command,
    attrs: readonly Attribute[],
    ctx: Ctx,
    where: string,
  ): Map<string, StateValue> | "failure" | undefined {
    if (
      cmd.emoji !== E.paper &&
      !this.ws.actorOf(cmd) &&
      !this.ws.isProtocol(cmd)
    ) {
      if (!attrs.length) return undefined;
      this.log(
        ctx,
        `⚠ ${where}: doar un program 📄, un protocol 🧠, un rol 👤(actor:) sau un fragment 📑 primește argumente`,
      );
      return "failure";
    }
    if (!attrs.length && !this.ws.paramsOf(cmd).length) return undefined;
    const problems: string[] = [];
    const values = this.ws.bindArgs(cmd, attrs, where, problems);
    for (const p of problems) this.log(ctx, `⚠ ${p}`);
    if (problems.length) return "failure";
    const out = new Map<string, StateValue>();
    for (const [name, expr] of values) {
      const value = this.evaluate(expr, ctx);
      if (value !== undefined) out.set(name, value);
    }
    if (out.size)
      this.log(
        ctx,
        `   argumente: ${[...out].map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(", ")}`,
      );
    return out;
  }

  /** Indicele capitolului curent. */
  get chapter(): number {
    return this.chapters.length - 1;
  }

  /** Rezumatul capitolului curent (de la o salvare de dinainte). */
  get summary(): string | undefined {
    return this.chapters.at(-1)!.summary;
  }

  set summary(text: string | undefined) {
    const current = this.chapters.at(-1)!;
    if (text) current.summary = text;
    else delete current.summary;
  }

  /**
   * Începe un capitol nou. Dacă cel curent e încă gol (nimic în jurnal, fără rezumat),
   * doar îl redenumește. Întoarce capitolul curent.
   */
  newChapter(title: string): Chapter {
    const current = this.chapters.at(-1)!;
    if (!current.summary && !this.chapterJournal().length)
      current.title = title;
    else this.chapters.push({ title });
    return this.chapters.at(-1)!;
  }

  /** Intrările din jurnal ale unui capitol (implicit: cel curent). */
  chapterJournal(chapter = this.chapter): JournalEntry[] {
    return this.journal.filter((j) => (j.chapter ?? 0) === chapter);
  }

  /** Variabilele `📌` care diferă de starea inițială (pentru o sesiune salvată). */
  changedState(): { owner: string; key: string; value: StateValue }[] {
    const initial = this.initialState();
    const changed: { owner: string; key: string; value: StateValue }[] = [];
    for (const [owner, vars] of this.state)
      for (const [key, value] of vars)
        if (initial.get(owner)?.get(key) !== value)
          changed.push({ owner, key, value });
    return changed;
  }

  /** Starea de dinainte de sesiune: cea declarată în fișiere (sesiunea rămâne neatinsă). */
  initialState(): Map<string, Map<string, StateValue>> {
    const now = new Map([...this.state].map(([o, v]) => [o, new Map(v)]));
    const journal = [...this.journal];
    const fired = this.fired;
    const marks = this.marks;
    const chapters = this.chapters.map((c) => ({ ...c }));
    this.reset();
    const initial = new Map(
      [...this.state].map(([o, v]) => [o, new Map(v)] as const),
    );
    // înapoi la starea sesiunii
    this.state.clear();
    for (const [o, v] of now) this.state.set(o, v);
    this.journal.push(...journal);
    this.fired = fired;
    this.marks = marks;
    this.chapters.splice(0, this.chapters.length, ...chapters);
    return initial;
  }

  /** Pune o variabilă direct, fără să ruleze reguli (la reluarea unei sesiuni). */
  restoreVar(owner: string, key: string, value: StateValue): void {
    this.setVar(owner, key, value);
  }

  /**
   * După ce starea a fost pusă direct: regulile cu condiție deja adevărată se socotesc
   * declanșate, ca reluarea unei sesiuni să nu le pornească din nou.
   */
  settle(): void {
    const run = newRun("", "RESTORE", "", []);
    const rules = [
      ...[...this.ws.agents.values()].flatMap((agent) =>
        agent.rules(this.ws).map((rule) => ({
          rule,
          self: agent as Agent | null,
          scope: agent.key,
        })),
      ),
      ...this.sceneRules.map((r) => ({ ...r, self: null })),
    ];
    for (const { rule, self, scope } of rules) {
      const condition = getAttr(rule, "condition");
      if (
        rule.emoji !== E.anchor ||
        condition === undefined ||
        attrText(rule, "event") !== undefined
      )
        continue;
      if (truthy(this.evaluate(condition, { run, self, scope })))
        this.fired.add(rule);
      else this.fired.delete(rule);
    }
  }

  /** Variabilele unei entități, ca obiect simplu. */
  stateOf(owner: string): Record<string, StateValue> {
    return Object.fromEntries(this.state.get(owner) ?? []);
  }

  // ── Pași ──────────────────────────────────────────────────────────────

  private async steps(nodes: Node[], ctx: Ctx): Promise<Status> {
    for (const node of nodes) {
      if (node.kind === "call") {
        // un apel fără ➡️ s-a desfăcut deja la încărcare
        if (!node.step) continue;
        if (this.debug) await this.pauseAt(node, ctx, "step");
        if ((await this.call(node, ctx)) === "failure") return "failure";
      } else if (node.step) {
        if (this.debug) await this.pauseAt(node, ctx, "step");
        if ((await this.step(node, ctx)) === "failure") return "failure";
      }
    }
    return "success";
  }

  private async step(cmd: Command, ctx: Ctx): Promise<Status> {
    if (ctx.run.depth > MAX_DEPTH) {
      this.log(ctx, `⚠ execuție prea adâncă (o buclă de evenimente?) — opresc`);
      return "failure";
    }
    switch (cmd.emoji) {
      case E.agent: {
        const actor = this.ws.actorOf(cmd);
        if (actor) {
          // un rol: agentul definit în altă parte joacă în scena asta
          const role: Ctx = {
            ...ctx,
            self: actor,
            scope: actor.key,
            role: { cmd, where: ctx.run.where || undefined },
          };
          this.log(role, `👤 ${actor.name} (rol)`);
          return this.nested(role, () =>
            this.steps(this.ws.children(cmd), role),
          );
        }
        const agent = this.ws.agentOf(cmd);
        if (!agent) {
          const id = getId(cmd);
          this.log(
            ctx,
            `👤 ${titleOf(cmd)}: ${id && this.ws.players.has(id) ? "e un jucător (un om), nu rulează" : "e un template, nu rulează"}`,
          );
          return "success";
        }
        return this.runAgent(agent, ctx);
      }
      case E.paper:
      case E.fragment:
        return this.block(cmd, ctx);
      case E.state: {
        const change = this.assign(cmd, ctx);
        if (!change) return "failure";
        this.changed(ctx, change.owner, change.key, change.value);
        await this.checkConditions(ctx.run);
        return "success";
      }
      case E.signal: {
        // atributele în afară de event/listener sunt datele evenimentului: target: @X → @EVENT::@TARGET
        const payload: Record<string, StateValue> = {};
        for (const a of cmd.attrs ?? []) {
          const k = canonicalKey(a.key);
          if (k === "event" || k === "listener" || k === "max") continue;
          const v = this.evaluate(a.value, ctx);
          if (v !== undefined) payload[a.key.toUpperCase()] = v;
        }
        const max = getAttr(cmd, "max");
        await this.emit(
          attrText(cmd, "event") ?? "",
          refId(getAttr(cmd, "listener")),
          ctx,
          payload,
          undefined,
          max === undefined ? undefined : Number(this.evaluate(max, ctx)),
        );
        return "success";
      }
      case E.message:
        return this.say(cmd, ctx);
      case E.op:
        return this.op(cmd, ctx);
      case E.select:
        return this.select(cmd, ctx);
      case E.anchor:
        return this.react(cmd, ctx);
      case E.repeat:
        return this.repeat(cmd, ctx);
      default:
        // o fațetă cu cod (🧱 facet:, file:): ➡️ 🩺(...) o rulează
        if (this.ws.language.facet(cmd.emoji)?.file)
          return this.runFacet(cmd, undefined, ctx);
        this.log(ctx, `${cmd.emoji} ${titleOf(cmd)} (fațetă: nimic de rulat)`);
        return "success";
    }
  }

  private async runAgent(agent: Agent, parent: Ctx): Promise<Status> {
    const ctx: Ctx = { ...parent, self: agent, scope: agent.key };
    this.log(ctx, `👤 ${agent.name}`);
    return this.nested(ctx, () => this.steps(agent.steps(this.ws), ctx));
  }

  /** Pașii din corpul unui 📄 / 📑. */
  private async block(cmd: Command, parent: Ctx): Promise<Status> {
    const id = refId(getAttr(cmd, "id"));
    const ctx: Ctx = { ...parent, scope: id ?? parent.scope };
    this.log(ctx, `${cmd.emoji} ${titleOf(cmd)}`);
    return this.nested(ctx, () => this.steps(this.ws.children(cmd), ctx));
  }

  /** `➡️ @ID(arg: ...)`: rulează pașii unui fragment (sau ai unui agent). */
  private async call(node: Call, ctx: Ctx): Promise<Status> {
    // each: peste o listă din execuție (nu un tabel): o dată pe valoare, cu @ARGS::@ITEM
    const each = node.args?.find((a) => canonicalKey(a.key) === "each");
    // each: @TABEL sau each: @ENTITATE (tabelele din ea) se desfac ca la încărcare
    const tables =
      each !== undefined &&
      isRef(each.value) &&
      (this.ws.isTable(each.value.ref.at(-1)!) ||
        (each.value.ref.length === 1 &&
          this.ws.entities.has(each.value.ref[0]!) &&
          !this.ws.agents.has(each.value.ref[0]!)));
    if (each && !tables) {
      const list = this.evaluate(each.value, ctx);
      const items = Array.isArray(list)
        ? list
        : list === undefined || list === ""
          ? []
          : [list];
      const rest = (node.args ?? []).filter((a) => a !== each);
      this.log(
        ctx,
        `➡️ @${node.target.ref.join("::@")} pe fiecare din ${items.length}`,
      );
      let status: Status = "success";
      for (const item of items) {
        const value: Expr =
          typeof item === "string" &&
          (this.ws.entities.has(item) || this.ws.agents.has(item))
            ? { ref: [item] }
            : Array.isArray(item)
              ? item.join(", ")
              : item;
        const agent = isRef(value) && this.ws.agents.has(value.ref[0]!);
        const args = [
          ...rest,
          { key: "item", value },
          agent ? { key: "for", value } : { key: "key", value },
        ];
        if ((await this.call({ ...node, args }, ctx)) === "failure")
          status = "failure";
      }
      return status;
    }
    // ➡️ @X::@FAȚETA: o fațetă cu cod, din intrarea ei
    if (node.target.ref.length > 1 && !node.args?.length) {
      const [head = "", ...path] = node.target.ref;
      const owner = this.headOf(head, ctx);
      const found = this.ws.isTable(owner)
        ? undefined
        : this.member(owner, path, ctx);
      if (found?.cmd && this.ws.language.facet(found.cmd.emoji)?.file)
        return this.runFacet(found.cmd, found.owner, ctx);
    }
    const id = node.target.ref.at(-1)!;
    const entity = this.ws.entities.get(id);
    if (!entity) {
      this.log(ctx, `➡️ @${id} ✗ (nu există)`);
      return "failure";
    }
    const agent = this.ws.agentOf(entity.cmd);
    if (agent) return this.runAgent(agent, ctx);
    if (isTemplate(entity.cmd)) {
      this.log(ctx, `➡️ @${id}: e un model (template), nu rulează`);
      return "success";
    }
    // o fațetă cu schemă, chemată: atributele ei și argumentele apelului intră în @ARGS,
    // apoi rulează pașii schemei (sau, fără ei, un speech cu textul fațetei)
    const facet = this.ws.language.facet(entity.cmd.emoji);
    if (facet) return this.callFacet(node, entity, facet, ctx);
    // un program 📄: argumentele intră în context, scena rulează așa cum e scrisă
    if (entity.cmd.emoji === E.paper) {
      this.log(
        ctx,
        `➡️ @${id}${node.args?.length ? `(${node.args.map((a) => `${a.key}: ${shorten(printExpr(a.value), 40)}`).join(", ")})` : ""}`,
      );
      const bound = this.programArgs(
        entity.cmd,
        node.args ?? [],
        ctx,
        `@${id}`,
      );
      if (bound === "failure") return "failure";
      const where = ctx.run.where;
      ctx.run.where = titleOf(entity.cmd);
      const inner: Ctx = { ...ctx, ...(bound && { args: bound }) };
      try {
        return await this.nested(inner, () =>
          this.steps(this.ws.children(entity.cmd), inner),
        );
      } finally {
        ctx.run.where = where;
      }
    }
    // un rol 👤(actor: @AGENT, id: @ROL): agentul joacă aici. Pașii rolului rulează cu vocea
    // lui (logica rolului, nu tot agentul); un rol fără pași aduce în context rolul și fișa lui.
    const actor = this.ws.actorOf(entity.cmd);
    if (actor) {
      const roleSteps = this.ws
        .children(entity.cmd)
        .filter((n) => n.kind === "call" || n.step);
      // parametrii 📥 ai rolului: ➡️ @ROL(reply: "...") → @ARGS::@REPLY în pașii lui
      const bound = this.programArgs(
        entity.cmd,
        node.args ?? [],
        ctx,
        `@${id}`,
      );
      if (bound === "failure") return "failure";
      if (!roleSteps.length) {
        const sheet = this.ws.entities.get(actor.key);
        for (const e of [sheet, entity])
          if (e && !ctx.run.context.includes(e)) ctx.run.context.push(e);
        this.log(
          ctx,
          `➡️ @${id} → în context (rolul lui ${actor.name}, fără pași)`,
        );
        return "success";
      }
      const role: Ctx = {
        ...ctx,
        self: actor,
        scope: actor.key,
        role: {
          cmd: entity.cmd,
          where: entity.parent ? titleOf(entity.parent.cmd) : undefined,
        },
        ...(bound && { args: bound }),
      };
      this.log(role, `➡️ @${id}: 👤 ${actor.name} (rol)`);
      return this.nested(role, () =>
        this.steps(this.ws.children(entity.cmd), role),
      );
    }
    // un protocol (🧠 cu pași) cu parametri 📥: ca un program, argumentele intră în
    // @ARGS::@…, iar pașii rulează cu vocea celui care cheamă
    if (
      this.ws.isProtocol(entity.cmd) &&
      (node.args?.length || this.ws.paramsOf(entity.cmd).length)
    ) {
      this.log(
        ctx,
        `➡️ @${id}${node.args?.length ? `(${node.args.map((a) => `${a.key}: ${shorten(printExpr(a.value), 40)}`).join(", ")})` : ""}`,
      );
      const bound = this.programArgs(
        entity.cmd,
        node.args ?? [],
        ctx,
        `@${id}`,
      );
      if (bound === "failure") return "failure";
      const speaker = this.ws.speakerOf(id);
      const inner: Ctx = {
        ...ctx,
        ...(speaker && { self: speaker, scope: speaker.key }),
        ...(bound && { args: bound }),
      };
      return this.nested(inner, () =>
        this.steps(this.ws.children(entity.cmd), inner),
      );
    }
    // cunoștințe chemate (un 🧠 fără pași, o fișă): chemarea le aduce în context, ca un
    // RECALL. Un agent vorbește, un protocol sau un fragment rulează, o cunoaștere se știe.
    if (!node.args?.length && this.ws.recallsOnCall(entity.cmd)) {
      if (!ctx.run.context.includes(entity)) ctx.run.context.push(entity);
      this.log(ctx, `➡️ @${id} → în context (cunoștințe, fără pași)`);
      return "success";
    }
    // cu argumente: o copie a fragmentului, cu @ARGS::@NUME înlocuit
    let body = this.ws.children(entity.cmd);
    if (node.args) {
      const problems: string[] = [];
      body = this.ws.instantiate(node, problems);
      this.log(
        ctx,
        `➡️ @${id}(${node.args.map((a) => `${a.key}: ${shorten(printExpr(a.value), 40)}`).join(", ")})`,
      );
      for (const p of problems) this.log(ctx, `⚠ ${p}`);
      if (problems.length) return "failure";
    } else this.log(ctx, `➡️ @${id}`);
    // un fragment din corpul (sau rolul) unui agent vorbește cu vocea lui, de oriunde e chemat
    const speaker = this.ws.speakerOf(id);
    const inner: Ctx = speaker
      ? { ...ctx, self: speaker, scope: speaker.key }
      : ctx;
    // o scenă chemată din altă parte (de ex. din conversație) apare în jurnal cu numele ei
    const where = ctx.run.where;
    if (entity.cmd.emoji === E.paper) ctx.run.where = titleOf(entity.cmd);
    try {
      return await this.nested(inner, () => this.steps(body, inner));
    } finally {
      ctx.run.where = where;
    }
  }

  /**
   * `➡️ @FATETA(reply: "…")`: o fațetă cu schemă face ce spune schema ei. În `@ARGS` sunt
   * atributele fațetei (`@ARGS::@ROLE`) și argumentele apelului (`@ARGS::@REPLY`, din
   * `📥(call: true)`). Vorbește agentul care deține fațeta, altfel cel care cheamă.
   */
  private async callFacet(
    node: Call,
    entity: Entity,
    facet: FacetSchema,
    ctx: Ctx,
  ): Promise<Status> {
    const id = entity.id;
    const args = new Map<string, StateValue>();
    for (const a of entity.cmd.attrs ?? []) {
      const k = canonicalKey(a.key);
      if (k === "id") continue;
      const v = this.evaluate(a.value, ctx);
      if (v !== undefined) args.set(k, v);
    }
    for (const p of facet.callParams) {
      const given = node.args?.find((a) => canonicalKey(a.key) === p.name);
      if (given) {
        const v = this.evaluate(given.value, ctx);
        if (v !== undefined) args.set(p.name, v);
      } else if (p.required) {
        this.log(ctx, `⚠ @${id}: ${facet.name} cere la apel «${p.name}»`);
        return "failure";
      }
    }
    for (const a of node.args ?? [])
      if (!facet.callParams.some((p) => p.name === canonicalKey(a.key))) {
        this.log(
          ctx,
          `⚠ @${id}: ${facet.name} nu are parametrul de apel «${a.key}»`,
        );
        return "failure";
      }
    this.log(
      ctx,
      `➡️ @${id}${node.args?.length ? `(${node.args.map((a) => `${a.key}: ${shorten(printExpr(a.value), 40)}`).join(", ")})` : ""} · ${facet.display} ${facet.name}`,
    );
    const speaker = this.ws.speakerOf(id);
    const inner: Ctx = {
      ...ctx,
      ...(speaker && { self: speaker, scope: speaker.key }),
      args,
    };
    // fără pași în schemă: un speech către utilizator, cu textul fațetei și argumentele
    const steps: Node[] = facet.steps.length
      ? facet.steps
      : [
          {
            kind: "command",
            step: true,
            emoji: E.message,
            attrs: [
              { key: "type", value: "Reply" },
              { key: "to", value: { ref: ["USER"] } },
            ],
            body: [
              {
                kind: "command",
                step: false,
                emoji: E.note,
                data: [
                  facetText(entity.cmd, this.ws),
                  ...facet.callParams
                    .filter((p) => args.has(p.name))
                    .map((p) => ({ ref: ["ARGS", p.name.toUpperCase()] })),
                ],
              },
            ],
          },
        ];
    return this.nested(inner, () => this.steps(steps, inner));
  }

  /** `📌(set: "X", value: ...)`: schimbă o variabilă (implicit a entității curente). */
  private assign(
    cmd: Command,
    ctx: Ctx,
  ): { owner: string; key: string; value: StateValue } | null {
    const key = attrText(cmd, "set");
    const target = getAttr(cmd, "target");
    // o țintă în lanț (@X::@FAȚETA): starea fațetei, cu cheia X::FAȚETA
    const owner =
      target !== undefined && isRef(target) && target.ref.length > 1
        ? this.ownerOf(target.ref, ctx)
        : refId(target) === "PLAYER"
          ? this.player
          : (refId(target) ?? ctx.scope);
    if (!owner || !key) {
      if (target !== undefined && isRef(target) && !owner)
        this.log(
          ctx,
          `⚠ 📌 ${key}: @${target.ref.join("::@")} nu duce la o intrare sau o fațetă`,
        );
      return null;
    }
    const value = this.newValue(cmd, owner, key, ctx);
    if (value === undefined) return null;
    const type = attrText(cmd, "type");
    if (type && !fitsType(value, type))
      this.log(
        ctx,
        `⚠ 📌 ${key}: ${JSON.stringify(value)} nu e de tipul ${type}`,
      );
    this.setVar(owner, key, value);
    return { owner, key, value };
  }

  /**
   * Valoarea nouă a unei variabile: `value:`, datele unei liste, sau lista schimbată cu
   * `add:` / `remove:` / `clear:`. Fără valoare: implicitul tipului (fără tip, `true`).
   */
  private newValue(
    cmd: Command,
    owner: string,
    key: string,
    ctx: Ctx,
  ): StateValue | undefined {
    const add = getAttr(cmd, "add");
    const remove = getAttr(cmd, "remove");
    const clear = truthy(this.evaluate(getAttr(cmd, "clear") ?? false, ctx));
    if (add !== undefined || remove !== undefined || clear) {
      const current = this.state.get(owner)?.get(key);
      let list: StateValue[] = clear
        ? []
        : Array.isArray(current)
          ? [...current]
          : current === undefined || current === ""
            ? []
            : [current];
      if (remove !== undefined) {
        const gone = this.evaluate(remove, ctx);
        const out = Array.isArray(gone) ? gone : [gone];
        list = list.filter((x) => !out.some((y) => sameValue(x, y)));
      }
      if (add !== undefined) {
        const more = this.evaluate(add, ctx);
        if (more !== undefined)
          list.push(...(Array.isArray(more) ? more : [more]));
      }
      return list;
    }
    const type = attrText(cmd, "type");
    const value = getAttr(cmd, "value");
    if (value !== undefined) return this.evaluate(value, ctx) ?? "";
    if (type === "list")
      return (cmd.data ?? []).map((v) => this.evaluate(v, ctx) ?? "");
    if (type === "text") return "";
    if (type === "number") return 0;
    if (type === "bool") return false;
    if (type === "ref") return undefined;
    return true;
  }

  /** Înregistrează o schimbare de stare: în trace și ca moment al scenei. */
  private changed(
    ctx: Ctx,
    owner: string,
    key: string,
    value: StateValue,
    indent = "",
  ): void {
    this.log(ctx, `${indent}📌 ${owner}::${key} = ${JSON.stringify(value)}`);
    ctx.run.mechanics.push(
      `${this.nameOf(owner)} › ${key}: ${Array.isArray(value) ? value.map((v) => (typeof v === "string" ? this.nameOf(v) : String(v))).join(", ") : typeof value === "string" ? this.nameOf(value) : String(value)}`,
    );
    beat(ctx.run, { kind: "state", owner: this.nameOf(owner), key, value });
  }

  /** Numele unui agent sau titlul unei entități, după cheie. */
  private nameOf(key: string): string {
    // starea unei fațete: X::UTILITY → „Wade Gear › UTILITY”
    if (key.includes("::")) {
      const [head = "", ...rest] = key.split("::");
      return [this.nameOf(head), ...rest].join(" › ");
    }
    const entity = this.ws.entities.get(key);
    return (
      this.ws.agents.get(key)?.name ?? (entity ? titleOf(entity.cmd) : key)
    );
  }

  private setVar(owner: string, key: string, value: StateValue): void {
    let vars = this.state.get(owner);
    if (!vars) this.state.set(owner, (vars = new Map()));
    vars.set(key, value);
  }

  // ── Evenimente și reguli ──────────────────────────────────────────────

  /** `📡`: trimite evenimentul abonaților canalului (sau tuturor agenților). */
  private async emit(
    event: string,
    listener: string | undefined,
    ctx: Ctx,
    payload: Record<string, StateValue> = {},
    except?: Agent,
    /** `📡(max: N)`: rulează doar primii N agenți, după scorul `≈` al condiției. */
    max?: number,
  ): Promise<void> {
    const recipients = (
      listener ? this.subscribers(listener) : [...this.ws.agents.values()]
    ).filter((a) => a !== except);
    const data = { NAME: event, ...payload };
    // REPLY pleacă după fiecare mesaj către utilizator: e zgomot în scenă și în
    // trace, deci apare doar când cineva chiar îl ascultă, și nu schimbă evenimentul curent
    const automatic = event === REPLY_EVENT;
    // regulile scenelor ascultă evenimentele trimise tuturor (nu pe un canal)
    const scenes = listener
      ? []
      : this.sceneRules.filter(({ rule }) => eventOf(rule) === event);
    // cine chiar ascultă: agenții cu o regulă pentru eveniment, plus regulile scenelor
    const listening = recipients.filter((a) =>
      a.rules(this.ws).some((r) => eventOf(r) === event),
    );
    if (automatic && !scenes.length && !listening.length) return;
    const count = listening.length + scenes.length;
    const header = `${"  ".repeat(ctx.run.depth)}📡 ${event}${listener ? ` → @${listener}` : ""} (${
      listener
        ? recipients.length === 1
          ? "1 abonat"
          : `${recipients.length} abonați`
        : count === 1
          ? "1 ascultă"
          : `${count} ascultă`
    })`;
    // REPLY apare în trace doar dacă cineva chiar a reacționat (vezi react/select)
    const at = ctx.run.trace.length;
    if (!automatic) ctx.run.trace.push(header);
    const previous = ctx.run.lastEvent;
    if (!automatic) beat(ctx.run, { kind: "event", event });
    ctx.run.lastEvent = event;
    // toate ≈ ale celor care ascultă, într-un singur apel
    await this.prepare(
      [
        ...listening.flatMap((agent) =>
          agent
            .rules(this.ws)
            .filter((r) => eventOf(r) === event)
            .flatMap((r) =>
              ruleConditions(this.ws, r).map((expr) => ({
                expr,
                ctx: { ...ctx, self: agent, scope: agent.key, event: data },
              })),
            ),
        ),
        ...scenes.flatMap(({ rule, scope }) =>
          ruleConditions(this.ws, rule).map((expr) => ({
            expr,
            ctx: { ...ctx, self: null, scope, event: data },
          })),
        ),
      ],
      ctx,
    );
    const chosen =
      max === undefined || !Number.isFinite(max)
        ? listening
        : this.strongest(listening, event, max, { ...ctx, event: data });
    await this.nested(ctx, async () => {
      for (const agent of chosen) {
        for (const rule of agent.rules(this.ws)) {
          if (eventOf(rule) === event)
            await this.react(rule, {
              ...ctx,
              self: agent,
              scope: agent.key,
              event: data,
            });
        }
      }
      for (const { rule, scope } of scenes)
        await this.react(rule, { ...ctx, self: null, scope, event: data });
      return "success";
    });
    if (automatic) {
      ctx.run.lastEvent = previous;
      if (ctx.run.trace.length > at) ctx.run.trace.splice(at, 0, header);
    }
  }

  /**
   * `📡(max: N)`: dintre cei care ar reacționa (o condiție adevărată sau fără condiție),
   * primii N după cel mai bun scor `≈` (o condiție fără `≈` contează ca 1), în ordinea
   * încărcării la egalitate. Ceilalți nu se trezesc.
   */
  private strongest(
    listening: Agent[],
    event: string,
    max: number,
    ctx: Ctx,
  ): Agent[] {
    const ranked = listening
      .map((agent, i) => {
        const actx: Ctx = { ...ctx, self: agent, scope: agent.key };
        let best = -1;
        for (const rule of agent.rules(this.ws))
          if (eventOf(rule) === event)
            for (const condition of ruleConditions(this.ws, rule)) {
              if (
                condition !== undefined &&
                !truthy(this.evaluate(condition, actx))
              )
                continue;
              const scores = approxOf(condition).map(
                (e) => this.approx(e, actx)?.score ?? 0,
              );
              best = Math.max(best, scores.length ? Math.max(...scores) : 1);
            }
        return { agent, i, best };
      })
      .filter((r) => r.best >= 0)
      .sort((a, b) => b.best - a.best || a.i - b.i);
    const out = ranked.slice(max).map((r) => r.agent.name);
    if (out.length)
      this.log(ctx, `  doar primii ${max}; nu intră: ${out.join(", ")}`);
    const keep = new Set(ranked.slice(0, max).map((r) => r.agent));
    return listening.filter((a) => keep.has(a));
  }

  private subscribers(listener: string): Agent[] {
    const channel = this.ws.entities.get(listener);
    // un tabel în listă: agenții din cheile rândurilor lui
    return [
      ...new Set(
        (channel?.cmd.data ?? [])
          .flatMap((v) => {
            if (!isRef(v)) return [];
            const id = v.ref.at(-1)!;
            const table = this.ws.entities.get(id);
            return table && this.ws.isTable(id)
              ? this.ws.rowsOf(table.cmd).map((r) => r.key)
              : [id];
          })
          .map((id) => this.ws.agents.get(id))
          .filter((a): a is Agent => !!a),
      ),
    ];
  }

  /** O regulă: `⚓️` (condiția decide) sau `🔀` (prima ancoră potrivită). */
  private async react(rule: Command, ctx: Ctx): Promise<Status> {
    if (rule.emoji === E.select) {
      if (this.active.has(rule)) return "success";
      this.active.add(rule);
      try {
        return await this.select(rule, ctx);
      } finally {
        this.active.delete(rule);
      }
    }
    const condition = getAttr(rule, "condition");
    await this.prepare([{ expr: condition, ctx }], ctx);
    const who = ctx.self
      ? `${ctx.self.name} · `
      : ctx.scope
        ? `${this.nameOf(ctx.scope)} · `
        : "";
    const label = [
      attrText(rule, "event") && `event ${attrText(rule, "event")}`,
      condition !== undefined && printExpr(condition),
    ]
      .filter(Boolean)
      .join(", ");
    if (condition !== undefined && !truthy(this.evaluate(condition, ctx))) {
      if (!quiet(ctx))
        this.log(ctx, `⚓️ ${who}${label} ✗${this.approxNote(condition, ctx)}`);
      return "failure";
    }
    const why = this.blocked(rule, ctx);
    if (why) {
      if (!quiet(ctx))
        this.log(ctx, `⚓️ ${who}${label || "fără condiție"} ✗ ${why}`);
      return "failure";
    }
    if (this.active.has(rule)) {
      // o reacție care s-ar trezi din propriul efect (de ex. REPLY la propriul mesaj)
      this.log(ctx, `⚓️ ${who}${label}: rulează deja, nu o repet`);
      return "success";
    }
    this.log(
      ctx,
      `⚓️ ${who}${label || "fără condiție"} ✓${condition === undefined ? "" : this.approxNote(condition, ctx)}`,
    );
    this.mark(rule, ctx);
    if (this.debug)
      await this.pauseAt(rule, ctx, "rule", `⚓️ ${label || "fără condiție"}`);
    this.active.add(rule);
    try {
      return await this.nested(ctx, () =>
        this.steps(this.ws.children(rule), ctx),
      );
    } finally {
      this.active.delete(rule);
    }
  }

  /** `🔀`: verifică ancorele în ordine și o rulează pe prima potrivită. */
  /**
   * `🔀(cel_mai_potrivit: true)`: dintre ramurile adevărate o rulează pe cea cu cel mai
   * bun scor `≈`. O condiție fără `≈` (un `~`, un `has`) adevărată bate orice `≈`: e o
   * potrivire sigură. Ramura fără condiție rulează doar dacă nicio altă ramură nu e adevărată.
   */
  /**
   * `🔀`: un selector cu gărzi. Condiția alege ramura, iar ramura aleasă e definitivă;
   * modurile schimbă ordinea în care se încearcă ramurile adevărate:
   * - implicit: prima adevărată, în ordinea din corp;
   * - `best: true`: cea cu scorul cel mai bun (o potrivire exactă, adevărată fără ≈, bate
   *   orice ≈);
   * - `random: true`: una la întâmplare, cu zarul sesiunii (seed, deci reproductibil).
   * Ramura fără condiție („altfel”) vine ultima. Cu `fallthrough: true`, o ramură care
   * eșuează lasă loc următoarei, ca un Selector clasic dintr-un Behavior Tree.
   */
  private async select(cmd: Command, ctx: Ctx): Promise<Status> {
    const anchors = commandsOf(this.ws.children(cmd)).filter(
      (c) => c.emoji === E.anchor,
    );
    const who = ctx.self
      ? ` ${ctx.self.name}`
      : ctx.scope
        ? ` ${this.nameOf(ctx.scope)}`
        : "";
    const flag = (key: string) =>
      truthy(this.evaluate(getAttr(cmd, key) ?? false, ctx));
    const best = flag("best");
    const random = !best && flag("random");
    const fallthrough = flag("fallthrough");
    const conditionOf = (a: Command) => getAttr(a, "condition");
    const describe = (i: number) => {
      const condition = conditionOf(anchors[i]!);
      return `ramura ${i + 1}/${anchors.length} (${condition === undefined ? "altfel" : printExpr(condition)})${condition === undefined ? "" : this.approxNote(condition, ctx)}`;
    };
    const run = async (i: number, label: string): Promise<Status> => {
      this.log(ctx, `🔀${who}: ${label}${describe(i)}`);
      if (this.debug)
        await this.pauseAt(anchors[i]!, ctx, "branch", `🔀 ${describe(i)}`);
      return this.nested(ctx, () =>
        this.steps(this.ws.children(anchors[i]!), ctx),
      );
    };

    if (!best && !random) {
      // în ordine: la primul ≈, toate ≈ din ramurile rămase se judecă într-un singur apel
      for (const [i, anchor] of anchors.entries()) {
        const condition = conditionOf(anchor);
        if (approxOf(condition).length)
          await this.prepare(
            anchors.slice(i).map((a) => ({ expr: conditionOf(a), ctx })),
            ctx,
          );
        if (condition !== undefined && !truthy(this.evaluate(condition, ctx))) {
          const note = quiet(ctx) ? "" : this.approxNote(condition, ctx);
          if (note)
            this.log(
              ctx,
              `🔀${who}: ramura ${i + 1}/${anchors.length} ✗${note}`,
            );
          continue;
        }
        const why = this.blocked(anchor, ctx);
        if (why) {
          this.log(ctx, `🔀${who}: ramura ${i + 1}/${anchors.length} ✗ ${why}`);
          continue;
        }
        this.mark(anchor, ctx);
        const status = await run(i, "");
        if (status !== "failure" || !fallthrough) return status;
        this.log(ctx, `🔀${who}: ramura ${i + 1} a eșuat, încerc următoarea`);
      }
      if (!quiet(ctx)) this.log(ctx, `🔀${who}: nicio ramură potrivită`);
      return "failure";
    }

    // best / random: toate condițiile deodată, apoi ordinea ramurilor adevărate
    await this.prepare(
      anchors.map((a) => ({ expr: conditionOf(a), ctx })),
      ctx,
    );
    const candidates: { i: number; score: number }[] = [];
    for (const [i, anchor] of anchors.entries()) {
      const condition = conditionOf(anchor);
      if (condition === undefined || !truthy(this.evaluate(condition, ctx)))
        continue;
      // adevărată și fără ≈: o potrivire exactă (un ~, un has) bate orice scor ≈
      const exact = truthy(this.evaluate(condition, { ...ctx, exact: true }));
      const approx = approxOf(condition);
      const score =
        exact || !approx.length
          ? 2
          : Math.max(...approx.map((e) => this.approx(e, ctx)?.score ?? 0));
      candidates.push({ i, score });
    }
    if (best) candidates.sort((a, b) => b.score - a.score);
    else
      for (let k = candidates.length - 1; k > 0; k--) {
        const j = Math.floor(this.rng.next() * (k + 1));
        [candidates[k], candidates[j]] = [candidates[j]!, candidates[k]!];
      }
    const order = [
      ...candidates.map((c) => c.i),
      ...anchors.flatMap((a, i) => (conditionOf(a) === undefined ? [i] : [])),
    ];
    const label = best ? "cea mai potrivită, " : "la întâmplare, ";
    let first = true;
    for (const i of order) {
      const why = this.blocked(anchors[i]!, ctx);
      if (why) {
        this.log(ctx, `🔀${who}: ramura ${i + 1}/${anchors.length} ✗ ${why}`);
        continue;
      }
      this.mark(anchors[i]!, ctx);
      const status = await run(i, first ? label : "");
      first = false;
      if (status !== "failure" || !fallthrough) return status;
      this.log(ctx, `🔀${who}: ramura ${i + 1} a eșuat, încerc următoarea`);
    }
    if (!quiet(ctx)) this.log(ctx, `🔀${who}: nicio ramură potrivită`);
    return "failure";
  }

  /**
   * `🔁(until:|while:, max:)`: decoratorul Repeat. Pașii din corp rulează în ordine, de cel
   * mult `max:` ori: cu `while:`, cât timp condiția e adevărată (verificată înainte); cu
   * `until:`, până devine adevărată (verificată după). Un pas care eșuează oprește repetiția
   * cu eșec; `max:` atins fără ca `until:`/`while:` să se încheie e tot un eșec. Fără
   * condiție, `🔁(max: N)` rulează pașii de N ori.
   */
  private async repeat(cmd: Command, ctx: Ctx): Promise<Status> {
    const until = getAttr(cmd, "until");
    const whilst = getAttr(cmd, "while");
    const max = Number(this.evaluate(getAttr(cmd, "max") ?? 0, ctx));
    const holds = async (expr: Expr) => {
      await this.prepare([{ expr, ctx }], ctx);
      return truthy(this.evaluate(expr, ctx));
    };
    const body = this.ws.children(cmd);
    for (let i = 1; i <= max; i++) {
      if (whilst !== undefined && !(await holds(whilst))) {
        this.log(ctx, `🔁 while: ${printExpr(whilst)} e fals, după ${i - 1}`);
        return "success";
      }
      this.log(ctx, `🔁 tura ${i}/${max}`);
      if ((await this.nested(ctx, () => this.steps(body, ctx))) === "failure") {
        this.log(ctx, `🔁 tura ${i} a eșuat: mă opresc`);
        return "failure";
      }
      if (until !== undefined && (await holds(until))) {
        this.log(ctx, `🔁 until: ${printExpr(until)}, după ${i}`);
        return "success";
      }
    }
    if (until === undefined && whilst === undefined) return "success";
    this.log(ctx, `🔁 max: ${max} atins, fără să se încheie`);
    return "failure";
  }

  /**
   * Regulile doar cu `condition:` rulează când condiția devine adevărată.
   * Cât timp rămâne adevărată nu mai rulează; după ce devine falsă, se re-armează.
   */
  private async checkConditions(run: Run): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      let changed = true;
      for (let round = 0; changed; round++) {
        if (round > MAX_DEPTH) {
          run.trace.push(
            "⚠ regulile cu condiție se declanșează în buclă — opresc",
          );
          break;
        }
        changed = false;
        const rules = [
          ...[...this.ws.agents.values()].flatMap((agent) =>
            agent.rules(this.ws).map((rule) => ({
              rule,
              self: agent as Agent | null,
              scope: agent.key,
            })),
          ),
          ...this.sceneRules.map((r) => ({ ...r, self: null })),
        ];
        const conditional = rules.filter(
          ({ rule }) =>
            rule.emoji === E.anchor && attrText(rule, "event") === undefined,
        );
        await this.prepare(
          conditional.map(({ rule, self, scope }) => ({
            expr: getAttr(rule, "condition"),
            ctx: { run, self, scope },
          })),
          { run, self: null, scope: null },
        );
        for (const { rule, self, scope } of conditional) {
          const ctx: Ctx = { run, self, scope };
          const holds = truthy(this.evaluate(getAttr(rule, "condition")!, ctx));
          if (this.fired.has(rule)) {
            if (!holds) this.fired.delete(rule);
            continue;
          }
          if (!holds) continue;
          this.fired.add(rule);
          changed = true;
          await this.react(rule, ctx);
        }
      }
    } finally {
      this.checking = false;
    }
  }

  // ── Mesaje ────────────────────────────────────────────────────────────

  /**
   * `@ARGS::@NUME` din textul unui `💬` (📝, 📂), într-un program sau un rol chemat cu
   * argumente: valoarea lor. (Într-un fragment, argumentele sunt deja puse în text.)
   */
  private withArgs(cmd: Command, ctx: Ctx): Command {
    if (!ctx.args?.size || !cmd.body) return cmd;
    const bind = (v: Value): Value => {
      if (!isRef(v) || v.ref[0] !== "ARGS" || v.ref.length < 2) return v;
      const value = this.resolve(v.ref, ctx);
      return value === undefined
        ? v
        : Array.isArray(value)
          ? value.join(", ")
          : typeof value === "string" && this.ws.entities.has(value)
            ? { ref: [value] }
            : (value as Value);
    };
    return {
      ...cmd,
      body: cmd.body.map((n) =>
        n.kind === "command" && n.data ? { ...n, data: n.data.map(bind) } : n,
      ),
    };
  }

  /** `💬`: cu `📂` spune textul exact; fără, generează cu LLM-ul. */
  private async say(original: Command, ctx: Ctx): Promise<Status> {
    const cmd = this.withArgs(original, ctx);
    const agent = ctx.self;
    // o replică a utilizatorului, într-o scenă compilată: `💬(from: @USER, ...)`
    const from =
      agent?.name ?? (refId(getAttr(cmd, "from")) === "USER" ? USER_NAME : "—");
    const recipient = this.recipient(getAttr(cmd, "to"), ctx);
    const to = recipientName(recipient);
    const type = attrText(cmd, "type");
    const content = commandsOf(cmd.body ?? []).find(
      (c) => c.emoji === E.content,
    );

    // un bilet: către alt agent, nu se arată acum; destinatarul îl primește în Date.notes
    const toKey = refId(getAttr(cmd, "to"));
    const note =
      type === "Note" &&
      !!toKey &&
      toKey !== agent?.key &&
      this.ws.agents.has(toKey);
    const kind = note ? "bilet · " : "";
    // biletele primite de cel care vorbește acum (scrise în paralel: le așteaptă aici)
    const notes = note ? [] : await this.takeNotes(ctx.run, agent?.key);

    const produce = async (): Promise<{
      text: string;
      verses?: Verse[];
      song?: Song;
    } | null> => {
      let text: string;
      let verses: Verse[] | undefined;
      let song: Song | undefined;
      if (content) {
        text = (content.data ?? []).map((v) => show(v)).join("\n");
        this.log(ctx, `💬 ${from} → ${to} (${kind}📂 text fix)`);
      } else {
        if (!agent) {
          this.log(ctx, `💬 fără agent: nu am pentru cine genera`);
          return null;
        }
        const model = agent.model ?? this.defaultModel;
        // răspunde direct unui mesaj din consolă (nu reacționează la un eveniment)
        const direct = ctx.run.event === "INPUT" && !ctx.event;
        // un răspuns către utilizator primește jurnalul și fără RECALL @JOURNAL,
        // afară de `jurnal: false` (pe 💬 sau pe 👤)
        const journal =
          ctx.run.journalRecalled ??
          (recipient.kind === "user" && journalWanted(cmd, agent)
            ? JOURNAL_RECALL
            : 0);
        // biblioteca după sens (📄(semantic: true)): o dată pe rulare, după mesaj
        const library = this.ws.libraryOf(agent);
        if (library?.semantic && ctx.run.input) {
          ctx.run.libraries ??= new Set();
          if (!ctx.run.libraries.has(agent.key)) {
            ctx.run.libraries.add(agent.key);
            this.log(ctx, `  📚 biblioteca lui ${agent.name}, după sens`);
            await recallByMeaning(this.opContext(ctx), {
              query: ctx.run.input,
              from: library.paper.id,
              semantic: true,
            });
          }
        }
        // rolul, doar dacă e chiar al agentului care vorbește (un alt agent chemat din rol nu-l ia)
        const role =
          ctx.role && this.ws.actorOf(ctx.role.cmd)?.key === agent.key
            ? ctx.role
            : undefined;
        const prompt = buildPrompt({
          ws: this.ws,
          agent,
          message: cmd,
          to: recipient,
          ...(role && { role }),
          context: ctx.run.context,
          ...(ctx.run.labels && { labels: ctx.run.labels }),
          // o variabilă care ține un id (de ex. HOLDING = @NEX_AST_FAN) ajunge cu numele lui
          state: Object.fromEntries(
            Object.entries(this.stateOf(agent.key)).map(([k, v]) => [
              k,
              typeof v === "string" &&
              (this.ws.entities.has(v) || this.ws.agents.has(v))
                ? this.nameOf(v)
                : v,
            ]),
          ),
          ...(ctx.run.mechanics.length && {
            mechanics: [...ctx.run.mechanics],
          }),
          ...(recipient.kind === "user" &&
            this.player && {
              player: {
                id: this.player,
                name: this.speaker(),
              },
            }),
          ...(ctx.run.sceneRecalled && { scene: this.sceneData(ctx.run) }),
          ...(ctx.event && { event: this.eventData(ctx.event) }),
          ...((lines) => lines.length && { journal: lines })(
            this.recalled(ctx, journal)
              // jurnalul implicit nu repetă conversația din consolă cu agentul:
              // e deja în mesaje
              .filter(
                (j) =>
                  ctx.run.journalRecalled !== undefined ||
                  !(direct && this.inConversation(agent, j, ctx)),
              )
              .map((j) => `[${j.where}] ${j.text}`),
          ),
          ...((memory) => memory.length && { memory })(
            this.memories(
              agent,
              ctx,
              recipient.kind === "user" && direct,
              journal,
            ),
          ),
          ...((summary) => summary && { summary })(this.summaryFor(agent, ctx)),
          ...(notes.length && {
            notes: notes.map((n) => ({ from: n.from, text: n.text })),
          }),
        });
        const messages: ChatMessage[] = [
          { role: "system", content: prompt },
          // conversația din consolă contează doar când răspunde unui mesaj din consolă
          // doar din capitolul curent; ce s-a vorbit înainte vine prin amintiri
          ...(recipient.kind === "user" && direct
            ? agent.history
                .filter((m) => (m.chapter ?? 0) === ctx.run.chapter)
                .map(({ role, content }) => ({ role, content }))
            : []),
          {
            role: "user",
            content: direct
              ? ctx.run.input
              : `(Eveniment: ${ctx.run.lastEvent ?? ctx.run.event}${
                  // o reacție în timpul unui mesaj din consolă: agentul vede și mesajul
                  ctx.run.addressee
                    ? `; utilizatorul i-a scris lui ${ctx.run.addressee.name}: „${ctx.run.input}”`
                    : // un program pornit cu text (`/run @X text`): textul e mesajul
                      ctx.run.input
                      ? `; mesajul utilizatorului: „${ctx.run.input}”`
                      : ""
                }.) Scrie mesajul.`,
          },
        ];
        const temperature = agent.temperature;
        const t = temperature === undefined ? "" : ` · t=${temperature}`;
        this.log(ctx, `💬 ${from} → ${to} (${kind}LLM · ${model}${t})`);
        ctx.run.prompts.push({
          agent: from,
          model,
          ...(temperature !== undefined && { temperature }),
          messages,
        });
        if (this.debug)
          await this.pauseAt(
            original,
            ctx,
            "prompt",
            `💬 prompt pentru ${model} → ${to}`,
            ctx.run.depth + 1,
            messages,
          );
        text = await this.llm.complete({
          model,
          messages,
          purpose: note ? "bilet" : "agent",
          ...(temperature !== undefined && { temperature }),
        });
        if (attrText(cmd, "format") === "verses") {
          // strofele vin după replici: una pusă după o didascalie trece la replica dinainte
          verses = alignVerses(parseVerses(text), ctx.run.beats);
          if (!verses)
            this.log(
              ctx,
              `⚠ răspunsul nu are formatul de strofe: îl afișez ca text`,
            );
        }
      }
      if (attrText(cmd, "format") === "song") {
        song = parseSong(text, ctx.run.scene ?? type ?? "Cântec") ?? undefined;
        if (song) {
          await this.perform(song, ctx);
          text = songText(song);
        } else this.log(ctx, `⚠ răspunsul nu are versuri: îl afișez ca text`);
      }
      return { text, ...(verses && { verses }), ...(song && { song }) };
    };

    if (note) {
      const text = produce().then(
        (r) => r?.text ?? "",
        (err: Error) => {
          this.log(
            ctx,
            `⚠ biletul lui ${from} n-a putut fi scris: ${err.message}`,
          );
          return `(biletul n-a putut fi scris: ${err.message})`;
        },
      );
      ctx.run.notes.push({
        from,
        to: toKey,
        toName: to,
        generated: !content,
        text,
      });
      if (agent) ctx.run.cast.add(agent.key);
      ctx.run.cast.add(toKey);
      return "success";
    }
    const produced = await produce();
    if (!produced) return "failure";
    const { text, verses, song } = produced;
    ctx.run.messages.push({
      from,
      to,
      ...(type && { type }),
      text,
      generated: !content,
      ...(verses && { verses }),
      ...(song && { song }),
    });
    // în distribuție intră după ce au vorbit: cine scrie musicalul nu se vede pe sine
    if (agent) ctx.run.cast.add(agent.key);
    const toId = refId(getAttr(cmd, "to"));
    if (toId && this.ws.agents.has(toId)) ctx.run.cast.add(toId);
    const tone = toneOf(cmd);
    beat(ctx.run, {
      kind: "line",
      from,
      to,
      ...(type && { type }),
      ...(tone && { tone }),
      text,
    });
    // biletele primite apar după răspunsul celui care le-a primit
    this.deliver(ctx.run, notes);
    // ce i se spune utilizatorului aude toată lumea din consolă (în afară de cel care vorbește)
    if (agent && recipient.kind === "user")
      await this.emit(
        REPLY_EVENT,
        undefined,
        ctx,
        {
          FROM: agent.key,
          TEXT: text,
          ...(type && { TYPE: type }),
          // la ce a răspuns: întrebarea din consolă și cui i-a fost scrisă
          ...(ctx.run.addressee && {
            INPUT: ctx.run.input,
            ADDRESSEE: ctx.run.addressee.key,
          }),
        },
        agent,
      );
    // o replică schimbă jurnalul: regulile cu `@JOURNAL has ...` pot deveni adevărate
    await this.checkConditions(ctx.run);
    return "success";
  }

  /** Biletele pentru un agent: le așteaptă (se scriu în paralel) și le scoate din coadă. */
  private async takeNotes(
    run: Run,
    key: string | undefined,
  ): Promise<DeliveredNote[]> {
    if (!key) return [];
    const mine = run.notes.filter((n) => n.to === key);
    if (!mine.length) return [];
    run.notes = run.notes.filter((n) => n.to !== key);
    return Promise.all(mine.map(async (n) => ({ ...n, text: await n.text })));
  }

  /** Biletele livrate: în conversație (după răspunsul destinatarului) și în jurnal. */
  private deliver(run: Run, notes: DeliveredNote[]): void {
    for (const n of notes) {
      run.messages.push({
        from: n.from,
        to: n.toName,
        type: "Note",
        text: n.text,
        generated: n.generated,
      });
      beat(run, {
        kind: "line",
        from: n.from,
        to: n.toName,
        type: "Note",
        text: n.text,
      });
    }
  }

  /** La final: biletele pe care nu le-a cerut nimeni apar și ele. */
  private async finish(status: Status, run: Run): Promise<RunResult> {
    while (run.notes.length)
      this.deliver(run, await this.takeNotes(run, run.notes[0]!.to));
    return result(status, run);
  }

  /**
   * Amintiri: ce s-a întâmplat înainte (în sesiune sau într-una reluată) despre ce
   * pomenește mesajul din consolă. Le primește doar un agent care a fost de față,
   * adică apare în jurnal; altfel n-ar avea de unde ști.
   */
  private memories(
    agent: Agent,
    ctx: Ctx,
    withHistory = false,
    journal = ctx.run.journalRecalled ?? 0,
  ): string[] {
    if (!ctx.run.input) return [];
    const topics = new Set(this.ws.glossary.match(ctx.run.input));
    if (!topics.size) return [];
    const involves = (j: JournalEntry) => this.involves(agent, j);
    const present = this.wasPresent(agent, ctx);
    if (!present) return [];
    // ce e deja în Date.journal nu se repetă
    const recalled = new Set(this.recalled(ctx, journal));
    // nici conversația din consolă cu agentul, din capitolul curent: e deja în mesaje
    const inHistory = (j: JournalEntry) =>
      withHistory && this.inConversation(agent, j, ctx);
    // relevanța, nu vechimea: întâi intrările care ating mai multe teme din mesaj; o temă
    // care e doar numele unui agent cântărește mai puțin decât un concept (altfel „Wade”
    // ar aduce orice a spus Deadpool); ce a trăit agentul (a vorbit sau i s-a vorbit)
    // bate ce a auzit; o replică bate o schimbare de stare
    const aboutConcept = [...topics].some((id) => !this.ws.agents.has(id));
    const scored = this.journal
      .map((j, index) => {
        if (ctx.run.written.has(j) || recalled.has(j) || inHistory(j))
          return null;
        const hits = this.ws.glossary
          .match(`${j.where} ${j.text}`)
          .filter((id) => topics.has(id));
        if (!hits.length) return null;
        const concepts = hits.filter((id) => !this.ws.agents.has(id)).length;
        // mesajul pomenește un concept: o potrivire doar pe numele cuiva e zgomot
        if (aboutConcept && !concepts) return null;
        const line = / → /.test(j.text) ? 1 : 0;
        return {
          j,
          index,
          score:
            concepts * 4 +
            (hits.length - concepts) * 2 +
            (involves(j) ? 3 : 0) +
            line,
        };
      })
      .filter(
        (x): x is { j: JournalEntry; index: number; score: number } => !!x,
      );
    return scored
      .sort((a, b) => b.score - a.score || b.index - a.index)
      .slice(0, MEMORY_MAX)
      .sort((a, b) => a.index - b.index)
      .map(({ j }) => {
        // dintr-un alt capitol: agentul știe că e ceva de atunci, nu de acum
        const other = (j.chapter ?? 0) !== ctx.run.chapter;
        const title = this.chapters[j.chapter ?? 0]?.title;
        return `[${other && title ? `${title} · ` : ""}${j.where}] ${j.text}`;
      });
  }

  /** O intrare din conversația din consolă cu agentul, în capitolul curent. */
  private inConversation(agent: Agent, j: JournalEntry, ctx: Ctx): boolean {
    return (
      (j.chapter ?? 0) === ctx.run.chapter &&
      j.where === "consolă" &&
      ([USER_NAME, ...[...this.ws.players.values()].map((p) => p.name)].some(
        (who) => j.text.startsWith(`${who} → ${agent.name}: `),
      ) ||
        j.text.startsWith(`${agent.name} → ${USER_NAME}`))
    );
  }

  /** `RECALL @JOURNAL`: ultimele intrări din capitolul curent. */
  private recalled(ctx: Ctx, n = ctx.run.journalRecalled ?? 0): JournalEntry[] {
    return n ? this.chapterJournal(ctx.run.chapter).slice(-n) : [];
  }

  /**
   * Rezumatele capitolelor la care agentul a fost de față (cel curent și cel mult
   * SUMMARY_CHAPTERS de dinainte). Un capitol fără intrări rămase în jurnal (ieșite
   * când s-a umplut) se socotește trăit: nu se mai poate ști.
   */
  private summaryFor(agent: Agent, ctx: Ctx): string | undefined {
    const parts = this.chapters
      .map((c, i) => ({ c, i }))
      .filter(({ c, i }) => {
        if (!c.summary) return false;
        const entries = this.chapterJournal(i).filter(
          (j) => !ctx.run.written.has(j),
        );
        return (
          entries.length === 0 || entries.some((j) => this.involves(agent, j))
        );
      })
      .slice(-(SUMMARY_CHAPTERS + 1));
    if (!parts.length) return undefined;
    if (parts.length === 1 && parts[0]!.i === ctx.run.chapter)
      return parts[0]!.c.summary;
    return parts
      .map(({ c, i }) =>
        i === ctx.run.chapter
          ? `Capitolul acesta („${c.title}”):\n${c.summary}`
          : `Capitolul „${c.title}”:\n${c.summary}`,
      )
      .join("\n\n");
  }

  /** O intrare din jurnal în care agentul a vorbit sau i s-a vorbit (sau i s-a schimbat starea). */
  private involves(agent: Agent, j: JournalEntry): boolean {
    return agent.names.some(
      (n) =>
        j.text.startsWith(`${n} `) ||
        j.text.startsWith(`${n}:`) ||
        j.text.includes(`→ ${n}`),
    );
  }

  /** A fost de față înainte de rularea asta (apare în jurnal)? */
  private wasPresent(agent: Agent, ctx: Ctx): boolean {
    return this.journal.some(
      (j) => !ctx.run.written.has(j) && this.involves(agent, j),
    );
  }

  /** Evenimentul pentru LLM: chei mici, iar `from` devine numele agentului. */
  private eventData(
    event: Record<string, StateValue>,
  ): Record<string, StateValue> {
    return Object.fromEntries(
      Object.entries(event).map(([k, v]) => [
        k.toLowerCase(),
        (k === "FROM" || k === "ADDRESSEE") && typeof v === "string"
          ? this.nameOf(v)
          : v,
      ]),
    );
  }

  /** Scena de până acum, pentru prompt: momentele și identitatea personajelor. */
  private sceneData(run: Run): SceneData {
    const cast = [...run.cast]
      .map((key) => this.ws.agents.get(key))
      .filter((a): a is Agent => !!a);
    // 🎵 are secțiunea lui: un refren pierdut printre trăsături nu mai e refren
    const music = cast.flatMap((a) =>
      a
        .declarations(this.ws)
        .filter((c) => c.emoji === E.music)
        .map((c) => ({
          by: a.name,
          ...(attrText(c, "part") && { part: attrText(c, "part") }),
          lines: (c.data ?? []).map((v) => show(v)),
        })),
    );
    return {
      title: run.scene ?? run.event,
      beats: run.beats,
      cast: cast.map((a) => ({
        name: a.name,
        identity: identityLines(this.ws, a, true).filter(
          (l) => !l.startsWith("Muzică"),
        ),
      })),
      ...(music.length && { music }),
    };
  }

  private recipient(to: Expr | undefined, ctx: Ctx): Recipient {
    const id = refId(to);
    if (!id || id === "USER" || id === "PLAYER" || this.ws.players.has(id))
      return { kind: "user" };
    if (id === "GLOBAL") return { kind: "global" };
    if (id === "SELF" || id === ctx.self?.key) return { kind: "self" };
    const agent = this.ws.agents.get(id);
    const entity = this.ws.entities.get(id);
    return {
      kind: "other",
      name: agent?.name ?? (entity ? titleOf(entity.cmd) : id),
    };
  }

  // ── Operații ──────────────────────────────────────────────────────────

  /** `🧬(op: "NUME", ...)`: un handler încorporat sau `ops/<nume>.ts` din workspace. */
  private async op(cmd: Command, ctx: Ctx): Promise<Status> {
    const name = (attrText(cmd, "op") ?? "").toUpperCase();
    const args: Record<string, StateValue> = {};
    for (const a of cmd.attrs ?? []) {
      const k = canonicalKey(a.key);
      if (k === "op") continue;
      const v = this.evaluate(a.value, ctx);
      if (v !== undefined) args[k] = v;
    }
    const own = this.ws.language.ops.get(name);
    const handler =
      ops.get(name) ??
      (own?.file
        ? (this.ws.modules.hooks(own.file, attrText(own.cmd, "op") ?? name)
            ?.run as OpHandler | undefined)
        : undefined) ??
      (await this.loadOp(name, ctx));
    if (!handler) {
      this.log(ctx, `🧬 ${name} (fără handler: pas narativ)`);
      return "success";
    }
    // din cod vine orice: doar "failure" și false sunt eșec (api.ts, StepResult)
    const out: unknown = await handler(this.opContext(ctx, cmd), args);
    const status: Status =
      out === false || out === "failure" ? "failure" : "success";
    // `optional: true`: un pas care n-a găsit nimic nu oprește ramura
    const optional = truthy(args.optional) && status === "failure";
    // un lanț (`@X::@Y`) se arată ca atare, nu valoarea la care duce
    const raw = getAttr(cmd, "target");
    const target =
      isRef(raw) && raw.ref.length > 1
        ? ` @${raw.ref.join("::@")}`
        : args.target
          ? ` @${args.target}`
          : "";
    this.log(
      ctx,
      `🧬 ${name}${target} ${mark(status)}${optional ? " (opțional, merg mai departe)" : ""}`,
    );
    return optional ? "success" : status;
  }

  /** `RECALL @X::@CÂMP`: în context intră doar membrul, cu titlul intrării în față. */
  private recallMember(ref: string[], ctx: Ctx): boolean {
    const [head = "", ...path] = ref;
    const owner = this.headOf(head, ctx);
    const base =
      this.ws.entities.get(owner) ??
      (this.ws.agents.get(owner) && {
        id: owner,
        cmd: this.ws.agents.get(owner)!.cmd,
        file: this.ws.agents.get(owner)!.file,
        parent: null,
      });
    if (!base || !path.length) return false;
    const found = this.ws.isTable(owner)
      ? { value: this.lookup(owner, path, ctx) }
      : this.member(owner, path, ctx);
    if (!found || found.value === undefined) return false;
    const id = ref.join("::");
    if (ctx.run.context.some((e) => e.id === id)) return true;
    // un copil fără id (`@CONST::@FUNDAMENTAL_LAWS`): intrarea întreagă, ca una cu id
    if (found.cmd && found.found?.kind === "child" && !getId(found.cmd)) {
      const content = this.ws.contentOf(found.cmd);
      ctx.run.context.push({
        id,
        cmd: found.cmd,
        file: base.file,
        parent: base,
        ...(content && {
          content: content.text,
          contentFile: content.file,
          contentLine: content.line,
          ...(content.section && { contentSection: content.section }),
        }),
      });
      return true;
    }
    const title = [titleOf(base.cmd), ...path].join(" › ");
    // starea unei fațete (câmpurile din schema ei), după descriere
    const vars =
      found.cmd && found.owner ? this.state.get(found.owner) : undefined;
    const state = vars?.size
      ? ` (${[...vars].map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : String(v)}`).join("; ")})`
      : "";
    const body = found.cmd
      ? (facetText(found.cmd, this.ws) || String(found.value)) + state
      : Array.isArray(found.value)
        ? found.value.join(", ")
        : String(found.value);
    ctx.run.context.push({
      id,
      cmd: {
        kind: "command",
        step: false,
        emoji: base.cmd.emoji,
        attrs: [{ key: "concept", value: title }],
      },
      file: base.file,
      parent: base,
      content: `${path.at(-1)}: ${body}`,
    });
    return true;
  }

  private opContext(ctx: Ctx, cmd?: Command): OpContext {
    return {
      self: ctx.scope,
      workspace: this.ws,
      input: ctx.run.input,
      expr: (key) => (cmd ? getAttr(cmd, key) : undefined),
      recallMember: (ref) => this.recallMember(ref, ctx),
      recent: (n) =>
        this.chapterJournal(ctx.run.chapter)
          .slice(-n)
          .map((j) => `[${j.where}] ${j.text}`),
      get: (key, owner) => this.state.get(owner ?? ctx.scope ?? "")?.get(key),
      set: async (key, value, owner) => {
        const o = owner ?? ctx.scope;
        if (!o) return;
        this.setVar(o, key, value);
        this.changed(ctx, o, key, value, "  ");
        await this.checkConditions(ctx.run);
      },
      recall: (id, limit, label) => {
        if (id.replace(/^@/, "") === "SCENE") {
          ctx.run.sceneRecalled = true;
          return true;
        }
        if (id.replace(/^@/, "") === "JOURNAL") {
          ctx.run.journalRecalled = limit ?? JOURNAL_RECALL;
          return true;
        }
        const entity = this.ws.entities.get(id.replace(/^@/, ""));
        if (!entity) return false;
        if (!ctx.run.context.includes(entity)) ctx.run.context.push(entity);
        if (label) (ctx.run.labels ??= new Map()).set(entity.id, label);
        return true;
      },
      find: (text, scope) =>
        this.ws.mentioned(text, scope?.replace(/^@/, "")).map((e) => e.id),
      judge: (text, descriptions, mode) =>
        this.judge(text, descriptions, ctx, mode),
      emit: (event, listener, payload) =>
        this.emit(event, listener, ctx, upper(payload)),
      ask: async (event, listener, payload) => {
        const before = new Set(ctx.run.notes);
        await this.emit(event, listener, ctx, upper(payload));
        const mine = ctx.run.notes.filter((n) => !before.has(n));
        ctx.run.notes = ctx.run.notes.filter((n) => before.has(n));
        return Promise.all(
          mine.map(async (n) => ({ from: n.from, text: await n.text })),
        );
      },
      say: (text) => {
        const from = this.opSpeaker(ctx);
        const to = recipientName({ kind: "user" });
        ctx.run.messages.push({ from, to, text, generated: false });
        beat(ctx.run, { kind: "line", from, to, text });
      },
      llm: this.llm,
      model: ctx.self?.model ?? this.defaultModel,
      log: (text) => this.log(ctx, `  ${text}`),
      turn: this.turn,
      roll: (notation, label) => this.throwDice(notation, [], label, ctx),
      die: (sides) => this.rng.die(sides),
      facet: (ref) => {
        const [head = "", ...path] = ref.replace(/^@/, "").split(/::@?/);
        const owner = this.headOf(head, ctx);
        const found = path.length ? this.member(owner, path, ctx) : undefined;
        return found?.cmd && found.found?.kind === "facet"
          ? this.facetHandle(found.cmd, found.owner, ctx)
          : undefined;
      },
      mechanic: (text) => {
        ctx.run.mechanics.push(text);
        this.log(ctx, `  ${text}`);
      },
    };
  }

  /** Cine „spune” mesajul unei operații: agentul, altfel 📄-ul în care rulează. */
  private opSpeaker(ctx: Ctx): string {
    if (ctx.self) return ctx.self.name;
    const entity = ctx.scope ? this.ws.entities.get(ctx.scope) : undefined;
    return entity ? titleOf(entity.cmd) : (ctx.run.scene ?? "—");
  }

  private async loadOp(name: string, ctx: Ctx): Promise<OpHandler | null> {
    const file = join(this.ws.root, "ops", `${name.toLowerCase()}.ts`);
    if (!existsSync(file)) return null;
    const key = `${file}?v=${statSync(file).mtimeMs}`;
    if (!this.opCache.has(key)) {
      try {
        const mod = (await import(
          `${pathToFileURL(file).href}?v=${statSync(file).mtimeMs}`
        )) as { default?: unknown };
        this.opCache.set(
          key,
          typeof mod.default === "function" ? (mod.default as OpHandler) : null,
        );
        if (typeof mod.default !== "function")
          this.log(ctx, `⚠ ${this.ws.rel(file)} nu exportă o funcție default`);
      } catch (err) {
        this.log(ctx, `⚠ ${this.ws.rel(file)}: ${(err as Error).message}`);
        this.opCache.set(key, null);
      }
    }
    return this.opCache.get(key) ?? null;
  }

  // ── Expresii ──────────────────────────────────────────────────────────

  evaluate(e: Expr, ctx: Ctx): StateValue | undefined {
    if (typeof e !== "object") return e;
    if (isRef(e)) return this.resolve(e.ref, ctx);
    switch (e.op) {
      case "and":
        return e.args.every((a) => truthy(this.evaluate(a, ctx)));
      case "or":
        return e.args.some((a) => truthy(this.evaluate(a, ctx)));
      case "not":
        return !truthy(this.evaluate(e.arg, ctx));
      case "call":
        return this.callFunction(e.name, e.args, ctx);
      case "+":
      case "-":
      case "*":
      case "/":
        return this.arith(
          e.op,
          this.evaluate(e.left, ctx),
          this.evaluate(e.right, ctx),
          ctx,
        );
    }
    const left = this.side(e.left, ctx);
    if (e.op === "≈")
      return !ctx.exact && (this.approx(e, ctx)?.score ?? 0) >= MATCH_THRESHOLD;
    if (e.op === "has" && Array.isArray(left)) {
      // o listă: conține valoarea (o referință se compară după id)
      const item = this.evaluate(e.right, ctx);
      return left.some((x) => sameValue(x, item));
    }
    if (e.op === "has") {
      // @X: textul menționează intrarea X sau ceva din ea (pentru un habitat: orice intrare).
      // Referința se evaluează întâi, ca @HABITAT să devină id-ul habitatului activ.
      const target = isRef(e.right) ? this.evaluate(e.right, ctx) : undefined;
      if (isRef(e.right) && target === undefined) return false;
      if (typeof target === "string" && this.ws.entities.has(target))
        return this.ws.mentioned(String(left ?? ""), target).length > 0;
      return normalize(String(left ?? "")).includes(
        normalize(String(this.evaluate(e.right, ctx) ?? "")),
      );
    }
    const right = this.evaluate(e.right, ctx);
    switch (e.op) {
      case "~":
        try {
          return new RegExp(String(right ?? ""), "iu").test(String(left ?? ""));
        } catch {
          this.log(ctx, `⚠ expresie regulată invalidă: ${String(right)}`);
          return false;
        }
      case "==":
        return equal(left, right);
      case "!=":
        return !equal(left, right);
      case ">":
        return Number(left) > Number(right);
      case "<":
        return Number(left) < Number(right);
      case ">=":
        return Number(left) >= Number(right);
      case "<=":
        return Number(left) <= Number(right);
    }
  }

  /** `+ - * /`: pe numere; `+` cu un text (sau o listă) lipește. */
  private arith(
    op: "+" | "-" | "*" | "/",
    l: StateValue | undefined,
    r: StateValue | undefined,
    ctx: Ctx,
  ): StateValue | undefined {
    const num = (v: StateValue | undefined): number | undefined =>
      v === undefined || v === ""
        ? 0
        : typeof v === "number"
          ? v
          : typeof v === "boolean"
            ? Number(v)
            : typeof v === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(v)
              ? Number(v)
              : undefined;
    const a = num(l);
    const b = num(r);
    if (op === "+") {
      if (Array.isArray(l) || Array.isArray(r))
        return [
          ...(Array.isArray(l) ? l : l === undefined ? [] : [l]),
          ...(Array.isArray(r) ? r : r === undefined ? [] : [r]),
        ];
      if (a === undefined || b === undefined)
        return `${l === undefined ? "" : typeof l === "string" && (this.ws.entities.has(l) || this.ws.agents.has(l)) ? this.nameOf(l) : String(l)}${r === undefined ? "" : typeof r === "string" && (this.ws.entities.has(r) || this.ws.agents.has(r)) ? this.nameOf(r) : String(r)}`;
      return a + b;
    }
    if (a === undefined || b === undefined) {
      this.log(
        ctx,
        `⚠ ${JSON.stringify(l)} ${op} ${JSON.stringify(r)}: nu sunt numere`,
      );
      return undefined;
    }
    if (op === "-") return a - b;
    if (op === "*") return a * b;
    if (b === 0) {
      this.log(ctx, `⚠ împărțire la 0`);
      return 0;
    }
    return a / b;
  }

  /** `nume(arg, ...)`: o funcție a limbajului, un zar sau o funcție din workspace. */
  private callFunction(
    name: string,
    args: Expr[],
    ctx: Ctx,
  ): StateValue | undefined {
    const spec = this.ws.language.func(name);
    if (!spec) {
      this.log(ctx, `⚠ ${name}(): nu e o funcție cunoscută`);
      return undefined;
    }
    const values = args.map((a) => this.evaluate(a, ctx));
    const nums = values
      .flatMap((v) => (Array.isArray(v) ? v : [v]))
      .map(Number)
      .filter((n) => !Number.isNaN(n));
    if (spec.file) return this.callCode(spec, values, ctx);
    if (spec.kind === "dice" && spec.dice?.roll) {
      const n = spec.params.length;
      const notation = withParams(spec.dice.roll, spec.params, (_, i) =>
        Number(values[i] ?? 0),
      );
      const label = values[n];
      return this.throwDice(
        notation,
        spec.dice.rules,
        label === undefined ? spec.name : String(label),
        ctx,
      );
    }
    switch (spec.name) {
      case "roll": {
        const label = values[1];
        return this.throwDice(
          String(values[0] ?? ""),
          [],
          label === undefined ? undefined : String(label),
          ctx,
        );
      }
      case "min":
        return nums.length ? Math.min(...nums) : undefined;
      case "max":
        return nums.length ? Math.max(...nums) : undefined;
      case "floor":
        return Math.floor(Number(values[0] ?? 0));
      case "count":
        return Array.isArray(values[0])
          ? values[0].length
          : values[0] === undefined || values[0] === ""
            ? 0
            : 1;
      case "random": {
        const list = Array.isArray(values[0]) ? values[0] : [];
        return list.length
          ? list[Math.floor(this.rng.next() * list.length)]
          : undefined;
      }
    }
    this.log(ctx, `⚠ ${name}(): funcția nu are încă implementare`);
    return undefined;
  }

  /**
   * O funcție sau un zar din codul workspace-ului. În expresii, funcția e sincronă; un
   * zar primește `ctx.die(fețe)` și întoarce un număr sau `{ total, faces, tags }`.
   */
  private callCode(
    spec: FunctionSpec,
    values: (StateValue | undefined)[],
    ctx: Ctx,
  ): StateValue | undefined {
    const file = spec.file!;
    const run = this.ws.modules.hooks(file, spec.name)?.run;
    if (!run) {
      const error = this.ws.modules.errors.get(file);
      this.log(
        ctx,
        `⚠ ${spec.name}(): ${this.ws.rel(file)} nu are exportul (sau nu s-a încărcat${error ? `: ${error}` : ""})`,
      );
      return undefined;
    }
    const faces: number[] = [];
    const api = {
      ...this.opContext(ctx),
      die: (sides: number) => {
        const f = this.rng.die(sides);
        faces.push(f);
        return f;
      },
    };
    let out: unknown;
    try {
      out = run(api, ...values);
    } catch (err) {
      this.log(ctx, `⚠ ${spec.name}(): ${(err as Error).message}`);
      return undefined;
    }
    if (out instanceof Promise) {
      this.log(
        ctx,
        `⚠ ${spec.name}() e async; într-o expresie, funcția trebuie să întoarcă direct valoarea`,
      );
      return undefined;
    }
    if (spec.kind !== "dice") return toState(out);
    const r =
      typeof out === "number"
        ? { total: out }
        : (out as { total?: number; faces?: number[]; tags?: string[] });
    if (typeof r?.total !== "number") {
      this.log(ctx, `⚠ ${spec.name}(): un zar întoarce un număr sau { total }`);
      return undefined;
    }
    const label = values[spec.params.length];
    const name = label === undefined ? spec.name : String(label);
    const shown = r.faces ?? faces;
    const tags = r.tags ?? [];
    return this.recordRoll(
      {
        notation: spec.name,
        total: r.total,
        faces: shown,
        tags,
        label: name,
        text: `${name}: ${shown.join(", ")}${tags.length ? ` (${tags.join(", ")})` : ""} = ${r.total}`,
      },
      ctx,
    );
  }

  /** O aruncare: în trace, în jurnal și în faptele pentru LLM (`@ROLL` o ține minte). */

  private throwDice(
    notation: string,
    rules: readonly DiceRule[],
    label: string | undefined,
    ctx: Ctx,
  ): number | undefined {
    let r: DiceResult;
    try {
      r = roll(this.rng, notation, rules, label);
    } catch (err) {
      this.log(ctx, `⚠ zaruri: ${(err as Error).message}`);
      return undefined;
    }
    return this.recordRoll(r, ctx);
  }

  private recordRoll(r: DiceResult, ctx: Ctx): number {
    this.lastRoll = r;
    this.log(
      ctx,
      `🎲 ${r.text}${r.tags.length ? ` [${r.tags.join(", ")}]` : ""}`,
    );
    ctx.run.mechanics.push(`🎲 ${r.text}`);
    record(ctx.run, `🎲 ${r.text}`);
    return r.total;
  }

  /** O fațetă, cum o primește codul ei: atributele, datele și starea ei. */
  private facetHandle(
    cmd: Command,
    owner: string | undefined,
    ctx: Ctx,
  ): FacetHandle {
    const schema = this.ws.language.facet(cmd.emoji);
    const args: Record<string, StateValue> = {};
    for (const a of cmd.attrs ?? []) {
      const v = this.evaluate(a.value, ctx);
      if (v !== undefined) args[canonicalKey(a.key)] = v;
    }
    const field = (key: string) =>
      schema?.fields.find((f) => memberKey(f.name) === memberKey(key))?.name ??
      key;
    // fațetele cu schemă din corp, după numele schemei (camelCase), cu starea lor
    const facets: Record<string, FacetHandle> = {};
    for (const child of commandsOf(cmd.body ?? [])) {
      const own = this.ws.language.facet(child.emoji);
      const key = own && camelName(own.name);
      if (!key || key in facets) continue;
      const name = facetName(child, this.ws.language);
      facets[key] = this.facetHandle(
        child,
        owner && name ? `${owner}::${name}` : undefined,
        ctx,
      );
    }
    return {
      name: facetName(cmd, this.ws.language) ?? "",
      emoji: cmd.emoji,
      args: args as AnyFacet["args"],
      data: (cmd.data ?? []).map((v) => this.evaluate(v, ctx) ?? ""),
      facets: facets as AnyFacet["facets"] as FacetHandle["facets"],
      owner,
      get: (key: string): StateValue | undefined =>
        owner ? this.state.get(owner)?.get(field(key)) : undefined,
      set: async (key: string, value: StateValue): Promise<void> => {
        if (!owner) return;
        this.setVar(owner, field(key), value);
        this.changed(ctx, owner, field(key), value, "  ");
        await this.checkConditions(ctx.run);
      },
    };
  }

  /** `➡️ @X::@FAȚETA` sau `➡️ 🩺(...)`: codul fațetei, cu fațeta și starea ei. */
  private async runFacet(
    cmd: Command,
    owner: string | undefined,
    ctx: Ctx,
  ): Promise<Status> {
    const schema = this.ws.language.facet(cmd.emoji)!;
    const file = schema.file!;
    const name = facetName(cmd, this.ws.language);
    const where =
      owner ?? (ctx.scope && name ? `${ctx.scope}::${name}` : undefined);
    const label = `${schema.display} ${schema.name}${name ? ` „${name}”` : ""}`;
    const run = this.ws.modules.hooks(file, schema.name)?.run;
    if (!run) {
      const error = this.ws.modules.errors.get(file);
      this.log(
        ctx,
        `⚠ ${label}: ${this.ws.rel(file)} nu are exportul (sau nu s-a încărcat${error ? `: ${error}` : ""})`,
      );
      return "failure";
    }
    let out: unknown;
    try {
      out = await run(this.opContext(ctx), this.facetHandle(cmd, where, ctx));
    } catch (err) {
      this.log(ctx, `⚠ ${label}: ${(err as Error).message}`);
      return "failure";
    }
    const status: Status =
      out === false || out === "failure" ? "failure" : "success";
    this.log(ctx, `${label} ${mark(status)}`);
    return status;
  }

  /** `@ROLL::@...`: ultima aruncare. */
  private rollMember(name: string): StateValue | undefined {
    const r = this.lastRoll;
    if (!r) return undefined;
    switch (memberKey(name)) {
      case "TOTAL":
        return r.total;
      case "FACES":
        return r.faces;
      case "NOTATION":
        return r.notation;
      case "LABEL":
        return r.label ?? "";
      case "TEXT":
        return r.text;
    }
    return r.tags.some((t) => memberKey(t) === memberKey(name));
  }

  /**
   * `@INPUT` = mesajul curent; `@SELF` = agentul; `@ID` = id-ul (sau o variabilă
   * a entității curente); `@A::@X` = variabila X a lui A.
   */
  private resolve(ref: string[], ctx: Ctx): StateValue | undefined {
    const [head = "", ...rest] = ref;
    if (rest.length === 0) {
      if (head === "INPUT") return ctx.run.input;
      if (head === "EVENT") return ctx.event?.NAME;
      if (head === "ARGS") return undefined;
      if (head === "HABITAT") return this.habitat;
      if (head === "SELF") return ctx.self?.key ?? ctx.scope ?? undefined;
      if (head === "PLAYER") return this.player;
      if (head === "TURN") return this.turn;
      if (head === "ROLL") return this.lastRoll?.total;
      if (this.ws.entities.has(head) || this.ws.agents.has(head)) return head;
      return this.state.get(ctx.scope ?? "")?.get(head) ?? head;
    }
    if (head === "EVENT") return ctx.event?.[rest.join("::").toUpperCase()];
    // @ARGS::@NUME într-un program 📄 (în fragmente, argumentele sunt deja puse în text)
    if (head === "ARGS") {
      const value = ctx.args?.get(canonicalKey(rest[0]!));
      if (rest.length === 1 || typeof value !== "string") return value;
      return this.resolve([value, ...rest.slice(1)], ctx);
    }
    if (head === "ROLL") return this.rollMember(rest[0]!);
    if (this.ws.isTable(head)) return this.lookup(head, rest, ctx);
    const owner = this.headOf(head, ctx);
    const direct = this.state.get(owner)?.get(rest.join("::"));
    if (direct !== undefined) return direct;
    return this.member(owner, rest, ctx)?.value;
  }

  /**
   * `@X::@A::@B`: membrul, pas cu pas. Întâi variabilele (starea), apoi ce e scris în
   * fișier (câmpuri din tip, atribute, copii, fațete; vezi members.ts). Când un membru e
   * o referință la o intrare, lanțul continuă în ea.
   */
  private member(
    owner: string,
    path: string[],
    ctx: Ctx,
  ):
    | {
        value: StateValue | undefined;
        cmd?: Command;
        found?: Member;
        /** Cheia stării membrului găsit: id-ul intrării sau X::FAȚETA. */
        owner?: string;
      }
    | undefined {
    let id: string | null = owner;
    let cmd: Command | undefined =
      this.ws.entities.get(owner)?.cmd ?? this.ws.agents.get(owner)?.cmd;
    let value: StateValue | undefined;
    let found: Member | undefined;
    for (const [i, name] of path.entries()) {
      const last = i === path.length - 1;
      found = undefined;
      value = undefined;
      const vars = id ? this.state.get(id) : undefined;
      const k = memberKey(name);
      const key = vars && [...vars.keys()].find((v) => memberKey(v) === k);
      if (key !== undefined) value = vars!.get(key);
      else {
        found = cmd && memberOf(this.ws, cmd, name);
        if (!found) return undefined;
        if (found.cmd && found.kind !== "field") {
          // un copil, o fațetă sau un rând: lanțul continuă în ea. O fațetă își ține
          // starea sub cheia X::FAȚETA (câmpurile din schema ei)
          const facet = found.kind === "facet";
          id =
            found.kind === "child"
              ? (getId(found.cmd) ?? null)
              : facet && id
                ? `${id}::${memberKey(found.name)}`
                : null;
          cmd = found.cmd;
          if (last)
            return {
              value: (facet ? undefined : id) ?? (textOf(found.cmd) || true),
              cmd: found.cmd,
              found,
              ...(id && { owner: id }),
            };
          continue;
        }
        value = Array.isArray(found.value)
          ? found.value.map((v) => this.evaluate(v, ctx) ?? "")
          : found.value === undefined
            ? undefined
            : this.evaluate(found.value, ctx);
      }
      if (last) return { value, ...(found && { found }) };
      // o referință: mai departe, în intrarea la care duce
      if (typeof value !== "string") return undefined;
      const next =
        this.ws.entities.get(value)?.cmd ?? this.ws.agents.get(value)?.cmd;
      if (!next) return undefined;
      id = value;
      cmd = next;
    }
    return { value };
  }

  /** Începutul unui lanț: `@SELF` e agentul (sau intrarea) curent, `@PLAYER` jucătorul. */
  private headOf(head: string, ctx: Ctx): string {
    if (head === "SELF") return ctx.self?.key ?? ctx.scope ?? "";
    if (head === "PLAYER") return this.player ?? "";
    return head;
  }

  /** Cheia stării de la capătul unui lanț: `@X::@UTILITY` → `X::UTILITY`. */
  private ownerOf(ref: string[], ctx: Ctx): string | undefined {
    const [head = "", ...rest] = ref;
    const owner = this.headOf(head, ctx);
    if (!rest.length) return owner || undefined;
    return this.member(owner, rest, ctx)?.owner;
  }

  /**
   * `@TABEL::@CHEIE::@COLOANĂ`. Cheia se scrie direct (`@GEN_AGT_BEAST`) sau e o valoare
   * din execuție (`@TABEL::@EVENT::@FROM::@UNGHI`). Fără coloană: `true` dacă rândul există.
   */
  private lookup(
    table: string,
    rest: string[],
    ctx: Ctx,
  ): StateValue | undefined {
    let row = this.ws.row(table, rest[0]!);
    let column = rest.slice(1);
    for (let j = 1; !row && j <= rest.length; j++) {
      const key = this.resolve(rest.slice(0, j), ctx);
      if (key === undefined) continue;
      row = this.ws.row(table, String(key));
      column = rest.slice(j);
    }
    if (!row) return undefined;
    if (!column.length) return true;
    const value = getAttr(row.cmd, column.join("::"));
    return value === undefined ? undefined : this.evaluate(value, ctx);
  }

  // ── Potrivire după sens (≈) ───────────────────────────────────────────

  /** O parte a unei comparații; `@JOURNAL` în stânga e tot jurnalul sesiunii, ca text. */
  private side(e: Expr, ctx: Ctx): StateValue | undefined {
    return isRef(e) && e.ref.join("::") === "JOURNAL"
      ? this.journal.map((j) => j.text).join("\n")
      : this.evaluate(e, ctx);
  }

  /** Textul judecat și descrierea, pentru o condiție `≈`. */
  private approxParts(
    e: ApproxExpr,
    ctx: Ctx,
  ): { text: string; description: string } | undefined {
    const text = String(this.side(e.left, ctx) ?? "").trim();
    if (!text) return undefined;
    const target = this.evaluate(e.right, ctx);
    if (target === undefined) return undefined;
    const entity =
      isRef(e.right) && typeof target === "string"
        ? this.ws.entities.get(target)
        : undefined;
    // o intrare: titlul, cheile și textul ei; altfel descrierea scrisă în condiție
    const keys = entity ? keysOf(entity.cmd) : [];
    const description = entity
      ? `${titleOf(entity.cmd)}${keys.length ? ` (${keys.join(", ")})` : ""}: ${entityText(entity)}`
      : String(target);
    return { text, description: shorten(description, APPROX_DESCRIPTION) };
  }

  /** Ce a judecat clasificatorul pentru o condiție `≈` (dacă a judecat-o). */
  private approx(e: ApproxExpr, ctx: Ctx): Match | undefined {
    const parts = this.approxParts(e, ctx);
    return parts && this.matches.get(matchKey(parts.text, parts.description));
  }

  /** Scorurile condițiilor `≈` dintr-o condiție, pentru trace: „ [≈ 0.82 — de ce]”. */
  private approxNote(condition: Expr, ctx: Ctx): string {
    const notes = approxOf(condition)
      .map((e) => this.approx(e, ctx))
      .filter((m): m is Match => !!m)
      .map((m) => `≈ ${m.score.toFixed(2)}${m.why ? ` — ${m.why}` : ""}`);
    return notes.length ? ` [${notes.join("; ")}]` : "";
  }

  /**
   * Judecă dinainte condițiile `≈` încă nejudecate, câte un apel pentru fiecare text
   * (de obicei unul: mesajul). `evaluate` rămâne sincron și citește doar rezultatul.
   * Dacă clasificatorul greșește sau nu răspunde, condițiile rămân false.
   */
  private async prepare(
    items: { expr: Expr | undefined; ctx: Ctx }[],
    at: Ctx,
  ): Promise<void> {
    const pending = new Map<string, Map<string, string>>();
    for (const { expr, ctx } of items)
      for (const e of approxOf(expr)) {
        const parts = this.approxParts(e, ctx);
        if (!parts) continue;
        if (this.matches.has(matchKey(parts.text, parts.description))) continue;
        const forText = pending.get(parts.text) ?? new Map<string, string>();
        forText.set(parts.description, parts.description);
        pending.set(parts.text, forText);
      }
    for (const [text, set] of pending) {
      const descriptions = [...set.keys()];
      let found: Match[];
      try {
        found = await judgeMatches(this.matcher, {
          model: this.matchModel,
          text,
          descriptions,
          purpose: "triere",
        });
      } catch (err) {
        this.log(
          at,
          `⚠ ≈: clasificatorul n-a putut judeca (${(err as Error).message}); condițiile ≈ rămân false`,
        );
        continue;
      }
      descriptions.forEach((d, i) =>
        this.matches.set(matchKey(text, d), found[i]!),
      );
      if (this.matches.size > APPROX_CACHE)
        for (const key of [...this.matches.keys()].slice(
          0,
          this.matches.size - APPROX_CACHE,
        ))
          this.matches.delete(key);
      const hits = found.filter((m) => m.score >= MATCH_THRESHOLD).length;
      this.log(
        at,
        `≈ triere (${this.matcher.name}): ${descriptions.length === 1 ? "1 condiție" : `${descriptions.length} condiții`}, ${hits === 1 ? "1 potrivită" : `${hits} potrivite`}`,
      );
    }
  }

  /** Un apel la clasificator pentru o listă de descrieri (`judge` din operații). */
  private async judge(
    text: string,
    descriptions: string[],
    at: Ctx,
    mode: "route" | "recall" = "route",
  ): Promise<Match[]> {
    try {
      const found = await judgeMatches(this.matcher, {
        model: this.matchModel,
        text,
        descriptions,
        mode,
        purpose: "triere",
      });
      const hits = found.filter((m) => m.score >= MATCH_THRESHOLD).length;
      this.log(
        at,
        `≈ după sens (${this.matcher.name}): ${descriptions.length} intrări, ${hits === 1 ? "1 potrivită" : `${hits} potrivite`}`,
      );
      return found;
    } catch (err) {
      this.log(
        at,
        `⚠ ≈: clasificatorul n-a putut judeca (${(err as Error).message})`,
      );
      return descriptions.map(() => ({ score: 0 }));
    }
  }

  // ── Trace ─────────────────────────────────────────────────────────────

  private log(ctx: Ctx, line: string): void {
    const indented = `${"  ".repeat(ctx.run.depth)}${line}`;
    ctx.run.trace.push(indented);
    this.debug?.log?.(indented);
  }

  // ── Depanare (debug.ts) ───────────────────────────────────────────────

  private async pauseAt(
    node: Node,
    ctx: Ctx,
    kind: PauseKind,
    label?: string,
    depth = ctx.run.depth,
    messages?: readonly ChatMessage[],
  ): Promise<void> {
    if (!this.debug) return;
    const text =
      label ??
      printNode(node.kind === "command" ? { ...node, body: undefined } : node)
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l && !l.startsWith("#")) ??
      "";
    await this.debug.pause({
      node,
      file: this.ws.fileOf(node),
      line: node.span?.line ?? 0,
      depth,
      label: text.length > 80 ? `${text.slice(0, 79)}…` : text,
      kind,
      handle: ctx,
      ...(messages && { messages }),
    });
  }

  /**
   * O expresie KN (`@SELF::@HP + 2`, `@INPUT ≈ "atac"`), evaluată în locul în care s-a oprit
   * debugger-ul. Un `≈` se judecă (cu clasificatorul), ca în execuție.
   */
  async debugEval(
    text: string,
    frame: DebugFrame,
  ): Promise<StateValue | undefined> {
    const ctx = frame.handle as Ctx;
    const node = parseKn(`⚓️(condition: ${text})`, "<debug>").body[0];
    const e =
      node?.kind === "command" ? (node.attrs?.[0]?.value as Expr) : undefined;
    if (e === undefined) return undefined;
    await this.prepare([{ expr: e, ctx }], ctx);
    return this.evaluate(e, ctx);
  }

  /** Ce arată panoul de variabile la o pauză: stare, argumente, eveniment, fișa, promptul. */
  debugScopes(frame: DebugFrame): DebugScope[] {
    const ctx = frame.handle as Ctx;
    const value = (v: StateValue | undefined): string => {
      if (v === undefined) return "—";
      if (Array.isArray(v)) return `[ ${v.map((x) => value(x)).join(", ")} ]`;
      if (
        typeof v === "string" &&
        (this.ws.entities.has(v) || this.ws.agents.has(v))
      )
        return `@${v} (${this.nameOf(v)})`;
      return typeof v === "string" ? JSON.stringify(v) : String(v);
    };
    const vars = (record: Record<string, StateValue | undefined>) =>
      Object.entries(record).map(([name, v]) => ({ name, value: value(v) }));
    const scopes: DebugScope[] = [];
    if (frame.messages)
      scopes.push({
        name: "Prompt",
        variables: frame.messages.map((m, i) => ({
          name: `${i + 1}. ${m.role}`,
          value: m.content,
          children: m.content
            .split("\n")
            .map((line, j) => ({ name: String(j + 1), value: line })),
        })),
      });
    const scope = ctx.scope ?? ctx.self?.key;
    if (scope)
      scopes.push({
        name: `Stare (@${scope})`,
        variables: vars(this.stateOf(scope)),
      });
    if (ctx.self && ctx.self.key !== scope)
      scopes.push({
        name: `Stare (@SELF: ${ctx.self.name})`,
        variables: vars(this.stateOf(ctx.self.key)),
      });
    if (ctx.args?.size)
      scopes.push({
        name: "@ARGS",
        variables: vars(Object.fromEntries(ctx.args)),
      });
    if (ctx.event) scopes.push({ name: "@EVENT", variables: vars(ctx.event) });
    scopes.push({
      name: "Rulare",
      variables: [
        { name: "@INPUT", value: JSON.stringify(ctx.run.input) },
        { name: "eveniment", value: ctx.run.event },
        { name: "@TURN", value: String(this.turn) },
        { name: "@SELF", value: ctx.self?.name ?? "—" },
        { name: "adâncime", value: String(frame.depth) },
      ],
    });
    const sheet = (cmd: Command): DebugVariable[] =>
      sheetOf(this.ws, cmd).map((e) => ({
        name: `rând ${e.node.span?.line ?? "?"} · ${printNode(
          e.node.kind === "command" ? { ...e.node, body: undefined } : e.node,
        )
          .split("\n")[0]!
          .trim()
          .slice(0, 60)}${e.from ? ` ← ${titleOf(e.from)}` : ""}`,
        value: sheetValue(e),
      }));
    if (ctx.self)
      scopes.push({
        name: `Fișa (${ctx.self.name})`,
        variables: sheet(ctx.self.cmd),
      });
    if (ctx.role)
      scopes.push({ name: "Fișa rolului", variables: sheet(ctx.role.cmd) });
    scopes.push({
      name: "Context",
      variables: ctx.run.context.map((e) => ({
        name: `@${e.id}`,
        value: `${titleOf(e.cmd)}${ctx.run.labels?.get(e.id) ? ` (${ctx.run.labels.get(e.id)})` : ""}`,
      })),
    });
    const last = ctx.run.prompts.at(-1);
    if (!frame.messages && last)
      scopes.push({
        name: "Ultimul prompt",
        variables: [
          ...last.messages.map((m, i) => ({
            name: `${i + 1}. ${m.role}`,
            value: m.content,
          })),
          ...((reply) =>
            reply ? [{ name: "răspuns", value: reply.text }] : [])(
            ctx.run.messages.at(-1),
          ),
        ],
      });
    const all = [...this.state.entries()].filter(([, m]) => m.size);
    scopes.push({
      name: "Workspace",
      variables: all.map(([owner, m]) => ({
        name: `@${owner}`,
        value: `${m.size} variabile`,
        children: vars(Object.fromEntries(m)),
      })),
    });
    return scopes;
  }

  /**
   * Cântecul scris de agent ajunge la modelul de muzică. Ce a cântat (audio-ul, versurile
   * cântate) se pune pe cântec; o eroare nu oprește mesajul: versurile rămân.
   */
  private async perform(song: Song, ctx: Ctx): Promise<void> {
    if (!this.composer) {
      this.log(ctx, `🎵 fără model de muzică: doar versurile`);
      return;
    }
    this.log(ctx, `🎵 ${this.composer.model} cântă „${song.title}”`);
    try {
      const sung = await this.composer.compose({ prompt: musicPrompt(song) });
      const heard = parsePerformedText(sung.text);
      song.performance = {
        audio: sung.audio,
        format: sung.format,
        model: sung.model,
        ...(heard.title && { title: heard.title }),
        ...(heard.style && { style: heard.style }),
        ...(heard.sections.some((s) => s.lines.length) && {
          sections: heard.sections,
        }),
        ...(heard.seconds !== undefined && { seconds: heard.seconds }),
      };
    } catch (err) {
      song.error = (err as Error).message;
      this.log(ctx, `⚠ cântecul n-a putut fi cântat: ${song.error}`);
    }
  }

  private async nested(ctx: Ctx, fn: () => Promise<Status>): Promise<Status> {
    ctx.run.depth++;
    try {
      return await fn();
    } finally {
      ctx.run.depth--;
    }
  }
}

const USER_NAME = "utilizator";

function recipientName(r: Recipient): string {
  switch (r.kind) {
    case "user":
      return USER_NAME;
    case "global":
      return "toți";
    case "self":
      return "sine";
    case "other":
      return r.name;
  }
}

function newRun(
  input: string,
  event: string,
  where: string,
  journal: JournalEntry[],
  chapter = 0,
): Run {
  return {
    input,
    event,
    where,
    journal,
    chapter,
    written: new Set(),
    context: [],
    trace: [],
    messages: [],
    prompts: [],
    depth: 0,
    beats: [],
    cast: new Set(),
    sceneRecalled: false,
    notes: [],
    mechanics: [],
  };
}

function result(status: Status, run: Run): RunResult {
  return {
    status,
    messages: run.messages,
    trace: run.trace,
    prompts: run.prompts,
    beats: run.beats,
    ...(run.scene && { scene: run.scene }),
  };
}

type NewBeat = Beat extends infer B
  ? B extends Beat
    ? Omit<B, "n">
    : never
  : never;

function beat(run: Run, b: NewBeat): void {
  run.beats.push({ ...b, n: run.beats.length + 1 } as Beat);
  record(
    run,
    b.kind === "line"
      ? `${b.from} → ${b.to}${b.type ? ` (${b.type})` : ""}: ${clip(b.text)}`
      : b.kind === "state"
        ? `${b.owner}: ${b.key} = ${String(b.value)}`
        : `📡 ${b.event}`,
  );
}

/** O intrare în jurnalul sesiunii (cele vechi ies când se umple). */
function record(run: Run, text: string): void {
  const entry: JournalEntry = {
    where: run.where,
    text,
    ...(run.chapter && { chapter: run.chapter }),
  };
  run.journal.push(entry);
  run.written.add(entry);
  if (run.journal.length > JOURNAL_MAX)
    run.journal.splice(0, run.journal.length - JOURNAL_MAX);
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > JOURNAL_TEXT
    ? `${flat.slice(0, JOURNAL_TEXT - 1)}…`
    : flat;
}

/** `🎭(intent: "AFFECTION", awkward: true)` → „AFFECTION, awkward”. */
function toneOf(cmd: Command): string | undefined {
  const tone = commandsOf(cmd.body ?? []).find((c) => c.emoji === E.tone);
  if (!tone) return undefined;
  return (tone.attrs ?? [])
    .filter((a) => a.value !== false)
    .map((a) =>
      a.value === true
        ? a.key
        : typeof a.value !== "object" || isRef(a.value)
          ? show(a.value)
          : "…",
    )
    .join(", ");
}

/** Evenimentul unei reguli: `⚓️(event: ...)` sau `🔀(on: ...)`. */
function eventOf(rule: Command): string | undefined {
  return attrText(rule, rule.emoji === E.select ? "on" : "event");
}

/** `@ID` dintr-o expresie (ultimul segment al unei căi). */
/** Ce întoarce codul din workspace, ca valoare a limbajului. */
function toState(v: unknown): StateValue | undefined {
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean")
    return v;
  if (Array.isArray(v))
    return v.map(toState).filter((x): x is StateValue => x !== undefined);
  if (v === null || v === undefined) return undefined;
  return JSON.stringify(v);
}

function refId(e: Expr | undefined): string | undefined {
  return e !== undefined && isRef(e) ? e.ref.at(-1) : undefined;
}

/** Câmpurile unui eveniment emis dintr-o operație: cheile cu majuscule, ca la `📡`. */
function upper(
  payload: Record<string, StateValue> = {},
): Record<string, StateValue> {
  return Object.fromEntries(
    Object.entries(payload).map(([k, v]) => [k.toUpperCase(), v]),
  );
}

function truthy(v: StateValue | undefined): boolean {
  if (Array.isArray(v)) return v.length > 0;
  return v !== undefined && v !== false && v !== 0 && v !== "";
}

/** Două valori dintr-o listă sunt aceeași (texte fără majuscule și diacritice). */
function sameValue(
  a: StateValue | undefined,
  b: StateValue | undefined,
): boolean {
  if (Array.isArray(a) || Array.isArray(b))
    return JSON.stringify(a) === JSON.stringify(b);
  if (typeof a === "string" && typeof b === "string")
    return normalize(a) === normalize(b);
  return equal(a, b);
}

/** Valoarea se potrivește cu tipul unui câmp (`📌(type: ...)`)? */
function fitsType(v: StateValue, type: string): boolean {
  switch (type) {
    case "list":
      return Array.isArray(v);
    case "number":
      return typeof v === "number";
    case "bool":
      return typeof v === "boolean";
    case "text":
    case "ref":
      return typeof v === "string";
    default:
      return true;
  }
}

function equal(a: StateValue | undefined, b: StateValue | undefined): boolean {
  if (typeof a === "number" || typeof b === "number")
    return Number(a) === Number(b);
  return String(a ?? "") === String(b ?? "");
}

const mark = (s: Status) => (s === "success" ? "✓" : "✗");

/** O reacție la REPLY care nu se potrivește nu apare în trace: REPLY pleacă după fiecare replică. */
const quiet = (ctx: Ctx) => ctx.event?.NAME === REPLY_EVENT;

// ── ≈ ─────────────────────────────────────────────────────────────────────

type ApproxExpr = Extract<Expr, { left: Expr }>;

/** Câte caractere dintr-o descriere ajung la clasificator. */
const APPROX_DESCRIPTION = 500;
/** Câte judecăți `≈` ține runtime-ul minte. */
const APPROX_CACHE = 500;

const matchKey = (text: string, description: string) =>
  `${text}\u0000${description}`;

/**
 * Valoarea unei expresii fără referințe, dacă se vede din text: `"x" == ""` e false.
 * Așa, după ce un fragment își primește argumentele, o ramură moartă nu mai cere `≈`.
 */
function constant(e: Expr): boolean | string | number | undefined {
  if (typeof e === "string" || typeof e === "number" || typeof e === "boolean")
    return e;
  if (!e || typeof e !== "object" || isRef(e) || !("left" in e)) return;
  if (e.op !== "==" && e.op !== "!=") return;
  const l = constant(e.left);
  const r = constant(e.right);
  if (l === undefined || r === undefined) return;
  return e.op === "==" ? l === r : l !== r;
}

/** Condițiile `≈` dintr-o expresie, în ordine; nu și cele dintr-un `and` mereu fals. */
function approxOf(e: Expr | undefined, out: ApproxExpr[] = []): ApproxExpr[] {
  if (!e || typeof e !== "object" || isRef(e)) return out;
  if (e.op === "and" && e.args.some((a) => constant(a) === false)) return out;
  if ("args" in e) for (const a of e.args) approxOf(a, out);
  else if ("arg" in e) approxOf(e.arg, out);
  else if (e.op === "≈") out.push(e);
  return out;
}

/** Condițiile unei reguli: a ei (`⚓️`) sau ale ancorelor (`🔀`). */
function ruleConditions(ws: Workspace, rule: Command): (Expr | undefined)[] {
  return rule.emoji === E.select
    ? commandsOf(ws.children(rule))
        .filter((c) => c.emoji === E.anchor)
        .map((c) => getAttr(c, "condition"))
    : [getAttr(rule, "condition")];
}

function shorten(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** `jurnal: false` pe 💬 sau pe agent: răspunsul către utilizator vine fără jurnal. */
function journalWanted(cmd: Command, agent: Agent): boolean {
  return (
    getAttr(cmd, "journal") !== false && getAttr(agent.cmd, "journal") !== false
  );
}

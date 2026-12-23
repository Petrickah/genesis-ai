// Adaptorul de depanare (Debug Adapter Protocol) pentru programele KN. Sub el rulează chiar
// sesiunea consolei (packages/cli/src/repl.ts): Debug Console e terminalul `genesis`, cu
// aceleași comenzi și aceeași adresare, iar DebugController (core/debug.ts) decide unde se
// oprește. VS Code îl pornește printr-o sesiune Node (js-debug), ca breakpoint-urile din codul
// .ts al schemelor să meargă în același proces (vezi debugging.ts și docs/kn-dsl.md §7).
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { format, parseEnv } from "node:util";
import {
  BreakpointEvent,
  Handles,
  InitializedEvent,
  OutputEvent,
  Scope,
  Source,
  StackFrame,
  StoppedEvent,
  TerminatedEvent,
  Thread,
  DebugSession,
} from "@vscode/debugadapter";
import type { DebugProtocol } from "@vscode/debugprotocol";
import chalk from "chalk";
import { handle, Session, startSession } from "@genesis/cli/repl";
import {
  createMatcher,
  createProvider,
  DebugController,
  executableLines,
  MockProvider,
  Agent,
  type DebugFrame,
  type DebugLocation,
  type DebugVariable,
  type Entity,
  type LlmProvider,
} from "@genesis/core";

/** Ce primește `launch` din configurarea `genesis` (package.json, contributes.debuggers). */
export interface GenesisLaunchArgs
  extends DebugProtocol.LaunchRequestArguments {
  /** Dosarul workspace-ului (cu index.kn). */
  workspace: string;
  /** Agentul activ (numele sau @ID), ca `/agent`; implicit agentul `main`. */
  agent?: string;
  /** Ținta: un program sau o scenă (`/run @ID input`), ori un agent (îi scrii `input`). */
  run?: string;
  /** Primul rând scris în consolă: un mesaj sau o comandă (`/dry run @ID text`). */
  input?: string;
  stopOnEntry?: boolean;
  /** Chatul (💬): implicit mock, pasul scump. */
  llm?: "mock" | "live";
  /** Clasificatorul ≈: implicit live (ieftin), ca ramurile să se aleagă ca în realitate. */
  matcher?: "mock" | "live";
  /** Un .env în plus (relativ la workspace), citit după al workspace-ului: îi suprascrie cheile. */
  envFile?: string;
}

const THREAD = 1;
const DEFAULT_MODEL = "openai/gpt-6-luna";
/** Comenzile care doar citesc: merg și cât execuția e oprită. */
const READ_ONLY = new Set([
  "help",
  "explica",
  "explică",
  "state",
  "entries",
  "glossary",
  "agents",
  "habitats",
  "programe",
  "journal",
  "trace",
  "prompt",
  "cost",
  "card",
  "types",
  "index",
]);

type Children = DebugVariable[] | (() => DebugVariable[]);

export class GenesisDebugSession extends DebugSession {
  private session: Session | undefined;
  private readonly dbg = new DebugController();
  private readonly vars = new Handles<Children>();
  private readonly locations = new Handles<DebugLocation>();
  private configured!: () => void;
  private readonly ready = new Promise<void>((r) => (this.configured = r));
  /** Rândurile din Debug Console, unul după altul. */
  private queue: Promise<void> = Promise.resolve();
  private readonly exitOnDisconnect: boolean;
  /** Breakpoint-urile cerute înainte de încărcare: se verifică după (BreakpointEvent). */
  private readonly early = new Map<string, DebugProtocol.Breakpoint[]>();
  private nextId = 1;
  private readonly restore: (() => void)[] = [];

  constructor({
    exitOnDisconnect = true,
  }: { exitOnDisconnect?: boolean } = {}) {
    super();
    this.exitOnDisconnect = exitOnDisconnect;
    this.setDebuggerLinesStartAt1(true);
    this.setDebuggerColumnsStartAt1(true);
    this.dbg.onStop = (_frame, reason) => {
      this.vars.reset();
      this.locations.reset();
      this.sendEvent(new StoppedEvent(reason, THREAD));
    };
    this.dbg.onLog = (line) => this.print(line, "console");
  }

  private print(text: string, category = "stdout"): void {
    this.sendEvent(new OutputEvent(`${text}\n`, category));
  }

  /** Ce scrie consola (`console.log`) ajunge în Debug Console, cu culori. */
  private captureConsole(): void {
    const c = console as unknown as Record<string, (...a: unknown[]) => void>;
    for (const [name, category] of [
      ["log", "stdout"],
      ["info", "stdout"],
      ["warn", "stderr"],
      ["error", "stderr"],
    ] as const) {
      const original = c[name]!;
      c[name] = (...a: unknown[]) => this.print(format(...a), category);
      this.restore.push(() => (c[name] = original));
    }
    chalk.level = 1;
  }

  protected override initializeRequest(
    response: DebugProtocol.InitializeResponse,
  ): void {
    response.body = {
      supportsConfigurationDoneRequest: true,
      supportsConditionalBreakpoints: true,
      supportsLogPoints: true,
      supportsEvaluateForHovers: false,
      supportsTerminateRequest: true,
    };
    this.sendResponse(response);
    this.sendEvent(new InitializedEvent());
  }

  protected override configurationDoneRequest(
    response: DebugProtocol.ConfigurationDoneResponse,
  ): void {
    this.sendResponse(response);
    this.configured();
  }

  protected override async launchRequest(
    response: DebugProtocol.LaunchResponse,
    args: GenesisLaunchArgs,
  ): Promise<void> {
    const root = resolve(args.workspace);
    if (!existsSync(join(root, "index.kn"))) {
      this.sendErrorResponse(
        response,
        1,
        `nu e un workspace (index.kn): ${root}`,
      );
      return;
    }
    // ca în consolă: .env-ul workspace-ului (cheile nu se afișează niciodată)
    const env = join(root, ".env");
    if (existsSync(env)) process.loadEnvFile(env);
    if (args.envFile) {
      const extra = resolve(root, args.envFile);
      if (!existsSync(extra)) {
        this.sendErrorResponse(response, 1, `envFile nu există: ${extra}`);
        return;
      }
      // suprascrie: ce scrie aici câștigă față de .env-ul workspace-ului și de mediu
      Object.assign(process.env, parseEnv(readFileSync(extra, "utf8")));
      this.print(`env: ${extra}`, "console");
    }
    const model = process.env.GENESIS_MODEL?.trim() || DEFAULT_MODEL;
    const real = createProvider();
    const llm: LlmProvider = args.llm === "live" ? real : new MockProvider();
    const matcher =
      args.matcher === "mock" ? new MockProvider() : createMatcher(real);
    const matchModel = process.env.GENESIS_TRIAGE_MODEL?.trim() || model;
    this.captureConsole();
    const session = await Session.open(root, llm, model, {
      matcher,
      matchModel,
      debug: this.dbg,
    });
    this.session = session;
    if (args.agent) {
      const agent = this.find(args.agent);
      if (agent instanceof Agent) session.agent = agent;
    }
    this.verifyEarly();
    this.print(
      `chat: ${llm.name === "mock" ? "mock" : model} · clasificator ≈: ${matcher.name === "mock" ? "mock" : matcher === real ? matchModel : matcher.name}${matcher.name === "mock" && args.matcher !== "mock" ? " (fără cheie: ramurile cu ≈ nu se judecă real)" : ""}`,
      "console",
    );
    this.sendResponse(response);
    await this.ready;
    if (args.stopOnEntry) this.dbg.stopAtNext();
    await this.exec(() => startSession(session));
    const input = args.input?.trim() ?? "";
    let line = input;
    if (args.run) {
      const target = this.find(args.run);
      if (!target) this.print(`nu găsesc ${args.run}`, "stderr");
      // un agent care răspunde la mesaje: devine agentul activ și îi scrii inputul
      else if (
        target instanceof Agent &&
        target.events(session.ws).includes("INPUT")
      ) {
        session.agent = target;
        this.print(`👤 vorbești cu ${target.name}`, "console");
      } else
        line =
          `/run @${target instanceof Agent ? target.key : target.id} ${input}`.trim();
    }
    if (line) {
      this.print(`› ${line}`, "console");
      await this.line(line);
    }
    this.print(
      "Debug Console e consola genesis: un mesaj, /run @ID [text], /dry …, /agent Nume, /explică @ID; = expresie îți arată o valoare.",
      "console",
    );
  }

  /** Un agent sau o intrare, după @ID sau nume. */
  private find(query: string): Agent | Entity | undefined {
    const ws = this.session!.ws;
    const id = query.replace(/^@/, "");
    return ws.agents.get(id) ?? ws.entities.get(id) ?? ws.findAgent(id);
  }

  /** Un rând de consolă, ca în terminal; `/exit` încheie depanarea. Rândurile se iau la rând. */
  private line(text: string): Promise<void> {
    const run = async () => {
      const result: { value?: "exit" | void } = {};
      await this.exec(async () => {
        result.value = await handle(this.session!, text);
      });
      if (result.value === "exit") this.sendEvent(new TerminatedEvent());
    };
    this.queue = this.queue.then(run, run);
    return this.queue;
  }

  private async exec(fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.print(`eroare: ${(err as Error).message}`, "stderr");
    }
  }

  /** Un breakpoint pe o declarație (🧩, 🔑, 📌 de pornire) nu se atinge: îl spun. */
  private verify(path: string, bps: DebugProtocol.Breakpoint[]): void {
    const lines = executableLines(this.session!.ws, path);
    for (const b of bps)
      if (b.line !== undefined && !lines.has(b.line)) {
        b.verified = false;
        b.message =
          "Declarație: nu se execută, deci nu se oprește aici. O vezi în «Fișa» la o oprire în agent.";
      } else {
        b.verified = true;
        delete b.message;
      }
  }

  private verifyEarly(): void {
    for (const [path, bps] of this.early) {
      this.verify(path, bps);
      for (const b of bps) this.sendEvent(new BreakpointEvent("changed", b));
    }
    this.early.clear();
  }

  protected override setBreakPointsRequest(
    response: DebugProtocol.SetBreakpointsResponse,
    args: DebugProtocol.SetBreakpointsArguments,
  ): void {
    const path = args.source.path ? resolve(args.source.path) : undefined;
    const bps = (args.breakpoints ?? []).map((b) => ({
      line: b.line,
      ...(b.condition && { condition: b.condition }),
      ...(b.logMessage !== undefined && { logMessage: b.logMessage }),
    }));
    if (path) this.dbg.breakpoints.set(path, bps);
    const out: DebugProtocol.Breakpoint[] = bps.map((b) => ({
      id: this.nextId++,
      verified: true,
      line: b.line,
      ...(path && { source: { path } }),
    }));
    if (path && this.session) this.verify(path, out);
    else if (path) this.early.set(path, out);
    response.body = { breakpoints: out };
    this.sendResponse(response);
  }

  protected override threadsRequest(
    response: DebugProtocol.ThreadsResponse,
  ): void {
    response.body = { threads: [new Thread(THREAD, "Genesis")] };
    this.sendResponse(response);
  }

  /** Cadrele, de la cel curent spre rădăcină; id-ul unui cadru e poziția lui în stivă. */
  private frame(id: number | undefined): DebugFrame | undefined {
    const frames = this.dbg.frames;
    return id === undefined ? frames.at(-1) : frames[id];
  }

  protected override stackTraceRequest(
    response: DebugProtocol.StackTraceResponse,
  ): void {
    const frames = this.dbg.frames
      .map(
        (f, i) =>
          new StackFrame(
            i,
            f.label,
            new Source(basename(f.file), f.file),
            f.line,
            1,
          ),
      )
      .reverse();
    response.body = { stackFrames: frames, totalFrames: frames.length };
    this.sendResponse(response);
  }

  protected override scopesRequest(
    response: DebugProtocol.ScopesResponse,
    args: DebugProtocol.ScopesArguments,
  ): void {
    const frame = this.frame(args.frameId);
    const scopes = frame ? frame.runtime.debugScopes(frame) : [];
    response.body = {
      scopes: scopes.map(
        (s) => new Scope(s.name, this.vars.create(s.variables), false),
      ),
    };
    this.sendResponse(response);
  }

  /** O variabilă pentru VS Code: copiii se cer la deschidere, locul e „Go to declaration”. */
  private variable(v: DebugVariable): DebugProtocol.Variable {
    const children =
      typeof v.children === "function" || v.children?.length
        ? this.vars.create(v.children!)
        : 0;
    return {
      name: v.name,
      value: v.value,
      variablesReference: children,
      ...(v.location &&
        ((ref) => ({
          declarationLocationReference: ref,
          valueLocationReference: ref,
        }))(this.locations.create(v.location))),
    };
  }

  protected override variablesRequest(
    response: DebugProtocol.VariablesResponse,
    args: DebugProtocol.VariablesArguments,
  ): void {
    const found = this.vars.get(args.variablesReference);
    const list = typeof found === "function" ? found() : (found ?? []);
    response.body = { variables: list.map((v) => this.variable(v)) };
    this.sendResponse(response);
  }

  /** `locations` (DAP 1.68): unde e declarată o variabilă. */
  protected override customRequest(
    command: string,
    response: DebugProtocol.Response,
    args: { locationReference?: number },
  ): void {
    const loc =
      command === "locations" && args.locationReference !== undefined
        ? this.locations.get(args.locationReference)
        : undefined;
    if (!loc) {
      this.sendErrorResponse(response, 2, `necunoscut: ${command}`);
      return;
    }
    response.body = {
      source: new Source(basename(loc.file), loc.file),
      line: loc.line,
    };
    this.sendResponse(response);
  }

  protected override continueRequest(
    response: DebugProtocol.ContinueResponse,
  ): void {
    this.sendResponse(response);
    this.dbg.continue();
  }

  protected override nextRequest(response: DebugProtocol.NextResponse): void {
    this.sendResponse(response);
    this.dbg.next();
  }

  protected override stepInRequest(
    response: DebugProtocol.StepInResponse,
  ): void {
    this.sendResponse(response);
    this.dbg.stepIn();
  }

  protected override stepOutRequest(
    response: DebugProtocol.StepOutResponse,
  ): void {
    this.sendResponse(response);
    this.dbg.stepOut();
  }

  protected override pauseRequest(response: DebugProtocol.PauseResponse): void {
    this.sendResponse(response);
    this.dbg.requestPause();
  }

  protected override async evaluateRequest(
    response: DebugProtocol.EvaluateResponse,
    args: DebugProtocol.EvaluateArguments,
  ): Promise<void> {
    const text = args.expression.trim();
    const reply = (result: string, v?: DebugVariable) => {
      const shown = v ? this.variable(v) : undefined;
      response.body = {
        result: shown?.value ?? result,
        variablesReference: shown?.variablesReference ?? 0,
      };
      this.sendResponse(response);
    };
    // o expresie KN la locul oprit; o referință se desface în entitatea ei
    const evaluate = async (expr: string) => {
      const frame = this.frame(args.frameId);
      if (!frame || !this.dbg.current)
        return reply("expresiile se evaluează doar cât execuția e oprită");
      try {
        const v = await frame.runtime.debugEval(expr, frame);
        reply("", frame.runtime.debugInspect(expr, v));
      } catch (err) {
        reply(`eroare: ${(err as Error).message}`);
      }
    };
    if (args.context !== "repl") return evaluate(text);
    if (text.startsWith("=")) return evaluate(text.slice(1));
    const frame = this.dbg.current && this.frame(args.frameId);
    if (text === "/prompt" && frame) {
      const prompt = frame.runtime
        .debugScopes(frame)
        .find((s) => s.name === "Prompt" || s.name === "Ultimul prompt");
      return reply(
        prompt
          ? prompt.variables.map((v) => `── ${v.name}\n${v.value}`).join("\n")
          : "niciun prompt încă (oprește-te pe un 💬 cu step into)",
      );
    }
    if (!this.session) return reply("sesiunea nu a pornit");
    // oprit pe un breakpoint: doar comenzile care citesc (altfel ar porni o rulare în rulare)
    const command = /^\/(\S+)/u.exec(text)?.[1];
    const readOnly = command !== undefined && READ_ONLY.has(command);
    if (this.dbg.current && !readOnly)
      return reply(
        "o rulare e în curs: continuă (F5) până se termină; între timp merg = expresie, /prompt, /explică, /state, /trace",
      );
    reply("");
    if (this.dbg.current) await handle(this.session, text);
    else await this.line(text);
  }

  protected override disconnectRequest(
    response: DebugProtocol.DisconnectResponse,
  ): void {
    this.dbg.detach();
    for (const r of this.restore.splice(0)) r();
    this.sendResponse(response);
    this.sendEvent(new TerminatedEvent());
    if (this.exitOnDisconnect) setTimeout(() => process.exit(0), 50);
  }
}

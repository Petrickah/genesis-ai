// Adaptorul de depanare (Debug Adapter Protocol) pentru programele KN. Încarcă workspace-ul și
// un Runtime în același proces, iar DebugController (core/debug.ts) decide unde se oprește.
// VS Code îl pornește printr-o sesiune Node (js-debug), ca breakpoint-urile din codul .ts al
// schemelor să meargă în același proces (vezi extension.ts și docs/kn-dsl.md §7).
import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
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
import {
  createMatcher,
  createProvider,
  DebugController,
  loadWorkspace,
  MockProvider,
  Runtime,
  Agent,
  type DebugFrame,
  type DebugVariable,
  type Entity,
  type LlmProvider,
  type RunResult,
  type Workspace,
} from "@genesis/core";

/** Ce primește `launch` din configurarea `genesis` (package.json, contributes.debuggers). */
export interface GenesisLaunchArgs
  extends DebugProtocol.LaunchRequestArguments {
  /** Dosarul workspace-ului (cu index.kn). */
  workspace: string;
  /** Cui îi vorbește inputul (numele sau @ID); implicit agentul `main`. */
  agent?: string;
  /** Un program, o scenă sau un agent de rulat cu `input` ca @INPUT (`/run @ID text`). */
  run?: string;
  /** Mesajul de test: cu `run`, e @INPUT-ul lui; fără, e mesajul către agent. */
  input?: string;
  stopOnEntry?: boolean;
  /** Chatul (💬): implicit mock, pasul scump. */
  llm?: "mock" | "live";
  /** Clasificatorul ≈: implicit live (ieftin), ca ramurile să se aleagă ca în realitate. */
  matcher?: "mock" | "live";
}

const THREAD = 1;
const DEFAULT_MODEL = "openai/gpt-6-luna";

export class GenesisDebugSession extends DebugSession {
  private ws: Workspace | undefined;
  private rt: Runtime | undefined;
  private readonly dbg = new DebugController();
  private agent: Agent | undefined;
  private readonly vars = new Handles<DebugVariable[]>();
  private configured!: () => void;
  private readonly ready = new Promise<void>((r) => (this.configured = r));
  /** O rulare în curs (un mesaj, un program): alt mesaj așteaptă să se termine. */
  private busy = false;
  private readonly exitOnDisconnect: boolean;

  constructor({
    exitOnDisconnect = true,
  }: { exitOnDisconnect?: boolean } = {}) {
    super();
    this.exitOnDisconnect = exitOnDisconnect;
    this.setDebuggerLinesStartAt1(true);
    this.setDebuggerColumnsStartAt1(true);
    this.dbg.onStop = (_frame, reason) => {
      this.vars.reset();
      this.sendEvent(new StoppedEvent(reason, THREAD));
    };
    this.dbg.onLog = (line) => this.print(line, "console");
  }

  private print(text: string, category = "stdout"): void {
    this.sendEvent(new OutputEvent(`${text}\n`, category));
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
    const model = process.env.GENESIS_MODEL?.trim() || DEFAULT_MODEL;
    const real = createProvider();
    const llm: LlmProvider = args.llm === "live" ? real : new MockProvider();
    const matcher =
      args.matcher === "mock" ? new MockProvider() : createMatcher(real);
    const matchModel = process.env.GENESIS_TRIAGE_MODEL?.trim() || model;
    this.ws = await loadWorkspace(root, { code: true });
    for (const p of this.ws.problems) this.print(p, "stderr");
    this.rt = new Runtime(this.ws, {
      llm,
      defaultModel: model,
      matcher,
      matchModel,
      debug: this.dbg,
    });
    this.rt.habitat =
      this.ws.mainHabitats()[0]?.id ??
      this.ws.habitats.values().next().value?.id;
    this.dbg.evaluate = (text, frame) => this.rt!.debugEval(text, frame);
    const agents = [...this.ws.agents.values()];
    this.agent =
      (args.agent
        ? (this.ws.agents.get(args.agent.replace(/^@/, "")) ??
          this.ws.findAgent(args.agent.replace(/^@/, "")))
        : undefined) ??
      this.ws.mainAgents()[0] ??
      agents.find((a) => a.events(this.ws!).includes("INPUT")) ??
      agents[0];
    this.print(
      `chat: ${llm.name === "mock" ? "mock" : model} · clasificator ≈: ${matcher.name === "mock" ? "mock" : matchModel}${matcher.name === "mock" && args.matcher !== "mock" ? " (fără cheie: ramurile cu ≈ nu se judecă real)" : ""}`,
      "console",
    );
    this.sendResponse(response);
    await this.ready;
    if (args.stopOnEntry) this.dbg.stopAtNext();
    await this.exec(() => this.rt!.start());
    const input = args.input?.trim() ?? "";
    if (args.run) {
      const target = this.find(args.run);
      if (!target) this.print(`nu găsesc ${args.run}`, "stderr");
      else if (
        target instanceof Agent &&
        target.events(this.ws).includes("INPUT")
      ) {
        // un agent care răspunde la mesaje: inputul îi e scris lui, ca în consolă
        // (🔀(on: "INPUT")), și rămâne agentul activ din Debug Console
        this.agent = target;
        this.print(`👤 vorbești cu ${target.name}`, "console");
        if (input) await this.exec(() => this.rt!.input(target, input));
      } else await this.exec(() => this.rt!.run(target, input));
    } else if (input) await this.message(input);
    if (!args.run)
      this.print(
        "Breakpoint-urile se ating doar în ce rulează: o scenă sau un program pornește cu «▷ Depanează» de deasupra lui, cu «run» în launch.json sau cu /run @ID aici.",
        "console",
      );
    this.print(
      "Gata. Scrie aici un mesaj, /run @ID [text], /agent Nume, /prompt sau = expresie.",
      "console",
    );
  }

  /** Un agent sau o intrare, după @ID sau nume. */
  private find(query: string): Agent | Entity | undefined {
    const ws = this.ws!;
    const id = query.replace(/^@/, "");
    return (
      ws.agents.get(id) ??
      ws.entities.get(id) ??
      ws.findAgent(query.replace(/^@/, ""))
    );
  }

  /** Un mesaj către agent, cu adresare (`Kurt, …`, `@KRK_AGT_KURT …`), ca în consolă. */
  private async message(text: string): Promise<void> {
    const to = this.ws!.addressed(text);
    const agent = to?.agent ?? this.agent;
    if (!agent) {
      this.print("niciun agent în workspace", "stderr");
      return;
    }
    await this.exec(() => this.rt!.input(agent, to?.text ?? text));
  }

  private async exec(fn: () => Promise<RunResult>): Promise<void> {
    this.busy = true;
    try {
      const result = await fn();
      for (const m of result.messages)
        this.print(`👤 ${m.from} → ${m.to}: ${m.text}`);
    } catch (err) {
      this.print(`eroare: ${(err as Error).message}`, "stderr");
    } finally {
      this.busy = false;
    }
  }

  protected override setBreakPointsRequest(
    response: DebugProtocol.SetBreakpointsResponse,
    args: DebugProtocol.SetBreakpointsArguments,
  ): void {
    const path = args.source.path;
    const bps = (args.breakpoints ?? []).map((b) => ({
      line: b.line,
      ...(b.condition && { condition: b.condition }),
      ...(b.logMessage !== undefined && { logMessage: b.logMessage }),
    }));
    if (path) this.dbg.breakpoints.set(resolve(path), bps);
    response.body = {
      breakpoints: bps.map((b) => ({ verified: true, line: b.line })),
    };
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
    const scopes = frame && this.rt ? this.rt.debugScopes(frame) : [];
    response.body = {
      scopes: scopes.map(
        (s) => new Scope(s.name, this.vars.create(s.variables), false),
      ),
    };
    this.sendResponse(response);
  }

  protected override variablesRequest(
    response: DebugProtocol.VariablesResponse,
    args: DebugProtocol.VariablesArguments,
  ): void {
    const list = this.vars.get(args.variablesReference) ?? [];
    response.body = {
      variables: list.map((v) => ({
        name: v.name,
        value: v.value,
        variablesReference: v.children?.length
          ? this.vars.create(v.children)
          : 0,
      })),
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
    const reply = (result: string) => {
      response.body = { result, variablesReference: 0 };
      this.sendResponse(response);
    };
    const evaluate = async (expr: string) => {
      const frame = this.frame(args.frameId);
      if (!frame || !this.dbg.current)
        return "expresiile se evaluează doar cât execuția e oprită";
      try {
        const v = await this.rt!.debugEval(expr, frame);
        return v === undefined ? "—" : JSON.stringify(v);
      } catch (err) {
        return `eroare: ${(err as Error).message}`;
      }
    };
    if (args.context !== "repl") return reply(await evaluate(text));
    if (text.startsWith("=")) return reply(await evaluate(text.slice(1)));
    if (text === "/prompt") {
      const frame = this.frame(args.frameId);
      const prompt = (frame && this.rt ? this.rt.debugScopes(frame) : []).find(
        (s) => s.name === "Prompt" || s.name === "Ultimul prompt",
      );
      return reply(
        prompt
          ? prompt.variables.map((v) => `── ${v.name}\n${v.value}`).join("\n")
          : "niciun prompt încă (oprește-te pe un 💬 cu step into)",
      );
    }
    if (this.busy)
      return reply(
        "o rulare e în curs: continuă (F5) până se termină, apoi scrie",
      );
    const agent = /^\/agent\s+(.+)$/u.exec(text);
    if (agent) {
      const found = this.ws?.findAgent(agent[1]!.replace(/^@/, ""));
      if (found) this.agent = found;
      return reply(
        found ? `vorbești cu ${found.name}` : `nu găsesc ${agent[1]}`,
      );
    }
    const run = /^\/run\s+(@\S+)\s*([\s\S]*)$/u.exec(text);
    reply("");
    if (run) {
      const target = this.find(run[1]!);
      if (!target) this.print(`nu găsesc ${run[1]}`, "stderr");
      else await this.exec(() => this.rt!.run(target, run[2] ?? ""));
    } else await this.message(text);
  }

  protected override disconnectRequest(
    response: DebugProtocol.DisconnectResponse,
  ): void {
    this.dbg.detach();
    this.sendResponse(response);
    this.sendEvent(new TerminatedEvent());
    if (this.exitOnDisconnect) setTimeout(() => process.exit(0), 50);
  }
}

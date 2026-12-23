import { basename } from "node:path";
import { createInterface } from "node:readline";
import chalk from "chalk";
import { commands, reportProblems } from "./commands.ts";
import { renderMarkdown } from "./markdown.ts";
import { SYMBOLS } from "@genesis/kn-dsl";
import {
  createComposer,
  createMatcher,
  DryRunProvider,
  loadWorkspace,
  MEMORY_MIN_TURNS,
  proposeMemories,
  Runtime,
  userTurns,
  restoreSession,
  saveSession,
  sessionProgram,
  summarizeSession,
  type SessionPlace,
  type Agent,
  type Beat,
  type Composer,
  type DebugHooks,
  type Habitat,
  type LlmProvider,
  type Message,
  type JournalEntry,
  type PromptRecord,
  type RunResult,
  type Song,
  type Workspace,
} from "@genesis/core";
import { play, saveSong, stop } from "./player.ts";

/** Ce se poate schimba la o sesiune: clasificatorul `≈` și debugger-ul (VS Code). */
export interface SessionOptions {
  matcher?: LlmProvider;
  matchModel?: string;
  debug?: DebugHooks;
}

/** Starea unei sesiuni REPL. */
export class Session {
  ws: Workspace;
  runtime: Runtime;
  habitat: Habitat | null = null;
  agent: Agent | null = null;
  showTrace = false;
  /** Ce s-a trimis la LLM la ultima rulare (pentru `/prompt`). */
  lastPrompts: PromptRecord[] = [];
  /** Numele sesiunii salvate sau reluate (la ieșire se salvează tot acolo). */
  sessionName: string | undefined;
  /** Ultima intrare din jurnal la ultima salvare: dacă e alta, sesiunea are ceva nou. */
  savedAt: JournalEntry | undefined;
  readonly llm: LlmProvider;
  readonly defaultModel: string;
  /** Cine judecă `≈` (și la /dry: trierea e reală, ca simularea să arate ce s-ar alege). */
  readonly matcher: LlmProvider;
  readonly matchModel: string | undefined;
  /** Cine cântă un `💬(format: "song")` (Lyria prin OpenRouter); fără el, doar versurile. */
  readonly composer: Composer | undefined;
  /** Debugger-ul din VS Code: se oprește în orice runtime al sesiunii, și în simulări. */
  readonly debug: DebugHooks | undefined;

  private constructor(
    ws: Workspace,
    llm: LlmProvider,
    defaultModel: string,
    options: SessionOptions = {},
  ) {
    this.ws = ws;
    this.llm = llm;
    this.defaultModel = defaultModel;
    this.matcher = options.matcher ?? createMatcher(llm);
    this.matchModel =
      options.matchModel ??
      (process.env.GENESIS_TRIAGE_MODEL?.trim() || undefined);
    this.debug = options.debug;
    // fără cheie reală (mock), nici muzică: un cântec ar costa fără ca agenții să vorbească
    this.composer = llm.name === "mock" ? undefined : createComposer();
    this.runtime = this.createRuntime();
    this.selectDefaults();
  }

  static async open(
    root: string,
    llm: LlmProvider,
    defaultModel: string,
    options: SessionOptions = {},
  ): Promise<Session> {
    return new Session(
      await loadWorkspace(root, { code: true }),
      llm,
      defaultModel,
      options,
    );
  }

  /** Habitatul și agentul activ, pentru o sesiune salvată. */
  place(): SessionPlace {
    return {
      ...(this.habitat && { habitat: this.habitat.id }),
      ...(this.agent && { agent: this.agent.key }),
    };
  }

  /** Ceva nou în jurnal de la ultima salvare sau reluare (o sesiune goală nu se salvează). */
  get unsaved(): boolean {
    const last = this.runtime.journal.at(-1);
    return last !== undefined && last !== this.savedAt;
  }

  /** Ce s-a întâmplat până acum (de ex. salutul de la pornire) nu cere o salvare. */
  settled(): void {
    this.savedAt = this.runtime.journal.at(-1);
  }

  /** Marchează sesiunea ca salvată (sau tocmai reluată) sub un nume. */
  saved(name: string): void {
    this.sessionName = name;
    this.savedAt = this.runtime.journal.at(-1);
  }

  /** Salvează sesiunea, cu un rezumat nou scris de LLM (fără el, dacă LLM-ul nu răspunde). */
  async save(name?: string): Promise<{ file: string; summary?: string }> {
    let summary: string | undefined;
    // rezumatul e al capitolului curent: unul abia început n-are ce rezuma
    if (this.runtime.chapterJournal().length)
      try {
        summary = await summarizeSession(
          this.runtime,
          this.llm,
          this.defaultModel,
        );
      } catch (err) {
        console.log(
          chalk.yellow(`  ⚠ rezumatul nu s-a putut scrie: ${errorText(err)}`),
        );
      }
    const file = await saveSession(
      this.ws,
      this.runtime,
      this.place(),
      name ?? this.sessionName,
      new Date(),
      summary,
    );
    this.saved(basename(file, ".kn"));
    await this.remember(basename(file, ".kn"));
    return { file, ...(summary && { summary }) };
  }

  /**
   * Memoria (habitatul cu `memorie: true`): rezumatul sesiunii intră direct, amintirile
   * propuse ajung ciorne în drafts/memorie/. O sesiune scurtă (un test, un salut) nu lasă nimic.
   */
  async remember(session: string, force = false): Promise<void> {
    if (!force && userTurns(this.runtime) < MEMORY_MIN_TURNS) return;
    try {
      const result = await proposeMemories(
        this.ws,
        this.runtime,
        session,
        this.llm,
        this.defaultModel,
      );
      if (!result) return;
      if (result.digest)
        console.log(
          chalk.dim(
            `  Memorie: ${result.digest.update ? "rezumatul sesiunii, actualizat" : "rezumatul sesiunii"} (@${result.digest.id}): ${result.digest.title}`,
          ),
        );
      for (const d of result.drafts)
        console.log(
          `  ${chalk.green(d.update ? "actualizare propusă" : "amintire propusă")} ${chalk.bold(d.slug)}: ${d.title}`,
        );
      if (result.drafts.length)
        console.log(
          chalk.dim(
            "  Le vezi în drafts/memorie/; /amintiri accept <slug> sau /amintiri respinge <slug>.",
          ),
        );
      for (const why of result.skipped)
        console.log(chalk.dim(`  (propunere lăsată deoparte: ${why})`));
    } catch (err) {
      console.log(
        chalk.yellow(`  ⚠ memoria nu s-a putut scrie: ${errorText(err)}`),
      );
    }
  }

  /** Un capitol nou la reluarea sesiunii, cu data: îl poți redenumi cu `/chapter`. */
  resumeChapter(now = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, "0");
    const title = `Reluare ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    this.runtime.newChapter(title);
    return this.runtime.chapters.at(-1)!.title;
  }

  /**
   * O simulare: workspace-ul citit din nou de pe disc (cu ce ai schimbat în .kn),
   * sesiunea copiată în el și un LLM care nu răspunde. Sesiunea adevărată nu se schimbă.
   */
  async simulate(
    act: (ws: Workspace, rt: Runtime) => Promise<RunResult>,
  ): Promise<{ result: RunResult; ws: Workspace; problems: string[] }> {
    const ws = await loadWorkspace(this.ws.root, { code: true });
    const rt = new Runtime(ws, {
      llm: new DryRunProvider(),
      defaultModel: this.defaultModel,
      matcher: this.matcher,
      ...(this.matchModel && { matchModel: this.matchModel }),
      ...(this.debug && { debug: this.debug }),
    });
    rt.habitat = this.habitat?.id;
    // aceeași tură și aceleași zaruri ca sesiunea: simularea le consumă pe o copie
    rt.setClock(this.runtime.clock());
    if (this.runtime.player && ws.players.has(this.runtime.player))
      rt.setPlayer(this.runtime.player);
    const problems = [...ws.problems];
    if (this.runtime.journal.length) {
      const paper = sessionProgram(
        this.ws,
        this.runtime,
        this.place(),
        "simulare",
        new Date(),
      ).body[0];
      if (paper?.kind === "command")
        problems.push(...restoreSession(ws, rt, paper).problems);
      const chapter = this.runtime.chapters.at(-1)!.title;
      if (rt.chapters.at(-1)!.title !== chapter) rt.newChapter(chapter);
    }
    return { result: await act(ws, rt), ws, problems };
  }

  /**
   * Reîncarcă workspace-ul. Sesiunea (stare, jurnal pe capitole, conversații) trece în
   * cel nou, ca program KN în memorie, la fel ca la /session load. Întoarce ce nu s-a
   * putut relua (agenți sau entități care nu mai există).
   */
  async reload(): Promise<string[]> {
    const habitat = this.habitat?.id;
    const agent = this.agent?.key;
    const old = { ws: this.ws, rt: this.runtime };
    const chapter = old.rt.chapters.at(-1)!.title;
    const snapshot = old.rt.journal.length
      ? sessionProgram(old.ws, old.rt, this.place(), "reload", new Date())
      : undefined;
    this.ws = await loadWorkspace(this.ws.root, { code: true });
    this.runtime = this.createRuntime();
    this.habitat = (habitat && this.ws.habitats.get(habitat)) || null;
    this.agent = (agent && this.ws.agents.get(agent)) || null;
    this.selectDefaults();
    const paper = snapshot?.body[0];
    if (!paper || paper.kind !== "command") return [];
    const { problems } = restoreSession(this.ws, this.runtime, paper);
    // un capitol abia început (încă gol) nu e în program: rămâne capitolul curent
    if (this.runtime.chapters.at(-1)!.title !== chapter)
      this.runtime.newChapter(chapter);
    this.savedAt = this.runtime.journal.at(-1);
    return problems;
  }

  private createRuntime(): Runtime {
    return new Runtime(this.ws, {
      llm: this.llm,
      defaultModel: this.defaultModel,
      matcher: this.matcher,
      ...(this.matchModel && { matchModel: this.matchModel }),
      ...(this.composer && { composer: this.composer }),
      ...(this.debug && { debug: this.debug }),
    });
  }

  /** Schimbă habitatul activ (și `@HABITAT` din runtime). */
  setHabitat(habitat: Habitat | null): void {
    this.habitat = habitat;
    this.runtime.habitat = habitat?.id;
  }

  /**
   * Implicit: habitatul și agentul marcați `main: true`; altfel primul habitat și primul
   * agent care răspunde la mesaje (`INPUT`).
   */
  private selectDefaults(): void {
    this.setHabitat(
      this.habitat ??
        this.ws.mainHabitats()[0] ??
        this.ws.habitats.values().next().value ??
        null,
    );
    const agents = [...this.ws.agents.values()];
    this.agent ??=
      this.ws.mainAgents()[0] ??
      agents.find((a) => a.events(this.ws).includes("INPUT")) ??
      agents[0] ??
      null;
  }
}

/** Afișează mesajele unei rulări (și drumul prin arbore, cu `/trace`). */
export async function showResult(
  session: Session,
  result: RunResult,
): Promise<void> {
  session.lastPrompts = result.prompts.length
    ? result.prompts
    : session.lastPrompts;
  if (session.showTrace && result.trace.length)
    console.log(chalk.dim(result.trace.join("\n")));
  // fiecare mesaj are momentul lui în scenă, în aceeași ordine: între ele apar
  // didascaliile (stări schimbate, evenimente), ca să se vadă ce a rulat programul
  let i = 0;
  for (const b of result.beats) {
    if (b.kind === "line") {
      const m = result.messages[i++];
      if (m) showMessage(m, result);
    } else showDirection(b);
  }
  for (const m of result.messages.slice(i)) showMessage(m, result);
  if (result.messages.length || result.beats.length) console.log();
  // cântecele: se salvează în music/ și pornesc (după ce s-au afișat toate mesajele)
  for (const m of result.messages)
    if (m.song?.performance) await listen(session, m.song);
}

function showMessage(m: Message, result: RunResult): void {
  if (m.verses) return showMusical(m, result);
  if (m.song) return showSong(m, m.song);
  const label = m.type === "Note" ? "bilet" : m.type;
  const type = m.type && m.type !== "Reply" ? chalk.dim(` (${label})`) : "";
  const llm = m.generated ? "" : chalk.dim(" 📂");
  console.log(
    `\n👤 ${chalk.bold(m.from)} ${chalk.dim("→")} ${m.to}${type}${llm}\n${renderMarkdown(m.text)}`,
  );
}

/** O didascalie: ce s-a schimbat în scenă între două replici. */
function showDirection(b: Beat): void {
  if (b.kind === "state")
    console.log(
      chalk.dim.italic(`  · ${b.owner}: ${b.key} = ${String(b.value)}`),
    );
  else if (b.kind === "event")
    console.log(chalk.dim.italic(`  · 📡 ${b.event}`));
}

/** Un musical: replicile scenei (fixe) împletite cu strofele generate. */
function showMusical(m: Message, result: RunResult): void {
  const title = result.scene ? ` · ${result.scene}` : "";
  console.log(
    `\n🎵 ${chalk.bold(m.from)}${chalk.dim(` (${m.type ?? "Musical"})${title}`)}`,
  );
  const sing = (after: number) => {
    for (const v of m.verses!.filter((v) => v.after === after))
      console.log(chalk.magenta(v.lines.map((l) => `    ♪ ${l}`).join("\n")));
  };
  sing(0);
  for (const b of result.beats) {
    if (b.kind === "line" && b.text !== m.text) {
      const first = b.text.split("\n");
      console.log(
        chalk.dim(`  ${b.from} → ${b.to}: `) + first.join(chalk.dim(" / ")),
      );
    } else if (b.kind !== "line") {
      // didascalii: ce se schimbă în scenă, ca strofele să aibă de ce să se agațe
      showDirection(b);
    }
    sing(b.n);
  }
}

/** Un cântec: titlul, stilul, apoi părțile cu versurile (cele cântate, dacă le avem). */
function showSong(m: Message, song: Song): void {
  const sung = song.performance;
  const title = sung?.title ?? song.title;
  const sections = sung?.sections ?? song.sections;
  console.log(
    `\n🎵 ${chalk.bold(title)}${chalk.dim(` · ${m.from}${sung ? ` · cântat de ${sung.model}` : ""}`)}`,
  );
  if (song.style) console.log(chalk.dim.italic(`  ${song.style}`));
  for (const s of sections) {
    if (!s.lines.length && !s.note) continue;
    console.log(
      chalk.cyan(`\n  [${s.part}]`) +
        (s.note ? chalk.dim.italic(` ${s.note}`) : ""),
    );
    for (const line of s.lines) console.log(chalk.magenta(`    ♪ ${line}`));
  }
  if (song.error)
    console.log(chalk.yellow(`\n  (nu s-a putut cânta: ${song.error})`));
}

/** Salvează cântecul în music/ și îl pornește cu playerul (`GENESIS_PLAYER`). */
async function listen(session: Session, song: Song): Promise<void> {
  let file: string | undefined;
  try {
    file = await saveSong(session.ws.root, song);
  } catch (err) {
    console.log(chalk.red(`Cântecul nu s-a putut salva: ${errorText(err)}`));
    return;
  }
  if (!file) return;
  const seconds = song.performance?.seconds;
  const length = seconds
    ? ` · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
    : "";
  const player = play(file, (message) =>
    console.log(chalk.yellow(`  ${message}`)),
  );
  console.log(
    chalk.dim(
      `  🎧 ${session.ws.rel(file)}${length}${player ? ` · cântă cu ${player[0]} (/music stop îl oprește)` : " · GENESIS_PLAYER=off: doar salvat"}\n`,
    ),
  );
}

function prompt(session: Session): string {
  const where = [session.habitat?.name ?? "—", session.agent?.name ?? "—"].join(
    "/",
  );
  // cu jucători, promptul spune cine scrie: „genesis[…] Kurt›”
  const player = session.runtime.player
    ? ` ${chalk.cyan(session.runtime.speaker())}`
    : "";
  return `${chalk.green("genesis")}${chalk.dim(`[${where}]`)}${player}${chalk.green("›")} `;
}

/**
 * Tab în consolă: comenzile `/...`; `\\nume` → simbolul (`\\approx` → ≈, `\\chat` → 💬,
 * ca în editor); `@parțial` → id-urile din workspace.
 */
export function completer(line: string, ws?: Workspace): [string[], string] {
  if (line.startsWith("/") && !line.includes(" ")) {
    const hits = Object.keys(commands)
      .map((c) => `/${c}`)
      .filter((c) => c.startsWith(line));
    return [hits, line];
  }
  const symbol = /\\([\p{L}_]*)$/u.exec(line);
  if (symbol) {
    const partial = symbol[1]!.toLowerCase();
    const found = (ws?.language.symbols ?? SYMBOLS).filter((s) =>
      s.words.some((w) => w.startsWith(partial)),
    );
    // unul singur: îl scrie; mai multe: le arată după nume, ca să alegi
    if (found.length === 1) return [[found[0]!.symbol], symbol[0]];
    return [
      found.map(
        (s) => `\\${s.words.find((w) => w.startsWith(partial))} ${s.symbol}`,
      ),
      symbol[0],
    ];
  }
  const id = /@([\p{L}\p{N}_-]*)$/u.exec(line);
  if (id && ws) {
    const partial = id[1]!.toUpperCase();
    const ids = [...new Set([...ws.entities.keys(), ...ws.agents.keys()])]
      .filter((k) => k.toUpperCase().startsWith(partial))
      .sort()
      .map((k) => `@${k}`);
    return [ids, id[0]];
  }
  return [[], line];
}

/** Pornirea sesiunii: problemele workspace-ului, LLM-ul și programul de start din index.kn. */
export async function startSession(session: Session): Promise<void> {
  reportProblems(session);
  const llmNote =
    session.llm.name === "mock"
      ? chalk.yellow(
          " (fără OPENROUTER_API_KEY sau GENESIS_LLM_URL — răspunsuri simulate)",
        )
      : "";
  console.log(chalk.dim(`  LLM: ${session.llm.name}`) + llmNote + "\n");

  // §5.2: comenzile de top cu ➡️ din index.kn pornesc la încărcare
  await showResult(session, await session.runtime.start());
  // salutul programului de pornire nu e o conversație: fără nimic altceva, nu se salvează
  session.settled();
}

/** Bucla principală: comenzi `/...` sau text liber trimis agentului activ. */
export async function startRepl(session: Session): Promise<void> {
  await startSession(session);

  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    completer: (line: string) => completer(line, session.ws),
    historySize: 200,
  });
  let closed = false;
  rl.on("close", () => (closed = true));
  rl.on("SIGINT", () => rl.close());
  rl.setPrompt(prompt(session));
  rl.prompt();

  for await (const raw of rl) {
    const line = raw.trim();
    if (line) {
      const result = await handle(session, line);
      if (result === "exit") break;
    }
    if (closed) continue; // stdin s-a închis (ex: input din pipe) — procesăm restul liniilor
    rl.setPrompt(prompt(session));
    rl.prompt();
  }
  rl.close();
  stop();
  await autosave(session);
  console.log(chalk.dim("La revedere. Krakoa așteaptă."));
}

/** La ieșire: dacă s-a întâmplat ceva de la ultima salvare, sesiunea ajunge în sessions/. */
async function autosave(session: Session): Promise<void> {
  if (!session.unsaved) return;
  try {
    const { file } = await session.save();
    console.log(
      chalk.dim(
        `Sesiunea s-a salvat în ${session.ws.rel(file)} (o reiei cu /session load ${basename(file, ".kn")}).`,
      ),
    );
  } catch (err) {
    console.log(chalk.red(`Sesiunea nu s-a putut salva: ${errorText(err)}`));
  }
}

/** Un rând din consolă: o comandă `/...` sau un mesaj (cu adresare, ca în terminal). */
export async function handle(
  session: Session,
  line: string,
): Promise<"exit" | void> {
  if (line.startsWith("/")) {
    const [name = "", ...args] = line.slice(1).split(/\s+/);
    // „/explică” și „/explica”: comenzile sunt scrise fără diacritice
    const command =
      commands[name] ?? commands[name.normalize("NFD").replace(/\p{M}/gu, "")];
    if (!command)
      return void console.log(
        chalk.red(`Comandă necunoscută: /${name}. Vezi /help.`),
      );
    try {
      return await command.run(session, args);
    } catch (err) {
      return void console.log(chalk.red(`Eroare: ${errorText(err)}`));
    }
  }

  // „Kurt: ...”: scrie jucătorul Kurt (și rămâne el, ca la /joc Kurt)
  const spoken = session.ws.spokenBy(line);
  if (spoken) {
    if (spoken.player.id !== session.runtime.player)
      console.log(chalk.dim(`  (scrie ${spoken.player.name})`));
    session.runtime.setPlayer(spoken.player.id);
    line = spoken.text;
  }

  // „@deadpool ...” sau „Deadpool, ...”: doar acest mesaj merge la alt agent
  const addressed = session.ws.addressed(line);
  const agent = addressed?.agent ?? session.agent;
  if (!agent)
    return void console.log(
      chalk.yellow("Niciun agent activ. Adaugă un 👤(agent: ...) în index."),
    );
  if (addressed && addressed.agent !== session.agent)
    console.log(chalk.dim(`  → ${agent.name}`));

  try {
    const result = await session.runtime.input(agent, addressed?.text ?? line);
    await showResult(session, result);
    if (!result.messages.length)
      console.log(
        chalk.dim(
          `(${agent.name} nu a spus nimic — ${result.status}; vezi /trace)`,
        ),
      );
  } catch (err) {
    console.log(chalk.red(`Eroare: ${errorText(err)}`));
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

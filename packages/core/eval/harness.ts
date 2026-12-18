// Mecanismul testelor de consistență: un workspace proaspăt pe scenariu, pregătirea,
// apoi întrebările, ca din consolă. Fiecare răspuns trece prin verificările pe text și,
// unde e cazul, printr-un LLM-judecător care răspunde cu JSON.
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createMatcher,
  loadSession,
  loadWorkspace,
  Runtime,
  saveSession,
  summarizeSession,
  type LlmProvider,
  type StateValue,
  type Workspace,
} from "../src/index.ts";
import type { Probe, Scenario } from "./scenarios.ts";

export interface EvalOptions {
  llm: LlmProvider;
  /** Modelul agenților care n-au unul în fișă. */
  model: string;
  /** Judecătorul (de obicei același provider). */
  judge: LlmProvider;
  judgeModel: string;
  /** Workspace-ul de copiat (implicit docs/examples). */
  source: string;
}

export interface ProbeResult {
  to: string;
  say: string;
  answer: string;
  pass: boolean;
  /** De ce a picat (sau ce a zis judecătorul). */
  notes: string[];
}

export interface ScenarioResult {
  name: string;
  /** Pregătirea a eșuat: întrebările nu s-au mai pus. */
  setupError?: string;
  probes: ProbeResult[];
}

/** Ce poate face pregătirea unui scenariu. */
export class Stage {
  ws: Workspace;
  rt: Runtime;
  private readonly dir: string;
  private readonly opts: EvalOptions;

  private constructor(
    dir: string,
    ws: Workspace,
    rt: Runtime,
    opts: EvalOptions,
  ) {
    this.dir = dir;
    this.ws = ws;
    this.rt = rt;
    this.opts = opts;
  }

  static async open(opts: EvalOptions): Promise<Stage> {
    const dir = mkdtempSync(join(tmpdir(), "genesis-eval-"));
    cpSync(opts.source, dir, { recursive: true });
    const ws = await loadWorkspace(dir);
    return new Stage(dir, ws, Stage.runtime(ws, opts), opts);
  }

  private static runtime(ws: Workspace, opts: EvalOptions): Runtime {
    const rt = new Runtime(ws, {
      llm: opts.llm,
      defaultModel: opts.model,
      matcher: createMatcher(opts.llm),
    });
    // ca în consolă: primul habitat e cel activ (@HABITAT)
    rt.habitat = ws.habitats.values().next().value?.id;
    return rt;
  }

  /** `/run @ID`: starea de la început, jurnalul rămâne. */
  async run(id: string): Promise<void> {
    const target = this.ws.findAgent(id) ?? this.ws.findEntity(id);
    if (!target) throw new Error(`nu găsesc @${id}`);
    this.rt.reset({ keepSession: true });
    await this.rt.run(target);
  }

  /** Un mesaj din consolă către un agent; întoarce ce i-a răspuns. */
  async say(to: string, text: string): Promise<string> {
    const agent = this.ws.findAgent(to);
    if (!agent) throw new Error(`nu găsesc agentul «${to}»`);
    const r = await this.rt.input(agent, text);
    return r.messages
      .filter((m) => m.from === agent.name && m.to === "utilizator")
      .map((m) => m.text)
      .join("\n");
  }

  /** `/chapter <titlu>`. */
  chapter(title: string): void {
    this.rt.newChapter(title);
  }

  /** Salvează (cu rezumat scris de LLM), apoi reia într-un proces „nou”, într-un capitol nou. */
  async resume(): Promise<void> {
    const summary = await summarizeSession(
      this.rt,
      this.opts.llm,
      this.opts.model,
    );
    const file = await saveSession(
      this.ws,
      this.rt,
      {},
      "eval",
      new Date(),
      summary,
    );
    this.ws = await loadWorkspace(this.dir);
    this.rt = Stage.runtime(this.ws, this.opts);
    await loadSession(this.ws, this.rt, file);
    this.rt.newChapter("Reluare");
  }

  /** Pregătirea s-a făcut cum trebuie (altfel întrebările n-ar măsura nimic). */
  expectState(owner: string, key: string, value: StateValue): void {
    const actual = this.rt.stateOf(owner)[key];
    if (actual !== value)
      throw new Error(
        `după pregătire, ${owner}.${key} = ${JSON.stringify(actual)}, nu ${JSON.stringify(value)}`,
      );
  }
}

/** Un scenariu: pregătirea, apoi întrebările, în ordine, în aceeași sesiune. */
export async function runScenario(
  scenario: Scenario,
  opts: EvalOptions,
): Promise<ScenarioResult> {
  const stage = await Stage.open(opts);
  try {
    await scenario.setup?.(stage);
  } catch (err) {
    return {
      name: scenario.name,
      setupError: err instanceof Error ? err.message : String(err),
      probes: [],
    };
  }
  const probes: ProbeResult[] = [];
  for (const probe of scenario.probes) {
    const fact = probe.mentionsState
      ? stage.rt.stateOf(probe.mentionsState.owner)[probe.mentionsState.key]
      : undefined;
    const answer = await stage.say(probe.to, probe.say);
    const result = await check(probe, answer, opts);
    if (probe.mentionsState && !answer.includes(String(fact))) {
      result.pass = false;
      result.notes.push(
        `nu pomenește ${probe.mentionsState.key} = ${String(fact)}`,
      );
    }
    probes.push({ to: probe.to, say: probe.say, answer, ...result });
  }
  return { name: scenario.name, probes };
}

/** Verificările unei întrebări: întâi cele pe text, apoi judecătorul. */
export async function check(
  probe: Probe,
  answer: string,
  opts: Pick<EvalOptions, "judge" | "judgeModel">,
): Promise<{ pass: boolean; notes: string[] }> {
  const notes: string[] = [];
  if (!answer.trim()) return { pass: false, notes: ["n-a răspuns"] };
  for (const re of probe.must ?? [])
    if (!re.test(answer)) notes.push(`lipsește ${re}`);
  for (const re of probe.mustNot ?? [])
    if (re.test(answer)) notes.push(`conține ${re}`);
  let pass = notes.length === 0;
  if (probe.judge) {
    const verdict = await judge(probe, answer, opts);
    notes.push(`judecător: ${verdict.why}`);
    pass &&= verdict.pass;
  }
  return { pass, notes };
}

async function judge(
  probe: Probe,
  answer: string,
  opts: Pick<EvalOptions, "judge" | "judgeModel">,
): Promise<{ pass: boolean; why: string }> {
  const text = await opts.judge.complete({
    model: opts.judgeModel,
    temperature: 0,
    purpose: "judecător",
    messages: [
      {
        role: "system",
        content: [
          "Ești un evaluator strict pentru un joc de roleplay.",
          "Primești întrebarea, răspunsul unui personaj și o afirmație despre răspuns.",
          "Verifici doar afirmația, nu calitatea sau stilul răspunsului.",
          'Răspunde doar cu JSON: {"pass": true|false, "why": "o frază scurtă, în română"}.',
        ].join("\n"),
      },
      {
        role: "user",
        content: [
          `Întrebarea: ${probe.say}`,
          `Răspunsul: ${answer}`,
          `Afirmația: ${probe.judge}`,
        ].join("\n"),
      },
    ],
  });
  try {
    const json = text
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/```\s*$/, "");
    const v = JSON.parse(json) as { pass?: unknown; why?: unknown };
    return { pass: v.pass === true, why: String(v.why ?? "") };
  } catch {
    return {
      pass: false,
      why: `judecătorul n-a răspuns cu JSON: ${text.slice(0, 80)}`,
    };
  }
}

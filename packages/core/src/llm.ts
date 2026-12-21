import {
  decisionQuestions,
  MATCH_FORMAT,
  mockMatchAnswer,
  type JudgeRequest,
  type Match,
} from "./semantic.ts";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  /** La ce folosește apelul, pentru `/cost`: „agent”, „triere”, „bilet”, „rezumat”… */
  purpose?: string;
}

/** Orice backend LLM (OpenRouter, mock, ...). */
export interface LlmProvider {
  readonly name: string;
  complete(request: CompletionRequest): Promise<string>;
  /**
   * Un model de decizie: judecă direct descrierile (`≈`, RECALL după sens), cu un scor pe
   * fiecare. Fără ea, judecata trece printr-un prompt de chat (`judgeMatches`).
   */
  judge?(request: JudgeRequest): Promise<Match[]>;
  /** Ce a consumat (pentru `/cost`), dacă providerul ține socoteala. */
  readonly usage?: UsageMeter;
}

/** Un rând din `/cost`: apelurile unui scop, pe un model. */
export interface UsageRow {
  purpose: string;
  model: string;
  calls: number;
  /** Tokenii trimiși (prompt) și primiți (răspuns). */
  prompt: number;
  completion: number;
  /** Costul în dolari, dacă serverul îl raportează (OpenRouter). */
  cost?: number;
  /** Tokenii sunt estimați (serverul nu i-a raportat): ~4 caractere pe token. */
  estimated?: boolean;
}

/** Socoteala unui provider: tokeni și cost, pe scop și model. */
export class UsageMeter {
  private readonly rows = new Map<string, UsageRow>();
  /** De când se ține socoteala (pornire sau `/cost reset`). */
  since = new Date();

  add(entry: Omit<UsageRow, "calls">): void {
    const key = `${entry.purpose}\u0000${entry.model}`;
    const row = this.rows.get(key) ?? {
      purpose: entry.purpose,
      model: entry.model,
      calls: 0,
      prompt: 0,
      completion: 0,
    };
    row.calls++;
    row.prompt += entry.prompt;
    row.completion += entry.completion;
    if (entry.cost !== undefined) row.cost = (row.cost ?? 0) + entry.cost;
    if (entry.estimated) row.estimated = true;
    this.rows.set(key, row);
  }

  entries(): UsageRow[] {
    return [...this.rows.values()];
  }

  reset(): void {
    this.rows.clear();
    this.since = new Date();
  }
}

/** Tokenii unui text, estimați: ~4 caractere pe token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Simularea (`/dry`): nu apelează nimic, doar ține locul răspunsului. Promptul a fost
 * deja construit și înregistrat de runtime când ajunge aici.
 */
export class DryRunProvider implements LlmProvider {
  readonly name = "simulare";
  static readonly ANSWER = "(simulat: LLM-ul n-a fost apelat)";

  async complete(): Promise<string> {
    return DryRunProvider.ANSWER;
  }
}

/**
 * Providerul, după mediu:
 * - `GENESIS_LLM_URL`: un server compatibil OpenAI (Ollama, LM Studio, llama.cpp…),
 *   de exemplu `http://localhost:11434/v1`; `GENESIS_LLM_KEY` dacă cere cheie;
 *   `GENESIS_LLM_MODEL` forțează modelul (agenții cu `model:` de OpenRouter nu-l au local);
 * - altfel OpenRouter, dacă există `OPENROUTER_API_KEY`;
 * - altfel mock.
 */
export function createProvider(
  env: NodeJS.ProcessEnv = process.env,
): LlmProvider {
  const url = env.GENESIS_LLM_URL?.trim();
  if (url)
    return new OpenAICompatibleProvider({
      url,
      key: env.GENESIS_LLM_KEY?.trim() || undefined,
      model: env.GENESIS_LLM_MODEL?.trim() || undefined,
    });
  const key = env.OPENROUTER_API_KEY?.trim();
  return key ? new OpenRouterProvider(key) : new MockProvider();
}

/**
 * Clasificatorul pentru `≈` (vezi semantic.ts): implicit același provider ca agenții.
 * Cu `GENESIS_TRIAGE_URL` (+ `GENESIS_TRIAGE_KEY`), un server separat, de exemplu un
 * model mic în Ollama, ca trierea să nu coste; modelul îl dă `GENESIS_TRIAGE_MODEL`.
 */
export function createMatcher(
  fallback: LlmProvider,
  env: NodeJS.ProcessEnv = process.env,
): LlmProvider {
  // un model de decizie OpenRouter: plătești doar intrarea, răspunsul e o probabilitate
  const decisions = env.GENESIS_TRIAGE_DECISIONS?.trim();
  const key = env.GENESIS_TRIAGE_KEY?.trim() || env.OPENROUTER_API_KEY?.trim();
  if (decisions && key) return new DecisionsProvider({ key, model: decisions });
  const url = env.GENESIS_TRIAGE_URL?.trim();
  if (!url) return fallback;
  return new OpenAICompatibleProvider({
    url,
    key: env.GENESIS_TRIAGE_KEY?.trim() || undefined,
    model: env.GENESIS_TRIAGE_MODEL?.trim() || undefined,
  });
}

// ── API compatibil OpenAI (OpenRouter, Ollama, LM Studio…) ──────────────

interface ChatResponse {
  choices?: { message?: { content?: string } }[];
  error?: { message?: string } | string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
}

/** Client minimal pentru orice API `/chat/completions` compatibil OpenAI, fără SDK. */
export class OpenAICompatibleProvider implements LlmProvider {
  readonly name: string;
  readonly usage = new UsageMeter();
  private readonly endpoint: string;
  private readonly key: string | undefined;
  private readonly model: string | undefined;
  private readonly extra: Record<string, unknown>;

  constructor({
    url,
    key,
    model,
    name,
    extra,
  }: {
    /** Adresa de bază, de exemplu `http://localhost:11434/v1`. */
    url: string;
    key?: string | undefined;
    /** Dacă e dat, înlocuiește modelul cerut de agent. */
    model?: string | undefined;
    name?: string;
    /** Câmpuri în plus în cerere (OpenRouter: `usage: { include: true }`, pentru cost). */
    extra?: Record<string, unknown>;
  }) {
    const base = url.replace(/\/+$/, "");
    this.endpoint = base.endsWith("/chat/completions")
      ? base
      : `${base}/chat/completions`;
    this.key = key;
    this.model = model;
    this.extra = extra ?? {};
    this.name =
      name ?? `${new URL(this.endpoint).host}${model ? ` · ${model}` : ""}`;
  }

  async complete({
    model,
    messages,
    temperature = 0.4,
    purpose = "altele",
  }: CompletionRequest): Promise<string> {
    let res: Response;
    try {
      res = await fetch(this.endpoint, {
        method: "POST",
        headers: {
          ...(this.key && { Authorization: `Bearer ${this.key}` }),
          "Content-Type": "application/json",
          "X-Title": "GenesisAI",
        },
        body: JSON.stringify({
          model: this.model ?? model,
          messages,
          temperature,
          ...this.extra,
        }),
      });
    } catch (err) {
      throw new Error(
        `${this.name}: nu răspunde (${(err as Error).message}). Serverul e pornit?`,
        { cause: err },
      );
    }
    const body = (await res.json().catch(() => ({}))) as ChatResponse;
    if (!res.ok) {
      const message =
        typeof body.error === "string" ? body.error : body.error?.message;
      throw new Error(
        `${this.name} ${res.status}: ${message ?? res.statusText}`,
      );
    }
    const content = body.choices?.[0]?.message?.content;
    if (content === undefined)
      throw new Error(`${this.name}: răspuns fără conținut`);
    const u = body.usage;
    const reported = u?.prompt_tokens !== undefined;
    this.usage.add({
      purpose,
      model: this.model ?? model,
      prompt: reported
        ? (u.prompt_tokens ?? 0)
        : estimateTokens(messages.map((m) => m.content).join("\n")),
      completion: reported
        ? (u.completion_tokens ?? 0)
        : estimateTokens(content),
      ...(typeof u?.cost === "number" && { cost: u.cost }),
      ...(!reported && { estimated: true }),
    });
    return content;
  }
}

/** OpenRouter: API-ul compatibil OpenAI de la openrouter.ai. */
export class OpenRouterProvider extends OpenAICompatibleProvider {
  constructor(apiKey: string) {
    super({
      url: "https://openrouter.ai/api/v1",
      key: apiKey,
      name: "openrouter",
      // OpenRouter spune și costul fiecărui apel (pentru /cost)
      extra: { usage: { include: true } },
    });
  }
}

// ── OpenRouter Decisions: modele de decizie ─────────────────────────────

/** Răspunsul `POST /api/v1/decisions` (doar ce folosim). */
interface DecisionsResponse {
  model?: string;
  answers?: Record<string, { type?: string; noul?: number } | undefined>;
  usage?: { input_tokens?: number; output_tokens?: number; cost?: number };
  error?: { message?: string } | string;
}

/** Câte întrebări pleacă într-o cerere (API-ul nu spune o limită; ținem cererile mici). */
const DECISIONS_BATCH = 50;
/** De câte ori reîncercăm la 429 (limită de rată), cu așteptare crescătoare. */
const DECISIONS_RETRIES = 3;

/**
 * Un model de decizie prin OpenRouter Decisions API (de exemplu `upstage/solar-decide`):
 * mesajul pleacă o dată (`state`), iar fiecare descriere e o întrebare da/nu (`noul`), cu
 * probabilitatea lui „da” ca scor. Se plătesc doar tokenii de intrare. Nu generează text:
 * agenții vorbesc tot prin providerul lor.
 */
export class DecisionsProvider implements LlmProvider {
  readonly name: string;
  readonly usage = new UsageMeter();
  private readonly key: string;
  private readonly model: string;
  private readonly endpoint: string;
  private readonly fetcher: typeof fetch;

  constructor({
    key,
    model,
    url = "https://openrouter.ai/api/v1/decisions",
    fetcher = fetch,
  }: {
    key: string;
    model: string;
    url?: string;
    /** Pentru teste. */
    fetcher?: typeof fetch;
  }) {
    this.key = key;
    this.model = model;
    this.endpoint = url;
    this.fetcher = fetcher;
    this.name = `decisions · ${model}`;
  }

  complete(): Promise<string> {
    return Promise.reject(
      new Error(`${this.name}: un model de decizie nu scrie text, doar judecă`),
    );
  }

  async judge({
    text,
    descriptions,
    mode = "route",
    purpose = "triere",
  }: JudgeRequest): Promise<Match[]> {
    const questions = decisionQuestions(descriptions, mode);
    const out: Match[] = [];
    for (let start = 0; start < questions.length; start += DECISIONS_BATCH) {
      const batch = questions.slice(start, start + DECISIONS_BATCH);
      const body = await this.post({
        model: this.model,
        state: text,
        questions: Object.fromEntries(
          batch.map((q, i) => [`d${start + i + 1}`, { type: "noul", ...q }]),
        ),
      });
      batch.forEach((_, i) => {
        const p = body.answers?.[`d${start + i + 1}`]?.noul;
        // un refuz sau o întrebare fără răspuns: nu se potrivește
        out.push({
          score: typeof p === "number" ? Math.max(0, Math.min(1, p)) : 0,
        });
      });
      const u = body.usage;
      this.usage.add({
        purpose,
        model: body.model ?? this.model,
        prompt: u?.input_tokens ?? estimateTokens(text),
        completion: u?.output_tokens ?? 0,
        ...(typeof u?.cost === "number" && { cost: u.cost }),
        ...(u?.input_tokens === undefined && { estimated: true }),
      });
    }
    return out;
  }

  private async post(payload: unknown): Promise<DecisionsResponse> {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetcher(this.endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.key}`,
            "Content-Type": "application/json",
            "X-Title": "GenesisAI",
          },
          body: JSON.stringify(payload),
        });
      } catch (err) {
        throw new Error(
          `${this.name}: nu răspunde (${(err as Error).message})`,
          { cause: err },
        );
      }
      if (res.status === 429 && attempt < DECISIONS_RETRIES) {
        const after = Number(res.headers.get("retry-after"));
        const wait =
          Number.isFinite(after) && after > 0
            ? after * 1000
            : 500 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, Math.min(wait, 10_000)));
        continue;
      }
      const body = (await res.json().catch(() => ({}))) as DecisionsResponse;
      if (!res.ok) {
        const message =
          typeof body.error === "string" ? body.error : body.error?.message;
        throw new Error(
          `${this.name} ${res.status}: ${message ?? res.statusText}`,
        );
      }
      return body;
    }
  }
}

// ── Muzică: un model care cântă versurile ───────────────────────────────

/** Ce primește un model de muzică: versurile și stilul, deja puse într-un prompt. */
export interface CompositionRequest {
  prompt: string;
  /** Pentru `/cost` (implicit „cântec”). */
  purpose?: string;
}

/** Ce întoarce: audio-ul și textul trimis lângă el (descrierea, versurile cântate). */
export interface Composition {
  audio: Uint8Array;
  format: "mp3";
  model: string;
  text: string;
}

/** Un model de muzică (Lyria prin OpenRouter); vezi `createComposer`. */
export interface Composer {
  readonly name: string;
  readonly model: string;
  readonly usage?: UsageMeter;
  compose(request: CompositionRequest): Promise<Composition>;
}

/** Cât așteptăm un cântec (generarea durează zeci de secunde). */
const COMPOSE_TIMEOUT = 5 * 60_000;

/** O bucată din fluxul SSE de la `/chat/completions` cu `modalities: ["audio", "text"]`. */
interface AudioChunk {
  choices?: {
    delta?: {
      content?: string;
      audio?: { data?: string; transcript?: string };
    };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  error?: { message?: string } | string;
}

/**
 * Un model de muzică prin OpenRouter (implicit `google/lyria-4`): cererea e un chat cu
 * `modalities: ["audio", "text"]` și `stream: true`; audio-ul vine în bucăți base64, iar
 * textul (descrierea și versurile cântate) în `delta.content`.
 */
export class OpenRouterComposer implements Composer {
  readonly name: string;
  readonly model: string;
  readonly usage = new UsageMeter();
  private readonly key: string;
  private readonly endpoint: string;
  private readonly fetcher: typeof fetch;
  private readonly timeout: number;

  constructor({
    key,
    model,
    url = "https://openrouter.ai/api/v1/chat/completions",
    fetcher = fetch,
    timeout = COMPOSE_TIMEOUT,
  }: {
    key: string;
    model: string;
    url?: string;
    /** Pentru teste. */
    fetcher?: typeof fetch;
    timeout?: number;
  }) {
    this.key = key;
    this.model = model;
    this.endpoint = url;
    this.fetcher = fetcher;
    this.timeout = timeout;
    this.name = `muzică · ${model}`;
  }

  async compose({
    prompt,
    purpose = "cântec",
  }: CompositionRequest): Promise<Composition> {
    let res: Response;
    try {
      res = await this.fetcher(this.endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.key}`,
          "Content-Type": "application/json",
          "X-Title": "GenesisAI",
        },
        body: JSON.stringify({
          model: this.model,
          modalities: ["audio", "text"],
          stream: true,
          usage: { include: true },
          messages: [{ role: "user", content: prompt }],
        }),
        signal: AbortSignal.timeout(this.timeout),
      });
    } catch (err) {
      throw new Error(`${this.name}: nu răspunde (${(err as Error).message})`, {
        cause: err,
      });
    }
    if (!res.ok || !res.body) {
      const body = (await res.json().catch(() => ({}))) as AudioChunk;
      const message =
        typeof body.error === "string" ? body.error : body.error?.message;
      throw new Error(
        `${this.name} ${res.status}: ${message ?? res.statusText}`,
      );
    }
    // fiecare bucată base64 se decodează separat: lipite ca text, se strică la padding
    const parts: Uint8Array[] = [];
    let text = "";
    let usage: AudioChunk["usage"];
    let buffer = "";
    const decoder = new TextDecoder();
    const take = (line: string) => {
      if (!line.startsWith("data:")) return;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") return;
      let chunk: AudioChunk;
      try {
        chunk = JSON.parse(data) as AudioChunk;
      } catch {
        return;
      }
      if (chunk.error) {
        const message =
          typeof chunk.error === "string" ? chunk.error : chunk.error.message;
        throw new Error(`${this.name}: ${message ?? "eroare"}`);
      }
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      if (choice?.finish_reason === "error")
        throw new Error(`${this.name}: generarea a eșuat`);
      const delta = choice?.delta;
      if (delta?.audio?.data)
        parts.push(Uint8Array.from(Buffer.from(delta.audio.data, "base64")));
      if (typeof delta?.content === "string") text += delta.content;
    };
    for await (const piece of res.body as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(piece, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        take(buffer.slice(0, nl).trim());
        buffer = buffer.slice(nl + 1);
      }
    }
    take(buffer.trim());
    const audio = Buffer.concat(parts);
    if (!audio.length) throw new Error(`${this.name}: răspuns fără audio`);
    this.usage.add({
      purpose,
      model: this.model,
      prompt: usage?.prompt_tokens ?? estimateTokens(prompt),
      completion: usage?.completion_tokens ?? 0,
      ...(typeof usage?.cost === "number" && { cost: usage.cost }),
      ...(usage?.prompt_tokens === undefined && { estimated: true }),
    });
    return {
      audio: new Uint8Array(audio),
      format: "mp3",
      model: this.model,
      text,
    };
  }
}

/** Modelul de muzică implicit (OpenRouter, ~$0.10 un cântec). */
export const DEFAULT_MUSIC_MODEL = "google/lyria-4";

/**
 * Modelul de muzică, după mediu: `GENESIS_MUSIC_MODEL` (implicit `google/lyria-4`), cu
 * cheia `GENESIS_MUSIC_KEY` sau `OPENROUTER_API_KEY`. Fără cheie sau cu
 * `GENESIS_MUSIC=off`, niciunul: un `💬(format: "song")` dă doar versurile.
 */
export function createComposer(
  env: NodeJS.ProcessEnv = process.env,
): Composer | undefined {
  if (/^(off|0|false|nu)$/i.test(env.GENESIS_MUSIC?.trim() ?? ""))
    return undefined;
  const key = env.GENESIS_MUSIC_KEY?.trim() || env.OPENROUTER_API_KEY?.trim();
  if (!key) return undefined;
  return new OpenRouterComposer({
    key,
    model: env.GENESIS_MUSIC_MODEL?.trim() || DEFAULT_MUSIC_MODEL,
  });
}

// ── Mock ─────────────────────────────────────────────────────────────────

/**
 * LLM fals, determinist: rezumă ce ar fi primit modelul. Folosit automat
 * când lipsește OPENROUTER_API_KEY și în teste.
 */
interface MockData {
  scene?: {
    beats: { n: number; kind: string; from?: string; text?: string }[];
  };
}

export class MockProvider implements LlmProvider {
  readonly name = "mock";
  /** Socoteala, cu tokeni estimați și cost 0 (ca /cost să meargă și fără cheie). */
  readonly usage = new UsageMeter();

  async complete(request: CompletionRequest): Promise<string> {
    const text = this.answer(request);
    this.usage.add({
      purpose: request.purpose ?? "altele",
      model: request.model,
      prompt: estimateTokens(request.messages.map((m) => m.content).join("\n")),
      completion: estimateTokens(text),
      cost: 0,
      estimated: true,
    });
    return text;
  }

  private answer({ model, messages }: CompletionRequest): string {
    const system = messages.find((m) => m.role === "system")?.content ?? "";
    const lines = system.split("\n");
    const user = messages.findLast((m) => m.role === "user")?.content ?? "";
    const data = lines[lines.indexOf("Date:") + 1];
    let parsed: MockData = {};
    if (lines.includes("Date:") && data) {
      try {
        parsed = JSON.parse(data) as MockData;
      } catch {
        // blocul de date nu e JSON: nu contează pentru mock
      }
    }
    // Memoria (memory.ts): rezumatul e primul mesaj al omului; „ține minte: X” devine o
    // amintire nouă în primul grup
    if (system.includes("Format: răspunde doar cu JSON, memoria:")) {
      const said = [
        ...user.matchAll(/^\[[^\]]*\] utilizator → [^:]+: (.+)$/gm),
      ].map((m) => m[1]!);
      const keep = said
        .map((t) => /ține minte: (.+)/i.exec(t)?.[1])
        .filter((t): t is string => !!t);
      const slug = (t: string) =>
        `ctx-${t
          .normalize("NFD")
          .replace(/\p{M}/gu, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .split("-")
          .slice(0, 3)
          .join("-")}`;
      return JSON.stringify({
        digest: said.length ? { title: "Sesiune", text: said[0] } : null,
        points: keep.map((t) => ({
          slug: slug(t),
          title: t,
          text: t,
          group: 1,
        })),
      });
    }
    // O notiță de habitat (write.ts): un .md cu titlul X
    if (
      system.includes("Format: răspunde doar cu JSON, o notiță de habitat:")
    ) {
      const what = /^De notat: (.+)$/m.exec(user)?.[1] ?? "notiță";
      const slug =
        what
          .normalize("NFD")
          .replace(/\p{M}/gu, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .split("-")
          .slice(0, 3)
          .join("-") || "notita";
      return JSON.stringify({
        slug,
        title: what,
        keys: ["test"],
        summary: what,
        text: `- ${what}`,
      });
    }
    // O notiță (write.ts): „De notat: X” devine o amintire cu titlul X
    if (system.includes("Format: răspunde doar cu JSON, o notiță:")) {
      const what = /^De notat: (.+)$/m.exec(user)?.[1] ?? "notiță";
      const slug = what
        .normalize("NFD")
        .replace(/\p{M}/gu, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .split("-")
        .slice(0, 3)
        .join("-");
      return JSON.stringify({
        slug: slug || "notita",
        title: what,
        text: what,
        group: 1,
        tags: ["test"],
      });
    }
    // Potrivirea după sens (`≈`): pe cuvinte, fără LLM
    if (system.includes(MATCH_FORMAT)) return mockMatchAnswer(user);
    // Trierea unei notițe (/card): un subiect, din numele fișierului, cu primele două
    // rânduri; o notiță cu „balast” în nume e numai balast
    if (system.includes("Format: răspunde doar cu JSON, o triere:")) {
      const file = /^### Fișier: (.+)$/m.exec(user)?.[1] ?? "notita.md";
      const base = file.split("/").at(-1)!.replace(/\.md$/, "");
      const numbered = [...user.matchAll(/^\[(\d+)\] /gm)].map((m) =>
        Number(m[1]),
      );
      if (/balast/i.test(base) || !numbered.length)
        return JSON.stringify({ items: [] });
      const [kind, name] = base.includes("_")
        ? (base.split("_", 2) as [string, string])
        : ["agent", base];
      return JSON.stringify({
        items: [{ kind, name, from: numbered.slice(0, 2) }],
      });
    }
    // O fișă de personaj (/card): numele din primul titlu, primele rânduri ca fapte
    if (system.includes("Format: răspunde doar cu JSON, o fișă:")) {
      const lines = user.split("\n");
      const title = lines.find((l) => l.startsWith("###")) ?? "Personaj";
      const name =
        title.replace(/^#+/, "").split(":").at(-1)!.trim() || "Personaj";
      const numbered = lines
        .map((l) => /^\[(\d+)\] (.+)$/.exec(l))
        .filter((m): m is RegExpExecArray => !!m)
        .slice(0, 2);
      return JSON.stringify({
        name,
        facts: numbered.map((m) => ({ text: m[2], from: [Number(m[1])] })),
      });
    }
    // O scenă compilată dintr-o sesiune: fiecare replică din jurnal devine un moment
    if (system.includes("Format: răspunde doar cu JSON, o scenă:")) {
      const beats = user
        .split("\n")
        .map((l) => /^\[[^\]]*\] (.+?) → (.+?)(?: \([^)]*\))?: (.+)$/.exec(l))
        .filter((m): m is RegExpExecArray => !!m)
        .map((m) => ({
          who: m[1] === "utilizator" ? "user" : m[1],
          to: m[2] === "utilizator" ? "user" : m[2],
          say: m[3],
        }));
      return JSON.stringify({ title: "Sesiune", cast: [], beats });
    }
    // Un cântec cerut (💬 format: "song"): o strofă din replici și un refren
    if (
      lines.some((l) => l.startsWith('Format: răspunde doar cu JSON: {"title"'))
    ) {
      const said = (parsed.scene?.beats ?? [])
        .filter((b) => b.kind === "line")
        .map((b) => `${b.from}: ${(b.text ?? "").split("\n")[0]}`);
      return JSON.stringify({
        title: "Cântecul mock",
        style: "mock: folk-rock, acoustic guitar",
        sections: [
          { part: "Verse", lines: said.length ? said : ["(nicio replică)"] },
          { part: "Chorus", lines: [`(mock · ${model})`] },
        ],
      });
    }
    // Strofe cerute (💬 format: "verses"): câte una după fiecare replică
    if (lines.some((l) => l.startsWith("Format: răspunde doar cu JSON"))) {
      const verses = (parsed.scene?.beats ?? [])
        .filter((b) => b.kind === "line")
        .map((b) => ({
          after: b.n,
          lines: [`(${b.from} cântă: ${(b.text ?? "").split("\n")[0]})`],
        }));
      return JSON.stringify(verses);
    }
    // cunoștințele: o secțiune „## Titlu” pe intrare (prompt.ts)
    const start = system.indexOf("\nCe știi pentru mesajul acesta");
    const known = start < 0 ? "" : system.slice(start).split("\n\nDate:\n")[0]!;
    const context = known.match(/^## /gm)?.length ?? 0;
    return [
      `[mock · ${model}] ${lines[0] ?? ""}`,
      ...lines
        .filter((l) => l.startsWith("Instrucțiune:"))
        .map((l) => `  ${l}`),
      context ? `  Context: ${context} element(e)` : null,
      `  Mesaj: ${user}`,
    ]
      .filter((l) => l !== null)
      .join("\n");
  }
}

import { MATCH_FORMAT, mockMatchAnswer } from "./semantic.ts";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
}

/** Orice backend LLM (OpenRouter, mock, ...). */
export interface LlmProvider {
  readonly name: string;
  complete(request: CompletionRequest): Promise<string>;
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
}

/** Client minimal pentru orice API `/chat/completions` compatibil OpenAI, fără SDK. */
export class OpenAICompatibleProvider implements LlmProvider {
  readonly name: string;
  private readonly endpoint: string;
  private readonly key: string | undefined;
  private readonly model: string | undefined;

  constructor({
    url,
    key,
    model,
    name,
  }: {
    /** Adresa de bază, de exemplu `http://localhost:11434/v1`. */
    url: string;
    key?: string | undefined;
    /** Dacă e dat, înlocuiește modelul cerut de agent. */
    model?: string | undefined;
    name?: string;
  }) {
    const base = url.replace(/\/+$/, "");
    this.endpoint = base.endsWith("/chat/completions")
      ? base
      : `${base}/chat/completions`;
    this.key = key;
    this.model = model;
    this.name =
      name ?? `${new URL(this.endpoint).host}${model ? ` · ${model}` : ""}`;
  }

  async complete({
    model,
    messages,
    temperature = 0.4,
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
    });
  }
}

// ── Mock ─────────────────────────────────────────────────────────────────

/**
 * LLM fals, determinist: rezumă ce ar fi primit modelul. Folosit automat
 * când lipsește OPENROUTER_API_KEY și în teste.
 */
interface MockData {
  context?: unknown[];
  scene?: {
    beats: { n: number; kind: string; from?: string; text?: string }[];
  };
}

export class MockProvider implements LlmProvider {
  readonly name = "mock";

  async complete({ model, messages }: CompletionRequest): Promise<string> {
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
    const context = parsed.context?.length ?? 0;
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

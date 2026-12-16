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

/** OpenRouter dacă există cheie, altfel mock. */
export function createProvider(
  env: NodeJS.ProcessEnv = process.env,
): LlmProvider {
  const key = env.OPENROUTER_API_KEY?.trim();
  return key ? new OpenRouterProvider(key) : new MockProvider();
}

// ── OpenRouter ───────────────────────────────────────────────────────────

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

interface OpenRouterResponse {
  choices?: { message?: { content?: string } }[];
  error?: { message?: string };
}

/** Client minimal pentru API-ul OpenRouter (compatibil OpenAI), fără SDK. */
export class OpenRouterProvider implements LlmProvider {
  readonly name = "openrouter";
  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async complete({
    model,
    messages,
    temperature = 0.4,
  }: CompletionRequest): Promise<string> {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
        "X-Title": "GenesisAI",
      },
      body: JSON.stringify({ model, messages, temperature }),
    });
    const body = (await res.json().catch(() => ({}))) as OpenRouterResponse;
    if (!res.ok) {
      throw new Error(
        `OpenRouter ${res.status}: ${body.error?.message ?? res.statusText}`,
      );
    }
    const content = body.choices?.[0]?.message?.content;
    if (content === undefined)
      throw new Error("OpenRouter: răspuns fără conținut");
    return content;
  }
}

// ── Mock ─────────────────────────────────────────────────────────────────

/**
 * LLM fals, determinist: descrie ce ar fi primit modelul. Folosit automat
 * când lipsește OPENROUTER_API_KEY și în teste.
 */
export class MockProvider implements LlmProvider {
  readonly name = "mock";

  async complete({ model, messages }: CompletionRequest): Promise<string> {
    const system = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content);
    const user = messages.findLast((m) => m.role === "user")?.content ?? "";
    const task = system.find((s) => s.startsWith("Sarcina:"));
    const context = system.find((s) => s.startsWith("Context:"));
    return [
      `[mock · ${model}]`,
      task ? `  ${task}` : null,
      context
        ? `  Context: ${context.split("\n").filter((l) => l.startsWith("- [")).length} element(e)`
        : null,
      `  Mesaj: ${user}`,
    ]
      .filter(Boolean)
      .join("\n");
  }
}

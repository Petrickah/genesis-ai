import type { CompletionRequest, LlmProvider } from "./provider.ts";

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

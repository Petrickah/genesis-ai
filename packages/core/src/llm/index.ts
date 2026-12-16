import { MockProvider } from "./mock.ts";
import { OpenRouterProvider } from "./openrouter.ts";
import type { LlmProvider } from "./provider.ts";

export { MockProvider } from "./mock.ts";
export { OpenRouterProvider } from "./openrouter.ts";
export type {
  ChatMessage,
  CompletionRequest,
  LlmProvider,
} from "./provider.ts";

/** OpenRouter dacă există cheie, altfel mock. */
export function createProvider(
  env: NodeJS.ProcessEnv = process.env,
): LlmProvider {
  const key = env.OPENROUTER_API_KEY?.trim();
  return key ? new OpenRouterProvider(key) : new MockProvider();
}

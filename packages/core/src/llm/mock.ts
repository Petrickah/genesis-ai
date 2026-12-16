import type { CompletionRequest, LlmProvider } from "./provider.ts";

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

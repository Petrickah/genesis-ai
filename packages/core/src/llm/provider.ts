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

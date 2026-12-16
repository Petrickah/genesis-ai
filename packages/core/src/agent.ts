import {
  getAttributeStrings,
  type AgentDecl,
  type BehaviorNode,
} from "@genesis/kn-dsl/legacy";
import { tick, type Blackboard, type Status } from "./behavior.ts";
import type { Habitat } from "./workspace.ts";
import type { ChatMessage, LlmProvider } from "./llm.ts";

export interface AgentRunOptions {
  habitat: Habitat | null;
  llm: LlmProvider;
  defaultModel: string;
}

export interface AgentRunResult {
  status: Status;
  output: string;
  trace: string[];
}

/** Comportamentul implicit al unui agent fără behavior tree: întreabă LLM-ul direct. */
const DEFAULT_BEHAVIOR: BehaviorNode = {
  kind: "action",
  verb: "ask",
  args: [],
  span: { line: 0, col: 0 },
};

/** Un agent încărcat dintr-o declarație 🧬, cu memorie de conversație. */
export class Agent {
  readonly decl: AgentDecl;
  readonly file: string;
  readonly history: ChatMessage[] = [];

  constructor(decl: AgentDecl, file: string) {
    this.decl = decl;
    this.file = file;
  }

  get name(): string {
    return this.decl.name;
  }

  get role(): string {
    return getAttributeStrings(this.decl, "role")[0] ?? "";
  }

  model(fallback: string): string {
    return getAttributeStrings(this.decl, "model")[0] ?? fallback;
  }

  async run(input: string, opts: AgentRunOptions): Promise<AgentRunResult> {
    const bb: Blackboard = {
      input,
      habitat: opts.habitat,
      context: [],
      outputs: [],
      trace: [],
    };
    const status = await tick(this.decl.behavior ?? DEFAULT_BEHAVIOR, bb, {
      llm: opts.llm,
      model: this.model(opts.defaultModel),
      persona: this.decl.persona,
      history: this.history,
    });
    const output = bb.outputs.join("\n\n");
    this.history.push({ role: "user", content: input });
    if (output) this.history.push({ role: "assistant", content: output });
    return { status, output, trace: bb.trace };
  }
}

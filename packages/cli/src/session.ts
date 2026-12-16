import {
  loadWorkspace,
  type Agent,
  type Habitat,
  type LlmProvider,
  type Workspace,
} from "@genesis/core";

/** Starea unei sesiuni REPL. */
export class Session {
  ws: Workspace;
  habitat: Habitat | null = null;
  agent: Agent | null = null;
  showTrace = false;
  readonly llm: LlmProvider;
  readonly defaultModel: string;

  private constructor(ws: Workspace, llm: LlmProvider, defaultModel: string) {
    this.ws = ws;
    this.llm = llm;
    this.defaultModel = defaultModel;
    this.selectDefaults();
  }

  static async open(
    root: string,
    llm: LlmProvider,
    defaultModel: string,
  ): Promise<Session> {
    return new Session(await loadWorkspace(root), llm, defaultModel);
  }

  async reload(): Promise<void> {
    const habitat = this.habitat?.name;
    const agent = this.agent?.name;
    this.ws = await loadWorkspace(this.ws.root);
    this.habitat = (habitat && this.ws.habitats.get(habitat)) || null;
    this.agent = (agent && this.ws.agents.get(agent)) || null;
    this.selectDefaults();
  }

  private selectDefaults(): void {
    this.habitat ??= this.ws.habitats.values().next().value ?? null;
    this.agent ??= this.ws.agents.values().next().value ?? null;
  }
}

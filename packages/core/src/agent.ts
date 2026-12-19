import { getAttr, getId, type Command, type Node } from "@genesis/kn-dsl";
import { declarationsOf, isRule, sourcesOf } from "./inherit.ts";
import type { ChatMessage } from "./llm.ts";
import { attrText, commandsOf, E, type Workspace } from "./workspace.ts";

/** Un agent: `👤(agent: "Nume", id: @ID, model: "...") { ... }`. */
export class Agent {
  readonly cmd: Command;
  /** Fișierul .kn în care e scris. */
  readonly file: string;
  /** Conversația cu utilizatorul (doar mesajele `💬(to: @USER)`). */
  /** Conversația directă din consolă, cu capitolul fiecărui mesaj (vezi Runtime.chapters). */
  readonly history: (ChatMessage & { chapter?: number })[] = [];

  constructor(cmd: Command, file: string) {
    this.cmd = cmd;
    this.file = file;
  }

  get id(): string | undefined {
    return getId(this.cmd);
  }

  get name(): string {
    return attrText(this.cmd, "agent") ?? this.id ?? "?";
  }

  /** Cheia agentului în workspace și în starea runtime-ului: id-ul, sau numele. */
  get key(): string {
    return this.id ?? this.name;
  }

  get model(): string | undefined {
    return attrText(this.cmd, "model");
  }

  /**
   * `temperature: 0.2`: cât de liber răspunde modelul (0 = același răspuns, 1+ = variat).
   * Lipsă = valoarea implicită a provider-ului.
   */
  get temperature(): number | undefined {
    const t = getAttr(this.cmd, "temperature");
    return typeof t === "number" ? t : undefined;
  }

  /** Celelalte nume ale agentului: datele lui `👤(...) [ "Wade Wilson", "Wade" ]`. */
  get aliases(): string[] {
    return (this.cmd.data ?? []).filter(
      (v): v is string => typeof v === "string",
    );
  }

  /** Numele și alias-urile. */
  get names(): string[] {
    return [this.name, ...this.aliases];
  }

  /** Pașii proprii ai agentului (`➡️ ...` și `➡️ @ID` din corp). */
  steps(ws: Workspace): Node[] {
    return ws.children(this.cmd).filter((n) => n.kind === "call" || n.step);
  }

  /**
   * Declarațiile agentului (fără `➡️`), cu cele moștenite prin
   * `🔗(type: "Inheritance") [ @TEMPLATE ]`. Ce declară agentul are prioritate.
   */
  declarations(ws: Workspace): Command[] {
    return declarationsOf(this.cmd, ws);
  }

  /** Agentul și template-urile din care moștenește (în ordine, fără repetări). */
  sources(ws: Workspace): Command[] {
    return sourcesOf(this.cmd, ws);
  }

  /** Regulile: `⚓️` cu `event:` sau `condition:` și `🔀` cu `on:`. */
  rules(ws: Workspace): Command[] {
    // și regulile din rolurile lui în scene: `👤(actor: @ID) { ⚓️(...) }`
    const roles = ws
      .rolesOf(this)
      .flatMap((r) => commandsOf(ws.children(r)).filter((c) => !c.step));
    return [...this.declarations(ws), ...roles].filter(isRule);
  }

  /** Evenimentele la care reacționează (pentru afișare). */
  events(ws: Workspace): string[] {
    return [
      ...new Set(
        this.rules(ws)
          .map((r) => getAttr(r, r.emoji === E.select ? "on" : "event"))
          .filter((v): v is string => typeof v === "string"),
      ),
    ];
  }
}

export { isRule, lineageOf, type Lineage } from "./inherit.ts";

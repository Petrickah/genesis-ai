import {
  canonicalKey,
  getAttr,
  getId,
  isRef,
  type Command,
  type Node,
} from "@genesis/kn-dsl";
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
    return declarationsOf(this.cmd, ws, new Set());
  }

  /** Agentul și template-urile din care moștenește (în ordine, fără repetări). */
  sources(ws: Workspace): Command[] {
    const seen: Command[] = [];
    const visit = (cmd: Command) => {
      if (seen.includes(cmd)) return;
      seen.push(cmd);
      for (const link of commandsOf(ws.children(cmd)).filter(isInheritance))
        for (const ref of link.data ?? []) {
          const template = isRef(ref)
            ? ws.entities.get(ref.ref[0]!)
            : undefined;
          if (template) visit(template.cmd);
        }
    };
    visit(this.cmd);
    return seen;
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

export function isRule(cmd: Command): boolean {
  if (cmd.emoji === E.anchor)
    return (
      getAttr(cmd, "event") !== undefined ||
      getAttr(cmd, "condition") !== undefined
    );
  return cmd.emoji === E.select && getAttr(cmd, "on") !== undefined;
}

function isInheritance(cmd: Command): boolean {
  return cmd.emoji === E.link && attrText(cmd, "type") === "Inheritance";
}

/**
 * Semnătura după care o declarație proprie o înlocuiește pe cea moștenită:
 * același emoji și aceeași primă cheie (`🧩(stance: ...)`), sau aceeași variabilă `📌`.
 * Regulile și intrările cu `id` nu se înlocuiesc, se adună.
 */
function signature(cmd: Command): string | null {
  if (cmd.emoji === E.state) return `${E.state}:${attrText(cmd, "set") ?? ""}`;
  if (getId(cmd) || isRule(cmd) || cmd.emoji === E.anchor) return null;
  return `${cmd.emoji}:${canonicalKey(cmd.attrs?.[0]?.key ?? "")}`;
}

function declarationsOf(
  cmd: Command,
  ws: Workspace,
  seen: Set<Command>,
): Command[] {
  seen.add(cmd);
  const own = commandsOf(ws.children(cmd)).filter((c) => !c.step);
  const inherited: Command[] = [];
  for (const link of own.filter(isInheritance)) {
    for (const ref of link.data ?? []) {
      const template = isRef(ref) ? ws.entities.get(ref.ref[0]!) : undefined;
      if (template && !seen.has(template.cmd))
        inherited.push(...declarationsOf(template.cmd, ws, seen));
    }
  }
  const taken = new Set(own.map(signature).filter((s) => s !== null));
  return [
    ...inherited.filter((c) => {
      const sig = signature(c);
      return sig === null || !taken.has(sig);
    }),
    ...own.filter((c) => !isInheritance(c)),
  ];
}

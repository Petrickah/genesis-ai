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
 * O legătură `🔗` se înlocuiește doar cu aceeași legătură (același tip, aceleași ținte):
 * legăturile se adună. Regulile și intrările cu `id` nu se înlocuiesc, se adună.
 */
function signature(cmd: Command): string | null {
  if (cmd.emoji === E.state) return `${E.state}:${attrText(cmd, "set") ?? ""}`;
  if (cmd.emoji === E.link)
    return `${E.link}:${attrText(cmd, "type") ?? ""}:${(cmd.data ?? [])
      .map((v) => (isRef(v) ? v.ref.join("::") : String(v)))
      .join(",")}`;
  if (getId(cmd) || isRule(cmd) || cmd.emoji === E.anchor) return null;
  return `${cmd.emoji}:${canonicalKey(cmd.attrs?.[0]?.key ?? "")}`;
}

/** De unde vine fiecare declarație a unui agent (vezi `/explică`). */
export interface Lineage {
  /** Ce intră în fișă, în ordine; `from` e template-ul, sau `null` dacă e proprie. */
  kept: { cmd: Command; from: Command | null }[];
  /** Declarațiile din template înlocuite de una proprie (`by`). */
  replaced: { cmd: Command; from: Command; by: Command }[];
  /** Pașii `➡️` din template: nu se moștenesc. */
  ignored: { node: Node; from: Command }[];
}

export function lineageOf(
  cmd: Command,
  ws: Workspace,
  seen: Set<Command> = new Set(),
): Lineage {
  seen.add(cmd);
  const own = commandsOf(ws.children(cmd)).filter((c) => !c.step);
  const result: Lineage = { kept: [], replaced: [], ignored: [] };
  const inherited: { cmd: Command; from: Command }[] = [];
  for (const link of own.filter(isInheritance)) {
    for (const ref of link.data ?? []) {
      const template = isRef(ref) ? ws.entities.get(ref.ref[0]!) : undefined;
      if (!template || seen.has(template.cmd)) continue;
      const sub = lineageOf(template.cmd, ws, seen);
      inherited.push(
        ...sub.kept.map((k) => ({ cmd: k.cmd, from: k.from ?? template.cmd })),
      );
      result.replaced.push(...sub.replaced);
      result.ignored.push(
        ...sub.ignored,
        ...ws
          .children(template.cmd)
          .filter((n) => n.kind === "call" || n.step)
          .map((node) => ({ node, from: template.cmd })),
      );
    }
  }
  const taken = new Map<string, Command>();
  for (const c of own) {
    const sig = signature(c);
    if (sig !== null && !taken.has(sig)) taken.set(sig, c);
  }
  for (const i of inherited) {
    const sig = signature(i.cmd);
    const by = sig === null ? undefined : taken.get(sig);
    if (by) result.replaced.push({ ...i, by });
    else result.kept.push(i);
  }
  for (const c of own)
    if (!isInheritance(c)) result.kept.push({ cmd: c, from: null });
  return result;
}

function declarationsOf(
  cmd: Command,
  ws: Workspace,
  seen: Set<Command>,
): Command[] {
  return lineageOf(cmd, ws, seen).kept.map((k) => k.cmd);
}

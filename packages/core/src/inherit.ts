// Moștenirea: orice entitate (👤 🧠 🔓 📄 🧱 ...) poate lua declarațiile altora prin
// `🔗(type: "Inheritance") [ @MODEL, ... ]`. Ce declară entitatea are prioritate: o
// declarație proprie o înlocuiește pe cea moștenită cu aceeași semnătură. Pașii `➡️` nu se
// moștenesc. Un model marcat `template: true` (sau `👤(template: ...)`) nu rulează și nu
// apare în căutări: există doar ca să fie moștenit.
import {
  canonicalKey,
  getAttr,
  getId,
  isRef,
  type Command,
  type Node,
} from "@genesis/kn-dsl";
import { commandName } from "./language.ts";
import { facetName } from "./members.ts";
import { attrText, commandsOf, E, type Workspace } from "./workspace.ts";

/** `🔗(type: "Inheritance") [ ... ]`. */
export function isInheritance(cmd: Command): boolean {
  return cmd.emoji === E.link && attrText(cmd, "type") === "Inheritance";
}

/** Un model: `template: true` pe orice entitate, sau `👤(template: "Nume")`. */
export function isTemplate(cmd: Command): boolean {
  const t = getAttr(cmd, "template");
  return t !== undefined && t !== false;
}

/** `prompt: false`: date de execuție, care nu intră singure în prompt. */
export function isHidden(cmd: Command): boolean {
  return getAttr(cmd, "prompt") === false;
}

/** O regulă: `⚓️` cu `event:` sau `condition:` și `🔀` cu `on:`. */
export function isRule(cmd: Command): boolean {
  if (cmd.emoji === E.anchor)
    return (
      getAttr(cmd, "event") !== undefined ||
      getAttr(cmd, "condition") !== undefined
    );
  return cmd.emoji === E.select && getAttr(cmd, "on") !== undefined;
}

/**
 * Semnătura după care o declarație proprie o înlocuiește pe cea moștenită:
 * - aceeași variabilă `📌`, același parametru `📥`, aceeași valoare `🔹`;
 * - o fațetă cu schemă: același emoji și același nume (`🩺(type: "Utility")`);
 * - altfel, același emoji și același nume (`commandName`): `🧩(stance: "Relaxed")` și
 *   `🧩(stance: "Maximum Effort")` se adună; fără nume scris, numele implicit (`🔑` e „Keys”),
 *   deci `🔑[…]` îl înlocuiește pe cel moștenit, iar `🔑(keys: "Beast")[…]` se adaugă.
 *
 * O legătură `🔗` se înlocuiește doar cu aceeași legătură (legăturile se adună). Regulile,
 * regulile de zar `🎯` și intrările cu `id` nu se înlocuiesc, se adună.
 */
function signature(cmd: Command, ws: Workspace): string | null {
  if (cmd.emoji === E.state) return `${E.state}:${attrText(cmd, "set") ?? ""}`;
  if (cmd.emoji === E.link)
    return `${E.link}:${attrText(cmd, "type") ?? ""}:${(cmd.data ?? [])
      .map((v) => (isRef(v) ? v.ref.join("::") : String(v)))
      .join(",")}`;
  if (cmd.emoji === E.param) {
    const param = attrText(cmd, "param");
    return param ? `${E.param}:${canonicalKey(param)}` : `${E.param}:[]`;
  }
  if (cmd.emoji === "🔹") return `🔹:${attrText(cmd, "key") ?? ""}`;
  // un RECALL în fișă: câte unul pe țintă (al agentului îl înlocuiește pe al modelului)
  if (cmd.emoji === E.op) {
    const target = getAttr(cmd, "target");
    return `${E.op}:${attrText(cmd, "op") ?? ""}:${isRef(target) ? target.ref.join("::") : String(target ?? "")}`;
  }
  if (getId(cmd) || isRule(cmd) || cmd.emoji === E.anchor || cmd.emoji === "🎯")
    return null;
  // principiile, avertismentele și notele cu titlu sunt mai multe: se înlocuiesc după titlu
  // (⚖️(intent: "Rol") nu șterge legile moștenite, ⚖️(intent: "Lege 1") o înlocuiește pe a ei)
  const first = cmd.attrs?.[0];
  if (
    first &&
    typeof first.value === "string" &&
    (cmd.emoji === "⚖" ||
      cmd.emoji === "☢" ||
      (cmd.emoji === E.note && canonicalKey(first.key) === "type"))
  )
    return `${cmd.emoji}:${canonicalKey(first.key)}:${first.value.trim().toLowerCase()}`;
  if (ws.language.facet(cmd.emoji)) {
    const name = facetName(cmd, ws.language);
    return name ? `${cmd.emoji}:${name}` : null;
  }
  const name = commandName(cmd, ws.language);
  if (name) return `${cmd.emoji}:${name.value.trim().toLowerCase()}`;
  return `${cmd.emoji}:${canonicalKey(cmd.attrs?.[0]?.key ?? "")}`;
}

/** Modelele moștenite direct de o comandă, în ordinea din `🔗`. */
export function parentsOf(cmd: Command, ws: Workspace): Command[] {
  const out: Command[] = [];
  for (const link of commandsOf(ws.children(cmd)).filter(
    (c) => !c.step && isInheritance(c),
  ))
    for (const ref of link.data ?? []) {
      const parent = isRef(ref) ? ws.entities.get(ref.ref[0]!)?.cmd : undefined;
      if (parent && !out.includes(parent)) out.push(parent);
    }
  return out;
}

/** Comanda și modelele din care moștenește, în ordine, fără repetări. */
export function sourcesOf(cmd: Command, ws: Workspace): Command[] {
  const seen: Command[] = [];
  const visit = (c: Command) => {
    if (seen.includes(c)) return;
    seen.push(c);
    for (const p of parentsOf(c, ws)) visit(p);
  };
  visit(cmd);
  return seen;
}

/** De unde vine fiecare declarație a unei entități (vezi `/explică`). */
export interface Lineage {
  /** Ce intră în fișă, în ordine; `from` e modelul, sau `null` dacă e proprie. */
  kept: { cmd: Command; from: Command | null }[];
  /** Declarațiile din model înlocuite de una proprie (`by`). */
  replaced: { cmd: Command; from: Command; by: Command }[];
  /** Pașii `➡️` din model: nu se moștenesc. */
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
  for (const parent of parentsOf(cmd, ws)) {
    if (seen.has(parent)) continue;
    const sub = lineageOf(parent, ws, seen);
    inherited.push(
      ...sub.kept.map((k) => ({ cmd: k.cmd, from: k.from ?? parent })),
    );
    result.replaced.push(...sub.replaced);
    result.ignored.push(
      ...sub.ignored,
      ...ws
        .children(parent)
        .filter((n) => n.kind === "call" || n.step)
        .map((node) => ({ node, from: parent })),
    );
  }
  const taken = new Map<string, Command>();
  for (const c of own) {
    const sig = signature(c, ws);
    if (sig !== null && !taken.has(sig)) taken.set(sig, c);
  }
  for (const i of inherited) {
    const sig = signature(i.cmd, ws);
    const by = sig === null ? undefined : taken.get(sig);
    if (by) result.replaced.push({ ...i, by });
    else result.kept.push(i);
  }
  for (const c of own)
    if (!isInheritance(c)) result.kept.push({ cmd: c, from: null });
  return result;
}

/** Declarațiile unei entități (fără `➡️`), cu cele moștenite. */
export function declarationsOf(cmd: Command, ws: Workspace): Command[] {
  return lineageOf(cmd, ws).kept.map((k) => k.cmd);
}

/** Cine moștenește (direct sau nu) dintr-un model. */
export function heirsOf(model: Command, ws: Workspace): Command[] {
  return [...ws.entities.values()]
    .map((e) => e.cmd)
    .filter((c) => c !== model && sourcesOf(c, ws).includes(model));
}

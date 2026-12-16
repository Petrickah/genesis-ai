// Constructorul de prompt (docs/kn-dsl.md §7, varianta B): un text descriptiv,
// construit determinist din șabloane, cu un bloc de date la final.
// Comentariile, pașii ➡️ și pozițiile din fișier nu intră niciodată în prompt.
import { getAttr, isRef, type Command, type Value } from "@genesis/kn-dsl";
import { displayEmoji } from "@genesis/kn-dsl";
import { isRule, type Agent } from "./agent.ts";
import {
  attrText,
  commandsOf,
  E,
  humanize,
  show,
  titleOf,
  type Entity,
  type Workspace,
} from "./workspace.ts";

export type StateValue = string | number | boolean;

/** Cui îi vorbește agentul. */
export type Recipient =
  | { kind: "user" }
  | { kind: "global" }
  | { kind: "self" }
  | { kind: "other"; name: string };

export interface PromptInput {
  ws: Workspace;
  agent: Agent;
  /** Comanda `💬` pentru care se generează textul. */
  message: Command;
  to: Recipient;
  /** Intrările aduse cu `🧬(op: "RECALL")`. */
  context: Entity[];
  /** Starea `📌` a agentului. */
  state: Record<string, StateValue>;
}

/** Cât text dintr-un .md intră în blocul de date. */
const MAX_CONTENT = 4000;

export function buildPrompt(p: PromptInput): string {
  const identity = p.agent
    .declarations(p.ws)
    .map((c) => identityLine(c, p.ws))
    .filter((l): l is string => !!l);

  const message = [recipientLine(p.to), ...messageLines(p.message)];

  const data: Record<string, unknown> = {};
  if (p.context.length)
    data.context = p.context.map((e) => ({
      id: e.id,
      title: titleOf(e.cmd),
      text: entityText(e),
    }));
  if (Object.keys(p.state).length) data.state = p.state;

  const sections = [
    [`Ești ${p.agent.name}.`, ...identity].join("\n"),
    message.join("\n"),
  ];
  if (Object.keys(data).length) sections.push(`Date:\n${JSON.stringify(data)}`);
  return sections.join("\n\n");
}

// ── Identitatea ──────────────────────────────────────────────────────────

type Template = (cmd: Command, ws: Workspace) => string | null;

/** Șabloanele pentru declarațiile din identitate. O fațetă fără șablon primește forma generică. */
const IDENTITY: Record<string, Template> = {
  [E.keys]: (c) => `Domeniile tale: ${list(c.data)}.`,
  "🧩": (c) =>
    `Atitudine: ${attrText(c, "stance") ?? "—"}${c.data?.length ? ` — ${list(c.data)}` : ""}.`,
  "☢": (c) => `Important: ${sentence(text(c.data))}`,
  "⚖": (c) => `Principiu: ${sentence(text(c.data))}`,
  [E.note]: (c) =>
    `${attrText(c, "type") ?? "Descriere"}: ${sentence(text(c.data))}`,
  [E.anchor]: (c) => {
    const what = describe(c);
    const name = attrText(c, "anchor");
    return what || name
      ? `Principiu${name ? ` „${name}”` : ""}: ${sentence(what || "—")}`
      : null;
  },
  [E.concept]: (c, ws) => knowledge(c, ws),
  [E.fragment]: (c, ws) => knowledge(c, ws),
  [E.link]: (c) =>
    `Legătură${attrText(c, "type") ? ` (${attrText(c, "type")})` : ""}: ${list(c.data)}.`,
  // nu țin de identitate: stare, canale, mesaje (doar ca pași)
  [E.state]: () => null,
  [E.channel]: () => null,
  [E.message]: () => null,
  [E.signal]: () => null,
  [E.op]: () => null,
};

function identityLine(cmd: Command, ws: Workspace): string | null {
  if (isRule(cmd)) return null;
  const template = IDENTITY[cmd.emoji];
  return template ? template(cmd, ws) : generic(cmd);
}

/** Forma generică: „emoji cheie: valoare — date”. */
function generic(cmd: Command): string {
  const attrs = (cmd.attrs ?? [])
    .filter((a) => a.key !== "id")
    .map((a) => `${a.key}: ${plain(a.value as Value)}`)
    .join(", ");
  const data = cmd.data?.length ? list(cmd.data) : "";
  const desc = describe(cmd);
  return [`${displayEmoji(cmd.emoji)}${attrs ? ` ${attrs}` : ""}`, data, desc]
    .filter(Boolean)
    .join(" — ");
}

/** O intrare de cunoaștere (🧠, 📑): titlul și descrierea ei. */
function knowledge(cmd: Command, ws: Workspace): string | null {
  const id = cmd.attrs && getAttr(cmd, "id");
  const entity = isRef(id) ? ws.entities.get(id.ref[0]!) : undefined;
  const desc = describe(cmd) || firstParagraph(entity?.content ?? "");
  // un fragment care e doar un grup de pași nu spune nimic despre agent
  const onlySteps =
    !desc && (cmd.body ?? []).some((n) => n.kind === "call" || n.step);
  if (onlySteps) return null;
  return `Știi despre „${titleOf(cmd)}”${desc ? `: ${sentence(desc)}` : "."}`;
}

/** Textul `📝` și `📂` din corpul unei comenzi. */
function describe(cmd: Command): string {
  return commandsOf(cmd.body ?? [])
    .filter((c) => !c.step && (c.emoji === E.note || c.emoji === E.content))
    .map((c) => text(c.data))
    .join(" ");
}

// ── Mesajul curent ───────────────────────────────────────────────────────

function recipientLine(to: Recipient): string {
  switch (to.kind) {
    case "user":
      return "Acum îi răspunzi utilizatorului.";
    case "global":
      return "Acum te adresezi tuturor.";
    case "self":
      return "Acum gândești pentru tine (monolog interior).";
    case "other":
      return `Acum îi vorbești lui ${to.name}.`;
  }
}

function messageLines(message: Command): string[] {
  const lines: string[] = [];
  const type = attrText(message, "type");
  if (type && type !== "Reply")
    lines.push(`Tipul mesajului: ${humanize(type)}.`);
  for (const c of commandsOf(message.body ?? [])) {
    if (c.step) continue;
    if (c.emoji === E.tone) lines.push(tone(c));
    else if (c.emoji === E.note)
      lines.push(...(c.data ?? []).map((d) => `Instrucțiune: ${plain(d)}`));
    else lines.push(generic(c));
  }
  return lines;
}

/** `🎭(intent: "STERN", blaze: true)` → „Ton: stern (blaze).” */
function tone(cmd: Command): string {
  const intent = attrText(cmd, "intent")?.toLowerCase() ?? "—";
  const extra = (cmd.attrs ?? [])
    .filter((a) => a.key !== "intent" && a.value !== false)
    .map((a) =>
      a.value === true ? a.key : `${a.key}: ${plain(a.value as Value)}`,
    );
  return `Ton: ${intent}${extra.length ? ` (${extra.join(", ")})` : ""}.`;
}

// ── Utilitare ────────────────────────────────────────────────────────────

/** O valoare în text: referințele devin cuvinte (`@HealingFactor` → „Healing Factor”). */
function plain(v: Value): string {
  return isRef(v) ? humanize(v.ref.at(-1)!) : String(v);
}

function list(data: Value[] | undefined): string {
  return (data ?? []).map(plain).join(", ");
}

function text(data: Value[] | undefined): string {
  return (data ?? [])
    .map((v) => (typeof v === "string" ? v : show(v)))
    .join(" ");
}

/** Punct la final, dacă lipsește. */
function sentence(s: string): string {
  const t = s.trim();
  return /[.!?…:]$/.test(t) ? t : `${t}.`;
}

/** Primul paragraf dintr-un markdown, sărind titlurile. */
function firstParagraph(md: string): string {
  return (
    md
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .find((p) => p && !p.startsWith("#"))
      ?.replace(/\s+/g, " ") ?? ""
  );
}

function entityText(e: Entity): string {
  const text = e.content ?? describe(e.cmd);
  return text.length > MAX_CONTENT ? `${text.slice(0, MAX_CONTENT)}…` : text;
}

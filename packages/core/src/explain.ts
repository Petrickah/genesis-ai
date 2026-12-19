// /explică: cum e alcătuit un agent (sau o entitate) fără să ruleze nimic.
// Fișa cu sursa fiecărei declarații (proprie sau din template), ce a înlocuit agentul,
// ce ignoră moștenirea (pașii ➡️), la ce evenimente ascultă, cu ramurile desfăcute,
// și ce face `/run`.
import {
  displayEmoji,
  expr,
  getAttr,
  getId,
  type Command,
  type Node,
} from "@genesis/kn-dsl";
import { isRule, lineageOf, type Agent } from "./agent.ts";
import { heirsOf, isTemplate, sourcesOf } from "./inherit.ts";
import { membersOf, STRUCT, structOf, type Member } from "./members.ts";
import {
  attrText,
  commandsOf,
  E,
  show,
  titleOf,
  type Workspace,
} from "./workspace.ts";

/** Rândurile explicației pentru `query` (nume, alias sau @id), sau `undefined` dacă nu există. */
export function explain(ws: Workspace, query: string): string[] | undefined {
  const agent = ws.findAgent(query);
  if (agent) return explainAgent(ws, agent);
  const entity =
    ws.entities.get(query.replace(/^@/, "")) ?? ws.findEntity(query);
  if (!entity) return undefined;
  if (ws.players.has(entity.id)) return explainPlayer(ws, entity.cmd);
  if (entity.cmd.emoji === E.agent || isTemplate(entity.cmd))
    return explainTemplate(ws, entity.cmd);
  return explainEntity(ws, entity.cmd);
}

function explainAgent(ws: Workspace, agent: Agent): string[] {
  const lines = [header(ws, agent.cmd)];
  const lineage = lineageOf(agent.cmd, ws);
  const templates = agent.sources(ws).slice(1);
  if (templates.length)
    lines.push(`Moștenește din: ${templates.map(name).join(", ")}`);

  lines.push("", "Fișa (ce intră în prompt):");
  for (const { cmd, from } of lineage.kept.filter((k) => !isRule(k.cmd)))
    lines.push(`  ${label(cmd)}${from ? `   ← din ${name(from)}` : ""}`);
  if (lineage.replaced.length) {
    lines.push("", "Din template, înlocuite de ale agentului:");
    for (const r of lineage.replaced)
      lines.push(
        `  ${label(r.cmd)}   (${name(r.from)}) → înlocuit de rândul ${r.by.span?.line ?? "?"}`,
      );
  }
  if (lineage.ignored.length) {
    lines.push("", "Din template, ignorate (pașii ➡️ nu se moștenesc):");
    for (const i of lineage.ignored)
      lines.push(
        `  ${label(i.node)}   (${name(i.from)}, ${where(ws, i.node)})`,
      );
  }

  const rules = lineage.kept.filter((k) => isRule(k.cmd));
  const roles = ws.rolesOf(agent).flatMap((role) =>
    commandsOf(ws.children(role))
      .filter((c) => !c.step && isRule(c))
      .map((cmd) => ({ cmd, role })),
  );
  lines.push("", "Când se trezește:");
  if (!rules.length && !roles.length)
    lines.push("  nicio regulă: la un mesaj răspunde direct, fără arbore");
  for (const { cmd, from } of rules)
    lines.push(
      ...rule(
        ws,
        cmd,
        from ? `din ${name(from)}` : `proprie, ${where(ws, cmd)}`,
      ),
    );
  for (const { cmd, role } of roles)
    lines.push(...rule(ws, cmd, `rol în scenă, ${where(ws, role)}`));
  const inputs = [
    ...rules.map((r) => r.cmd),
    ...roles.map((r) => r.cmd),
  ].filter((c) => c.emoji === E.select && attrText(c, "on") === "INPUT").length;
  if (inputs > 1)
    lines.push(
      `  ⚠ ${inputs} arbori pentru INPUT: rulează toți, deci la un mesaj răspunde de ${inputs} ori`,
    );

  lines.push("", `La /run @${agent.key}:`, ...steps(agent.steps(ws)));
  lines.push(...usedFrom(ws, agent.key));
  return lines;
}

function explainPlayer(ws: Workspace, cmd: Command): string[] {
  const lines = [
    header(ws, cmd),
    "E un jucător: un personaj jucat de un om, fără LLM. Când scrie el, @PLAYER duce la fișa asta.",
  ];
  return [...lines, ...explainEntity(ws, cmd).slice(1)];
}

function explainTemplate(ws: Workspace, cmd: Command): string[] {
  const lines = [
    header(ws, cmd),
    "E un model (template): nu rulează singur și nu apare în căutări.",
  ];
  const heirs = heirsOf(cmd, ws).map((c) => ws.agentOf(c)?.name ?? titleOf(c));
  lines.push(
    "",
    heirs.length
      ? `Îl moștenesc: ${heirs.join(", ")} (/explică <nume> arată ce primește fiecare)`
      : "Nu-l moștenește nimeni.",
  );
  const lineage = lineageOf(cmd, ws);
  lines.push(
    "",
    "Ce dă (cine îl moștenește îl înlocuiește dacă scrie același fel de declarație):",
  );
  for (const { cmd: c } of lineage.kept) lines.push(`  ${label(c)}`);
  const own = ws.children(cmd).filter((n) => n.kind === "call" || n.step);
  if (own.length) {
    lines.push("", "Ignorate la moștenire (pașii ➡️ nu se moștenesc):");
    for (const n of own) lines.push(`  ${label(n)}   (${where(ws, n)})`);
  }
  const id = getId(cmd);
  if (id) lines.push(...usedFrom(ws, id));
  return lines;
}

/** Valoarea unui membru, scurt: `"READY"`, `@ID`, `[a, b]`; un câmp cerut, „(cerut)”. */
function memberValue(m: Member): string {
  if (m.value === undefined) return m.required ? "(cerut)" : "";
  if (Array.isArray(m.value))
    return `[${m.value.map((v) => expr(v)).join(", ")}]`;
  return expr(m.value);
}

/** Datele unei entități: câmpurile (cu tipul și sursa), fațetele, copiii, rândurile. */
function explainMembers(ws: Workspace, cmd: Command): string[] {
  // copiii apar deja la „Conține”, iar titlul în antet: aici doar datele propriu-zise
  const title = cmd.attrs?.find((a) => typeof a.value === "string")?.key;
  const members = membersOf(ws, cmd).filter(
    (m) =>
      m.kind !== "text" &&
      m.kind !== "child" &&
      !(m.kind === "attr" && m.name === title?.toUpperCase()),
  );
  if (!members.length) return [];
  const struct = structOf(ws, cmd);
  const id = getId(cmd) ?? titleOf(cmd);
  const lines = [
    "",
    struct
      ? `Date (obiect ${titleOf(struct)}, @${getId(struct)}): se citesc cu @${id}::@NUME`
      : cmd.emoji === STRUCT
        ? `Câmpurile tipului (le primește orice intrare cu type: @${id}):`
        : `Date: se citesc cu @${id}::@NUME`,
  ];
  for (const m of members) {
    const type = m.type ? ` (${m.type})` : "";
    const source = m.inherited ?? (cmd.emoji !== STRUCT ? m.from : undefined);
    const kind =
      m.kind === "field"
        ? ""
        : `   (${{ attr: "atribut", child: "copil", facet: "fațetă", row: "rând", column: "coloană", field: "", text: "" }[m.kind]})`;
    const origin = `${kind}${source !== undefined ? `   ← din ${titleOf(ws.entities.get(source)?.cmd ?? cmd)}` : ""}`;
    const value = m.cmd && m.kind !== "field" ? label(m.cmd) : memberValue(m);
    lines.push(`  ::@${m.name}${type} = ${value}${origin}`);
  }
  return lines;
}

function explainEntity(ws: Workspace, cmd: Command): string[] {
  const lines = [header(ws, cmd)];
  const models = sourcesOf(cmd, ws).slice(1);
  if (models.length)
    lines.push(`Moștenește din: ${models.map((c) => titleOf(c)).join(", ")}`);
  lines.push(...explainMembers(ws, cmd));
  const body = ws.children(cmd);
  const decls = commandsOf(body).filter((c) => !c.step);
  if (decls.length) {
    lines.push("", "Conține:");
    for (const c of decls) lines.push(`  ${label(c)}`);
  }
  const rules = decls.filter(isRule);
  if (rules.length) {
    lines.push("", "Reguli:");
    for (const r of rules) lines.push(...rule(ws, r, where(ws, r)));
  }
  const id = getId(cmd);
  lines.push(
    "",
    `La /run ${id ? `@${id}` : titleOf(cmd)}:`,
    ...steps(
      body.filter((n) => n.kind === "call" || n.step),
      ws,
    ),
  );
  if (cmd.step && ws.body.includes(cmd))
    lines.push("", "Are ➡️ în index.kn: rulează și la pornire.");
  if (id) lines.push(...usedFrom(ws, id));
  return lines;
}

// ── Cine folosește ce ───────────────────────────────────────────────────

/** Unde e folosit un id: chemat cu `➡️ @ID`, adus cu `RECALL`, sau ținta unui `📡`. */
export interface Use {
  how: string;
  /** Entitatea (sau rolul) din care e folosit. */
  from: string;
  where: string;
}

/** Toate folosirile, după id-ul folosit (un singur drum prin workspace). */
export function uses(ws: Workspace): Map<string, Use[]> {
  const out = new Map<string, Use[]>();
  const add = (id: string, use: Use) =>
    out.set(id, [...(out.get(id) ?? []), use]);
  const walk = (nodes: Node[], owner: string, file: string) => {
    for (const node of nodes) {
      const at = `${file}:${node.span?.line ?? "?"}`;
      if (node.kind === "call") {
        if (node.step)
          add(node.target.ref.at(-1)!, { how: "➡️", from: owner, where: at });
        continue;
      }
      const here = ws.rel(ws.fileOf(node));
      if (
        node.emoji === E.op &&
        attrText(node, "op")?.toUpperCase() === "RECALL"
      ) {
        const target = getAttr(node, "target");
        if (target && typeof target === "object" && "ref" in target)
          add(target.ref.at(-1)!, {
            how: "RECALL",
            from: owner,
            where: `${here}:${node.span?.line ?? "?"}`,
          });
      }
      const actor = getAttr(node, "actor");
      const next =
        node.emoji === E.agent &&
        actor &&
        typeof actor === "object" &&
        "ref" in actor
          ? `rolul lui ${ws.agents.get(actor.ref.at(-1)!)?.name ?? actor.ref.at(-1)}`
          : getId(node) && getAttr(node, "file") === undefined
            ? titleOf(node)
            : owner;
      walk(ws.children(node), next, here);
    }
  };
  walk(ws.body, "index.kn", "index.kn");
  return out;
}

function usedFrom(ws: Workspace, id: string): string[] {
  const list = uses(ws).get(id) ?? [];
  if (!list.length) return ["", "Folosit din: nicăieri (doar /run)"];
  return [
    "",
    "Folosit din:",
    ...list.map((u) => `  ${u.how} din ${u.from}   (${u.where})`),
  ];
}

/** `/programe`: tot ce are pași (rulează), cu cine îl cheamă. */
export function programs(ws: Workspace): string[] {
  const all = uses(ws);
  const lines: string[] = [];
  const seen = new Set<Command>();
  for (const entity of ws.entities.values()) {
    if (seen.has(entity.cmd)) continue;
    seen.add(entity.cmd);
    // un 📄(file: ...) e doar legătura spre un fișier, nu un program
    if (getAttr(entity.cmd, "file") !== undefined) continue;
    const agent = ws.agentOf(entity.cmd);
    const own = agent
      ? agent.steps(ws)
      : ws.children(entity.cmd).filter((n) => n.kind === "call" || n.step);
    if (!own.length) continue;
    const callers = (all.get(entity.id) ?? []).filter((u) => u.how === "➡️");
    lines.push(
      `${displayEmoji(entity.cmd.emoji)} ${titleOf(entity.cmd)} · @${entity.id} · ${where(ws, entity.cmd)}`,
      callers.length
        ? `    chemat din: ${[...new Set(callers.map((u) => u.from))].join(", ")}`
        : "    chemat din: nicăieri (doar /run)",
    );
  }
  return lines;
}

// ── Bucăți ─────────────────────────────────────────────────────────────

function header(ws: Workspace, cmd: Command): string {
  const id = getId(cmd);
  return `${displayEmoji(cmd.emoji)} ${titleOf(cmd)}${id ? ` · @${id}` : ""} · ${where(ws, cmd)}`;
}

function where(ws: Workspace, node: Node): string {
  const file = node.kind === "command" ? ws.rel(ws.fileOf(node)) : "";
  const line = node.span?.line;
  if (!file) return line === undefined ? "" : `rândul ${line}`;
  return line === undefined ? file : `${file}:${line}`;
}

function name(cmd: Command): string {
  const id = getId(cmd);
  return `${titleOf(cmd)}${id ? ` (@${id})` : ""}`;
}

/** O comandă pe un rând: emoji, atributele și datele, scurtate. */
function label(node: Node): string {
  const step = node.step ? "➡️ " : "";
  if (node.kind === "call") {
    const args = (node.args ?? [])
      .map((a) => `${a.key}: ${expr(a.value)}`)
      .join(", ");
    return short(
      `${step}@${node.target.ref.join("::")}${args ? `(${args})` : ""}`,
    );
  }
  const emoji = displayEmoji(node.emoji);
  if (node.emoji === E.link)
    return `${step}${emoji} ${attrText(node, "type") ?? ""} → ${(node.data ?? []).map((v) => show(v)).join(", ")}`;
  const attrs = (node.attrs ?? [])
    .filter((a) => a.key !== "id")
    .map((a) => `${a.key}: ${expr(a.value)}`);
  const data = node.data?.length
    ? [`[${node.data.map((v) => show(v)).join(", ")}]`]
    : [];
  const inner =
    node.body?.length && !attrs.length && !data.length
      ? [
          `{ ${node.body.length === 1 ? "1 rând" : `${node.body.length} rânduri`} }`,
        ]
      : [];
  return short([`${step}${emoji}`, ...attrs, ...data, ...inner].join(" "));
}

/** Un pas pe scurt: `🧬 RECALL @X`, `💬 Reply`, `➡️ @X`. */
function stepLabel(node: Node, ws?: Workspace): string {
  if (node.kind === "call") {
    // un apel spre ceva fără pași (de ex. un concept) nu face nimic
    const entity = ws?.entities.get(node.target.ref.at(-1)!);
    const agent = entity && ws!.agentOf(entity.cmd);
    const steps = agent
      ? agent.steps(ws!)
      : entity
        ? ws!.children(entity.cmd).filter((n) => n.kind === "call" || n.step)
        : [];
    return `${label(node)}${entity && !steps.length ? " ⚠ n-are pași: nu face nimic" : ""}`;
  }
  if (node.emoji === E.op) {
    const target = getAttr(node, "target");
    return `🧬 ${attrText(node, "op") ?? "?"}${target === undefined ? "" : ` ${expr(target)}`}`;
  }
  if (node.emoji === E.message)
    return `💬 ${attrText(node, "type") ?? ""}`.trim();
  return label({ ...node, step: false });
}

/** O regulă: evenimentul sau condiția, apoi ramurile (pentru 🔀) sau pașii. */
function rule(ws: Workspace, cmd: Command, source: string): string[] {
  if (cmd.emoji === E.select) {
    const anchors = commandsOf(ws.children(cmd)).filter(
      (c) => c.emoji === E.anchor,
    );
    return [
      `  🔀 on: ${attrText(cmd, "on") ?? "?"}  (${source}) — ${getAttr(cmd, "best") === true ? "câștigă cea mai potrivită (scorul ≈)" : "prima ramură potrivită câștigă"}:`,
      ...anchors.map((a, i) => `    ${i + 1}. ${branch(ws, a)}`),
    ];
  }
  const event = attrText(cmd, "event");
  const trigger =
    event !== undefined
      ? `event: ${event}`
      : `condition: ${expr(getAttr(cmd, "condition")!)}`;
  return [`  ⚓️ ${trigger}  (${source}) → ${body(ws, cmd)}`];
}

function branch(ws: Workspace, anchor: Command): string {
  const condition = getAttr(anchor, "condition");
  const event = attrText(anchor, "event");
  const when =
    condition !== undefined
      ? expr(condition)
      : event !== undefined
        ? `event: ${event}`
        : "altfel";
  return `${short(when, 70)} → ${body(ws, anchor)}`;
}

function body(ws: Workspace, cmd: Command): string {
  const run = ws.children(cmd).filter((n) => n.kind === "call" || n.step);
  return run.length ? run.map((n) => stepLabel(n, ws)).join(", ") : "(nimic)";
}

function steps(nodes: Node[], ws?: Workspace): string[] {
  if (!nodes.length) return ["  niciun pas ➡️: /run nu face nimic"];
  return nodes.map((n) => {
    if (ws && n.kind === "command" && n.emoji === E.agent) {
      const agent = ws.agentOf(n);
      const own = agent?.steps(ws).length ?? 0;
      return `  ${label(n)}  → ${agent ? (own ? `pașii lui ➡️ (${own})` : "n-are pași ➡️: nu face nimic") : "template, nu rulează"}`;
    }
    return `  ${stepLabel(n, ws)}`;
  });
}

function short(text: string, max = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  // tăiat în mijlocul unui șir sau al unei paranteze: le închid, ca rândul să rămână
  // întreg (ghilimele pereche, ( [ { închise) și culorile să nu curgă mai departe
  const open: string[] = [];
  let string = false;
  for (let i = 0; i < cut.length; i++) {
    const c = cut[i]!;
    if (c === '"' && cut[i - 1] !== "\\") string = !string;
    else if (string) continue;
    else if (c in CLOSE) open.push(CLOSE[c]!);
    else if (c === open.at(-1)) open.pop();
  }
  return `${cut}…${string ? '"' : ""}${open.reverse().join("")}`;
}

const CLOSE: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

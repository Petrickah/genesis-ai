// /explică: cum e alcătuit un agent (sau o entitate) fără să ruleze nimic.
// Fișa cu sursa fiecărei declarații (proprie sau din template), ce a înlocuit agentul,
// ce ignoră moștenirea (pașii ➡️), la ce evenimente ascultă, cu ramurile desfăcute,
// și ce face `/run`.
import {
  displayEmoji,
  expr,
  getAttr,
  getId,
  isRef,
  type Command,
  type Node,
} from "@genesis/kn-dsl";
import { isRule, lineageOf, type Agent } from "./agent.ts";
import { heirsOf, isInheritance, isTemplate, sourcesOf } from "./inherit.ts";
import {
  childName,
  memberOf,
  membersOf,
  STRUCT,
  structOf,
  type Member,
} from "./members.ts";
import { entityText, MAX_CONTENT } from "./prompt.ts";
import {
  attrText,
  commandsOf,
  E,
  keysOf,
  show,
  titleOf,
  type Entity,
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
  if (ws.actorOf(entity.cmd)) return explainRole(ws, entity);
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
  const recalls = lineage.kept.filter(
    (k) => k.cmd.emoji === E.op && !k.cmd.step,
  );
  for (const { cmd, from } of lineage.kept.filter(
    (k) => !isRule(k.cmd) && !recalls.includes(k),
  )) {
    // 🔗 dă doar numele: conținutul îl aduce un RECALL (aici sau pe o ramură)
    const note =
      cmd.emoji === E.link && !isInheritance(cmd) ? "   (doar numele)" : "";
    lines.push(`  ${label(cmd)}${note}${from ? `   ← din ${name(from)}` : ""}`);
  }
  if (recalls.length) {
    lines.push("", "Mereu în context (RECALL în fișă):");
    for (const { cmd, from } of recalls) {
      const target = getAttr(cmd, "target");
      const entity = isRef(target)
        ? ws.entities.get(target.ref.at(-1)!)
        : undefined;
      const tag = attrText(cmd, "label");
      lines.push(
        `  ${tag ? `${tag}: ` : ""}${entity ? `${titleOf(entity.cmd)} (@${entity.id})` : `${label(cmd)} — ținta nu există`}${from ? `   ← din ${name(from)}` : ""}`,
      );
    }
  }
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

  const library = ws.libraryOf(agent);
  if (library) {
    lines.push(
      "",
      library.semantic
        ? `Biblioteca (📄 ${titleOf(library.paper.cmd)}, semantic: true): la fiecare mesaj intră doar ce e despre el, după sens`
        : `Biblioteca (📄 ${titleOf(library.paper.cmd)}): intră în prompt cu agentul`,
    );
    for (const e of library.entries) lines.push(`  ${label(e.cmd)}`);
    if (!library.entries.length) lines.push("  (goală)");
  }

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

/** Un rol `👤(actor: @AGENT, id: @ROL)`: agentul, aici; ce adaugă și ce face la `➡️ @ROL`. */
function explainRole(ws: Workspace, entity: Entity): string[] {
  const { cmd, id } = entity;
  const agent = ws.actorOf(cmd)!;
  const inside = entity.parent ? ` în ${titleOf(entity.parent.cmd)}` : "";
  const lines = [
    `${displayEmoji(cmd.emoji)} ${agent.name} (rol) · @${id} · ${where(ws, cmd)}`,
    `E rolul lui ${agent.name} (@${agent.key})${inside}: agentul, cu fișa lui, plus ce scrie aici.`,
  ];
  const templates = sourcesOf(cmd, ws).slice(1);
  if (templates.length)
    lines.push(`Moștenește din: ${templates.map(name).join(", ")}`);
  const facets = lineageOf(cmd, ws).kept.filter(
    (k) => !isRule(k.cmd) && k.cmd.emoji !== E.param,
  );
  if (facets.length) {
    lines.push(
      "",
      `Intră în promptul lui ${agent.name} când vorbește din rol:`,
    );
    for (const { cmd: c, from } of facets)
      lines.push(`  ${label(c)}${from ? `   ← din ${name(from)}` : ""}`);
  }
  const params = ws.paramsOf(cmd);
  if (params.length) {
    lines.push("", `Parametri (➡️ @${id}(…), citiți cu @ARGS::@NUME):`);
    for (const p of params) lines.push(`  ${label(p)}`);
  }
  const rules = lineageOf(cmd, ws).kept.filter((k) => isRule(k.cmd));
  if (rules.length) {
    lines.push("", `Reguli (ale lui ${agent.name}, ascultă mereu):`);
    for (const { cmd: c } of rules) lines.push(`  ${label(c)}`);
  }
  const own = ws.children(cmd).filter((n) => n.kind === "call" || n.step);
  lines.push(
    "",
    `La ➡️ @${id}:`,
    ...(own.length
      ? [
          `  pașii rulează cu vocea lui ${agent.name}:`,
          ...steps(own, ws).map((l) => `  ${l}`),
        ]
      : [`  fără pași: rolul și fișa lui ${agent.name} intră în context`]),
  );
  lines.push(...usedFrom(ws, id));
  return lines;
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
  const entity = id ? ws.entities.get(id) : undefined;
  if (entity && !isTemplate(cmd)) lines.push(...received(ws, entity));
  return lines;
}

// ── Ce ajunge la agent ──────────────────────────────────────────────────

/** Rânduri de cel mult `width` caractere, tăiate între cuvinte. */
function wrap(text: string, width = 96): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    if (!para.trim()) continue;
    let line = "";
    for (const word of para.split(/\s+/)) {
      if (line && line.length + word.length + 1 > width) {
        out.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    if (line) out.push(line);
  }
  return out;
}

/** Ce primește un agent când aduce intrarea și pe ce drumuri ajunge ea la un agent. */
function received(ws: Workspace, entity: Entity): string[] {
  const text = entityText(entity, ws);
  const rows = wrap(text);
  const cut = text.endsWith("…") && text.length > MAX_CONTENT;
  const lines = [
    "",
    `Ce primește un agent când o aduce (${text.length} din ${MAX_CONTENT} caractere${cut ? ", tăiat: finalul se pierde" : ""}):`,
    ...rows.slice(0, 12).map((r) => `  │ ${r}`),
    ...(rows.length > 12 ? [`  │ … (încă ${rows.length - 12} rânduri)`] : []),
  ];
  const out = leftOut(ws, entity);
  if (out.length)
    lines.push(
      "",
      `Nu intră odată cu ea (au textul lor, se aduc separat sau prin căutare):`,
      `  ${listed(out)}`,
    );
  const ways = routes(ws, entity);
  lines.push("", "Cine o poate aduce:");
  if (!ways.length)
    lines.push(
      "  nimeni: niciun agent nu o aduce. Există, dar nu ajunge în niciun prompt",
      "  (un RECALL într-un agent, o căutare cu from:, sau mut-o în corpul agentului).",
    );
  for (const w of ways) lines.push(`  ${w}`);
  return lines;
}

/** Numele unei comenzi: titlul ei, iar fără titlu propriu (doar id), secțiunea .md. */
function shownName(ws: Workspace, cmd: Command): string {
  const title = titleOf(cmd);
  const section = title === getId(cmd) ? ws.contentOf(cmd)?.section : undefined;
  return `${displayEmoji(cmd.emoji)} ${section ?? title}`;
}

/** Câteva nume, apoi „și încă N”. */
function listed(names: string[], max = 8): string {
  return `${names.slice(0, max).join(", ")}${names.length > max ? ` și încă ${names.length - max}` : ""}`;
}

/**
 * Copiii unei intrări care nu intră în textul ei: intrările dinăuntru (cu id sau cu titlu),
 * fiecare cu textul ei. `RECALL @X` aduce descrierea, legăturile, câmpurile și fațetele lui
 * X și textul .md al lui X fără secțiunile luate de copii, nu și copiii.
 */
function leftOut(ws: Workspace, entity: Entity): string[] {
  const names: string[] = [];
  for (const e of ws.entities.values())
    if (e.parent?.id === entity.id && e !== entity)
      names.push(shownName(ws, e.cmd));
  for (const c of commandsOf(ws.children(entity.cmd)))
    if (childName(c)) names.push(shownName(ws, c));
  return names;
}

/** Drumul de la rădăcină la o comandă (ea inclusă), prin corpuri și importuri. */
function pathTo(ws: Workspace, target: Command): Command[] | undefined {
  const seen = new Set<Node>();
  const visit = (
    nodes: readonly Node[],
    path: Command[],
  ): Command[] | undefined => {
    for (const n of commandsOf(nodes)) {
      if (seen.has(n)) continue;
      seen.add(n);
      if (n === target) return [...path, n];
      const found = visit(ws.children(n), [...path, n]);
      if (found) return found;
    }
    return undefined;
  };
  return visit(ws.body, []);
}

function isRecall(c: Command): boolean {
  return c.emoji === E.op && attrText(c, "op")?.toUpperCase() === "RECALL";
}

function hasRecall(
  ws: Workspace,
  nodes: readonly Node[],
  seen = new Set<Node>(),
): boolean {
  return commandsOf(nodes).some((c) => {
    if (seen.has(c)) return false;
    seen.add(c);
    return isRecall(c) || hasRecall(ws, ws.children(c), seen);
  });
}

/** Ce aduce un RECALL, fără să ruleze: o intrare (cu textul ei), un membru sau o căutare. */
function recallLine(ws: Workspace, c: Command, maybe: string): string[] {
  const target = getAttr(c, "target");
  const from = getAttr(c, "from");
  if (getAttr(c, "query") !== undefined) {
    const semantic = ["semantic", "sens"].some((k) => {
      const v = getAttr(c, k);
      return v === true || v === "true";
    });
    const scope = isRef(from)
      ? (ws.entities.get(from.ref.at(-1)!) ?? undefined)
      : undefined;
    return [
      `${maybe}🔎 căutare ${semantic ? "după sens" : "după cuvinte (titluri, 🔑)"}${scope ? ` în ${titleOf(scope.cmd)}` : " în tot workspace-ul"}: depinde de mesaj (până la ${String(getAttr(c, "limit") ?? (semantic ? 4 : 5))} intrări)`,
    ];
  }
  if (!isRef(target)) return [`${maybe}🧬 RECALL fără țintă`];
  const chain = `@${target.ref.join("::@")}`;
  if (["JOURNAL", "SCENE"].includes(target.ref[0]!))
    return [
      `${maybe}${chain}: ${target.ref[0] === "JOURNAL" ? "jurnalul sesiunii" : "transcrierea scenei"}`,
    ];
  const [head = "", ...rest] = target.ref;
  let entity: Entity | undefined = ws.entities.get(head);
  if (!entity) {
    const agent = ws.agents.get(head);
    if (agent) return [`${maybe}${chain}: fișa lui ${agent.name}`];
    return [`${maybe}${chain}: nu știu dinainte (o referință pusă la rulare)`];
  }
  for (const [i, name] of rest.entries()) {
    const m = memberOf(ws, entity.cmd, name);
    if (!m)
      return [
        `${maybe}${chain}: «${name}» nu e în ${titleOf(entity.cmd)}: nu aduce nimic`,
      ];
    if (m.cmd && m.kind === "child") {
      const id = getId(m.cmd);
      const content = ws.contentOf(m.cmd);
      entity = (id && ws.entities.get(id)) || {
        id: target.ref.slice(0, i + 2).join("::"),
        cmd: m.cmd,
        file: entity.file,
        parent: entity,
        ...(content && {
          content: content.text,
          contentFile: content.file,
          contentLine: content.line,
          ...(content.section && { contentSection: content.section }),
        }),
      };
      continue;
    }
    if (
      isRef(m.value) &&
      m.value.ref.length === 1 &&
      ws.entities.has(m.value.ref[0]!)
    ) {
      entity = ws.entities.get(m.value.ref[0]!)!;
      continue;
    }
    if (i < rest.length - 1)
      return [`${maybe}${chain}: depinde de valoarea lui ${m.name} la rulare`];
    return [
      `${maybe}${chain}: doar membrul ${m.name} (${titleOf(entity.cmd)} › ${m.name})`,
    ];
  }
  const text = entityText(entity, ws);
  const out = leftOut(ws, entity);
  return [
    `${maybe}${chain}: ${shownName(ws, entity.cmd)} — ${text.length} caractere${text.length > MAX_CONTENT ? ", tăiat" : ""}`,
    ...(out.length
      ? [`     fără: ${listed(out, 5)} (fiecare cere RECALL-ul lui)`]
      : []),
  ];
}

/**
 * Ce are agentul în față la un `💬`: cine vorbește, fișa lui, ce au adus RECALL-urile de
 * dinainte (în aceeași rulare, pe drumul până la mesaj) și jurnalul. Fără să ruleze.
 */
/** Un pas `➡️ @X` și unde stă: drumul până la el, agentul pe care îl are deasupra. */
interface Site {
  /** Id-ul chemat. */
  id: string;
  call: Node;
  /** Comenzile de deasupra apelului (fără el). */
  path: Command[];
  agent?: string;
  where: string;
}

/** Toate apelurile `➡️ @X` din workspace. */
function callSites(ws: Workspace): Site[] {
  const out: Site[] = [];
  const seen = new Set<Node>();
  const walk = (
    nodes: readonly Node[],
    path: Command[],
    agent: string | undefined,
  ) => {
    for (const n of nodes) {
      if (seen.has(n)) continue;
      seen.add(n);
      if (n.kind === "call") {
        const at = path.at(-1);
        out.push({
          id: n.target.ref.at(-1)!,
          call: n,
          path,
          ...(agent && { agent }),
          where: `${at ? ws.rel(ws.fileOf(at)) : "index.kn"}:${n.span?.line ?? "?"}`,
        });
        continue;
      }
      if (n.kind !== "command") continue;
      const actor = getAttr(n, "actor");
      const next =
        ws.agentOf(n)?.name ??
        (isRef(actor) ? ws.agents.get(actor.ref.at(-1)!)?.name : undefined) ??
        agent;
      walk(ws.children(n), [...path, n], next);
    }
  };
  walk(ws.body, [], undefined);
  return out;
}

/** Un 📑 sau un 🧠 cu id, care nu e pas: rulează când e chemat, în contextul celui care cheamă. */
function callableId(c: Command): string | undefined {
  return !c.step && (c.emoji === E.fragment || c.emoji === E.concept)
    ? getId(c)
    : undefined;
}

/** Cine cheamă un 📑/🧠, urcând prin apeluri: agentul și lanțul (`@FRG → @PROTOCOL`). */
function callersOf(
  ws: Workspace,
  sites: Site[],
  id: string,
  depth = 0,
): { agent?: string; chain: string[]; where: string }[] {
  if (depth > 4) return [];
  return sites
    .filter((s) => s.id === id)
    .flatMap((s) => {
      if (s.agent) return [{ agent: s.agent, chain: [id], where: s.where }];
      const above = [...s.path].reverse().map(callableId).find(Boolean);
      if (!above) return [{ chain: [id], where: s.where }];
      return callersOf(ws, sites, above, depth + 1).map((c) => ({
        ...c,
        chain: [...c.chain, id],
      }));
    });
}

/**
 * Ce s-a adus înaintea unui nod, pe drumul lui: frații de dinainte la fiecare nivel, cât timp
 * nodul rulează în aceeași rulare (un pas ➡️ sau o ramură ⚓/🔀). Într-un 📑/🧠 chemat, urcă
 * prin apel: ce a adus cel care cheamă intră și el. Ramurile-alternative dintr-un 🔀 nu
 * rulează împreună.
 */
function broughtBefore(
  ws: Workspace,
  sites: Site[],
  chain: Node[],
  depth = 0,
): { lines: string[]; speakers: string[] } {
  const lines: string[] = [];
  const speakers: string[] = [];
  let stop: Node | undefined;
  for (let i = chain.length - 1; i >= 1; i--) {
    const node = chain[i]!;
    const parent = chain[i - 1] as Command;
    if (parent.emoji !== E.select) {
      const siblings = ws.children(parent);
      const at = siblings.indexOf(node);
      for (const sib of siblings.slice(0, Math.max(0, at))) {
        if (sib.kind === "call") {
          // ce aduce pasul chemat, cu pașii lui de sus
          const called =
            ws.entities.get(sib.target.ref.at(-1)!)?.cmd ??
            ws.agents.get(sib.target.ref.at(-1)!)?.cmd;
          for (const c of commandsOf(called ? ws.children(called) : []))
            if (isRecall(c) && (c.step || called?.emoji === E.anchor))
              lines.push(
                ...recallLine(
                  ws,
                  c,
                  `  prin ➡️ @${sib.target.ref.join("::@")}: `,
                ),
              );
          continue;
        }
        if (sib.kind !== "command") continue;
        // într-o ramură ⚓ rulează tot corpul; într-un paper sau agent, doar pașii ➡️
        if (parent.emoji !== E.anchor && !sib.step) continue;
        if (isRecall(sib)) lines.push(...recallLine(ws, sib, "  "));
        else if (hasRecall(ws, ws.children(sib)))
          lines.push(
            `  poate, dacă rulează ${displayEmoji(sib.emoji)} de la rândul ${sib.span?.line ?? "?"}: are RECALL-uri înăuntru`,
          );
      }
    }
    const cmd = node.kind === "command" ? node : undefined;
    const runs =
      !cmd || cmd.step || cmd.emoji === E.anchor || cmd.emoji === E.select;
    if (!runs) {
      stop = node;
      break;
    }
  }
  // un 📑/🧠 chemat: ce a adus fiecare apelant înainte de apel vine primul
  const id = stop?.kind === "command" ? callableId(stop) : undefined;
  if (id && depth < 4) {
    const before: string[] = [];
    for (const site of sites.filter((s) => s.id === id)) {
      const up = broughtBefore(ws, sites, [...site.path, site.call], depth + 1);
      const who = site.agent ?? up.speakers.join(", ");
      if (who) speakers.push(...(site.agent ? [site.agent] : up.speakers));
      before.push(
        `  chemat cu ➡️ @${id} din ${who || "?"} (${site.where})${up.lines.length ? "; adus acolo înainte:" : ""}`,
        ...up.lines.map((l) => `  ${l}`),
      );
    }
    if (!before.length)
      before.push(`  @${id} nu e chemat de nimeni: pașii lui nu rulează`);
    lines.unshift(...before);
  }
  return { lines, speakers: [...new Set(speakers)] };
}

/**
 * Ce are agentul în față la un `💬`: cine vorbește, fișa lui, ce au adus RECALL-urile de
 * dinainte (în aceeași rulare, pe drumul până la mesaj, și prin apelurile care au dus acolo)
 * și jurnalul. Fără să ruleze.
 */
export function explainMessage(ws: Workspace, message: Command): string[] {
  const path = pathTo(ws, message);
  if (!path) return [];
  const fixed = commandsOf(message.body ?? []).some(
    (c) => c.emoji === E.content,
  );
  if (fixed)
    return [
      "💬 cu 📂: un text fix, spus ca atare. Nu trece prin LLM, deci nu primește nimic.",
    ];
  // cine vorbește: cel mai apropiat agent (sau rolul `actor:`) de pe drum
  let agent: Agent | undefined;
  let template: Command | undefined;
  for (let i = path.length - 1; i >= 0 && !agent; i--) {
    const c = path[i]!;
    const actor = getAttr(c, "actor");
    agent =
      ws.agentOf(c) ??
      (isRef(actor) ? ws.agents.get(actor.ref.at(-1)!) : undefined);
    if (agent && isTemplate(c)) template = c;
    // un model 👤(template: "Nume"): vorbesc cei care îl moștenesc
    if (
      !agent &&
      c.emoji === E.agent &&
      typeof getAttr(c, "template") === "string"
    ) {
      template = c;
      break;
    }
  }
  const sites = callSites(ws);
  const brought = broughtBefore(ws, sites, path);
  // într-un fragment sau protocol chemat, vorbește cel care cheamă
  const names = agent
    ? [agent.name]
    : template
      ? [titleOf(template)]
      : brought.speakers;
  const heirs = template
    ? heirsOf(template, ws).map((c) => ws.agentOf(c)?.name ?? titleOf(c))
    : [];
  const lines: string[] = [
    names.length
      ? `Vorbește: ${names.join(", ")}${template ? ` (model; îl moștenesc: ${heirs.length ? listed(heirs) : "nimeni încă"})` : ""}${agent || template ? "" : " (cine cheamă)"}`
      : "Vorbește: agentul care rulează programul (niciun 👤 pe drum)",
    "",
    "Mereu:",
    `  fișa lui${names.length === 1 ? ` ${names[0]}` : ""}: identitatea (📝), legile ⚖️, tonul, fațetele, intrările din corpul lui`,
    "  variabilele lui (📌) și instrucțiunea din 💬 (📝 din bula asta)",
  ];
  const to = getAttr(message, "to");
  const toUser = !isRef(to) || to.ref[0] === "USER";
  if (
    toUser &&
    getAttr(message, "journal") !== false &&
    getAttr(message, "jurnal") !== false
  )
    lines.push(
      "  jurnalul sesiunii (ultimele replici), fiindcă răspunde utilizatorului",
    );
  lines.push("", "Adus înainte, în rularea asta:");
  if (brought.lines.length) lines.push(...brought.lines);
  else
    lines.push(
      "  nimic: niciun RECALL înaintea lui 💬 pe drumul ăsta. Agentul are doar fișa lui",
      '  (pune un 🧬(op: "RECALL", target: @X) înainte, în aceeași ramură).',
    );
  lines.push(
    "",
    `Fiecare intrare adusă: descrierea, legăturile, câmpurile, fațetele și textul .md (cel mult ${MAX_CONTENT} caractere), fără copiii ei.`,
  );
  return lines;
}

interface Recall {
  /** `target:` (lanțul întreg) sau `query:` cu `from:`. */
  target?: string[];
  query?: boolean;
  scope?: string;
  semantic?: boolean;
  /** Agentul în al cărui corp (sau rol) e pasul. */
  agent?: string;
  /** Programul sau entitatea din care e chemat. */
  owner: string;
  where: string;
  /** Urmează un 💬 în același corp: contextul ajunge la un mesaj. */
  reply: boolean;
  /** Cel mai apropiat 📑/🧠 chemat în care stă pasul: îl aduce cine îl cheamă. */
  via?: string;
}

function hasMessage(nodes: readonly Node[], ws: Workspace): boolean {
  return nodes.some(
    (n) =>
      n.kind === "command" &&
      (n.emoji === E.message || hasMessage(ws.children(n), ws)),
  );
}

/** Toate pașii RECALL din workspace, cu agentul în care stau. */
function recalls(ws: Workspace): Recall[] {
  const out: Recall[] = [];
  const walk = (
    nodes: readonly Node[],
    owner: string,
    agent: string | undefined,
    via?: string,
  ) => {
    nodes.forEach((node, i) => {
      if (node.kind !== "command") return;
      if (
        node.emoji === E.op &&
        attrText(node, "op")?.toUpperCase() === "RECALL"
      ) {
        const target = getAttr(node, "target");
        const from = getAttr(node, "from");
        const semantic = ["semantic", "sens"].some((k) => {
          const v = getAttr(node, k);
          return v === true || v === "true";
        });
        out.push({
          ...(isRef(target) && { target: target.ref }),
          ...(getAttr(node, "query") !== undefined && { query: true }),
          ...(isRef(from) && { scope: from.ref.at(-1)! }),
          ...(semantic && { semantic }),
          ...(agent && { agent }),
          ...(via && { via }),
          owner,
          where: `${ws.rel(ws.fileOf(node))}:${node.span?.line ?? "?"}`,
          reply: hasMessage(nodes.slice(i + 1), ws),
        });
      }
      const own = ws.agentOf(node);
      const actor = getAttr(node, "actor");
      const next = own
        ? own.name
        : isRef(actor)
          ? (ws.agents.get(actor.ref.at(-1)!)?.name ?? agent)
          : agent;
      walk(
        ws.children(node),
        getId(node) && getAttr(node, "file") === undefined
          ? titleOf(node)
          : owner,
        next,
        callableId(node) ?? via,
      );
    });
  };
  walk(ws.body, "index.kn", undefined);
  return out;
}

/** Unde duce un lanț `@X::@Y::@Z`, fără să ruleze nimic (null dacă nu știm). */
function resolveChain(
  ws: Workspace,
  chain: readonly string[],
  player?: Entity,
): string | undefined {
  const [head, ...rest] = chain;
  let cmd = head === "PLAYER" ? player?.cmd : ws.entities.get(head ?? "")?.cmd;
  let id = head === "PLAYER" ? player?.id : head;
  for (const name of rest) {
    if (!cmd) return undefined;
    const m = memberOf(ws, cmd, name);
    if (!m) return undefined;
    if (m.cmd) {
      cmd = m.cmd;
      id = getId(m.cmd);
      continue;
    }
    const v = m.value;
    if (isRef(v) && v.ref.length === 1) {
      id = v.ref[0];
      cmd = ws.entities.get(id!)?.cmd;
      continue;
    }
    return undefined;
  }
  return id;
}

function routes(ws: Workspace, entity: Entity): string[] {
  const out: string[] = [];
  // în corpul unui agent: mereu în promptul lui
  for (let p = entity.parent; p; p = p.parent) {
    const agent = ws.agentOf(p.cmd);
    if (agent) {
      out.push(
        `${agent.name}: mereu, e în corpul lui (intră în prompt la fiecare mesaj)`,
      );
      break;
    }
  }
  const players = [...ws.entities.values()].filter(
    (e) => attrText(e.cmd, "player") !== undefined,
  );
  const sites = callSites(ws);
  for (const r of recalls(ws)) {
    // într-un 📑/🧠 chemat: îl aduc agenții care îl cheamă, prin lanțul de apeluri
    const callers = !r.agent && r.via ? callersOf(ws, sites, r.via) : [];
    const whos = r.agent
      ? [{ who: r.agent, note: "" }]
      : r.via
        ? callers.length
          ? callers.map((c) => ({
              who: c.agent ?? r.owner,
              note: ` — prin ➡️ ${c.chain.map((x) => `@${x}`).join(" → ")} (${c.where})`,
            }))
          : [
              {
                who: r.owner,
                note: ` — în @${r.via}, pe care nu-l cheamă nimeni: nu rulează`,
              },
            ]
        : [
            {
              who: r.owner,
              note: !r.reply
                ? " — un program, nu un agent, și nu urmează niciun 💬: ce aduce se pierde"
                : " — dintr-un program: ajunge doar la 💬 de după el, în aceeași rulare",
            },
          ];
    if (r.target) {
      const hits = (r.target[0] === "PLAYER" ? players : [undefined]).some(
        (p) => resolveChain(ws, r.target!, p) === entity.id,
      );
      if (hits)
        for (const { who, note } of whos)
          out.push(
            `${who}: RECALL @${r.target.join("::@")}   (${r.where})${note}`,
          );
      continue;
    }
    if (!r.query) continue;
    const inScope =
      !r.scope ||
      ws.within(r.scope).some((e) => e === entity && e.id !== r.scope);
    if (!inScope) continue;
    if (r.semantic) {
      if (entity.cmd.emoji !== E.concept && entity.cmd.emoji !== E.fragment)
        continue;
      for (const { who, note } of whos)
        out.push(
          `${who}: RECALL după sens${r.scope ? ` din @${r.scope}` : ""}, când mesajul e despre „${titleOf(entity.cmd)}”   (${r.where})${note}`,
        );
      continue;
    }
    const keys = keysOf(entity.cmd);
    for (const { who, note } of whos)
      out.push(
        `${who}: RECALL după cuvinte${r.scope ? ` din @${r.scope}` : ""}, când mesajul pomenește „${titleOf(entity.cmd)}”${keys.length ? ` sau 🔑 ${keys.slice(0, 5).join(", ")}` : ""}   (${r.where})${note}`,
      );
  }
  return out;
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
    // cunoștințe chemate: intră în context; un fragment, un program sau un agent fără pași: nimic
    const entity = ws?.entities.get(node.target.ref.at(-1)!);
    if (entity && !node.args?.length && ws!.recallsOnCall(entity.cmd))
      return `${label(node)} → în context (cunoștințe)`;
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

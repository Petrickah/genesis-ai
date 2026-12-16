// O sesiune salvată: ce s-a întâmplat în consolă, ca program KN-DSL în `sessions/`.
// Fișierul e generat de cod (AST + printer), nu de LLM, și se poate citi și edita de mână.
// Nu e legat din index.kn: se încarcă doar cu `/session load`, peste starea inițială.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  getAttr,
  isRef,
  parse,
  print,
  type Command,
  type Node,
  type Program,
  type Value,
} from "@genesis/kn-dsl";
import type { LlmProvider } from "./llm.ts";
import type { StateValue } from "./prompt.ts";
import type { JournalEntry, Runtime } from "./runtime.ts";
import { attrText, commandsOf, E, type Workspace } from "./workspace.ts";

export const SESSIONS_DIR = "sessions";

/** Ce mai ține o sesiune, în afară de runtime: unde era consola. */
export interface SessionPlace {
  habitat?: string;
  agent?: string;
}

export interface RestoredSession extends SessionPlace {
  title: string;
  summary?: string;
  /** Ce nu se mai potrivește cu workspace-ul de acum (agenți sau entități care nu mai există). */
  problems: string[];
}

/** Numele fișierului: din numele dat sau din dată („2026-12-16_1430”). */
export function sessionFileName(name: string | undefined, now: Date): string {
  const slug = (name ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "-")
    .replace(/^-|-$/g, "");
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `${slug || stamp}.kn`;
}

/** Sesiunea curentă, ca program KN. */
export function sessionProgram(
  ws: Workspace,
  rt: Runtime,
  place: SessionPlace,
  title: string,
  now: Date,
  /** Rezumatul nou (de la summarizeSession); lipsă = cel cu care a fost reluată sesiunea. */
  summary = rt.summary,
): Program {
  const ref = (id: string): Value =>
    ws.entities.has(id) || ws.agents.has(id) ? { ref: [id] } : id;
  const value = (v: StateValue): Value =>
    typeof v === "string" && (ws.entities.has(v) || ws.agents.has(v))
      ? { ref: [v] }
      : v;
  const body: Node[] = [];

  if (summary)
    body.push(
      command("📝", [["type", "Summary"]], [summary], undefined, [
        "Rezumatul sesiunii (scris de LLM la salvare; îl primesc agenții care au fost de față)",
      ]),
    );

  const state = rt.changedState();
  state.forEach(({ owner, key, value: v }, i) =>
    body.push(
      command(
        "📌",
        [
          ["target", ref(owner)],
          ["set", key],
          ["value", value(v)],
        ],
        undefined,
        undefined,
        i === 0 ? ["Starea 📌 care s-a schimbat față de început"] : undefined,
      ),
    ),
  );

  if (rt.journal.length)
    body.push(
      command(
        "📑",
        [["fragment", "Jurnal"]],
        undefined,
        groups(rt.journal).map((g) =>
          command("📂", [["content", g.where]], g.texts),
        ),
        ["Jurnalul sesiunii, în ordine (RECALL @JOURNAL îl vede din nou)"],
      ),
    );

  const talks = [...ws.agents.values()].filter((a) => a.history.length);
  talks.forEach((agent, i) =>
    body.push(
      command(
        "📑",
        [
          ["fragment", `Conversația cu ${agent.name}`],
          ["agent", { ref: [agent.key] }],
        ],
        undefined,
        agent.history.map((m) =>
          command("📂", [["content", m.role]], [m.content]),
        ),
        i === 0
          ? ["Conversațiile directe: istoricul fiecărui agent"]
          : undefined,
      ),
    ),
  );

  const attrs: [string, Value][] = [
    ["paper", title],
    ["saved", now.toISOString()],
  ];
  if (place.habitat) attrs.push(["habitat", ref(place.habitat)]);
  if (place.agent) attrs.push(["agent", ref(place.agent)]);

  return {
    file: "",
    header: [
      `Sesiune salvată de genesis: ${title}`,
      "",
      "Se reia cu /session load. Fișierul e generat, dar se poate edita: de exemplu,",
      "ștergi din jurnal ce nu vrei să-și mai amintească agenții.",
    ],
    body: [command("📄", attrs, undefined, body)],
  };
}

/** Scrie sesiunea în `sessions/<nume>.kn` și întoarce calea. */
export async function saveSession(
  ws: Workspace,
  rt: Runtime,
  place: SessionPlace,
  name?: string,
  now = new Date(),
  summary?: string,
): Promise<string> {
  const dir = join(ws.root, SESSIONS_DIR);
  await mkdir(dir, { recursive: true });
  // fără nume, fișierul e după dată: nu suprascrie altă sesiune din același minut
  let file = join(dir, sessionFileName(name, now));
  for (let i = 2; !name && existsSync(file); i++)
    file = join(
      dir,
      sessionFileName(undefined, now).replace(/\.kn$/, `-${i}.kn`),
    );
  const title = name?.trim() || sessionFileName(undefined, now).slice(0, -3);
  await writeFile(
    file,
    print(sessionProgram(ws, rt, place, title, now, summary ?? rt.summary)),
  );
  return file;
}

/**
 * Rezumatul sesiunii, scris de LLM: text simplu (nu KN), din rezumatul de dinainte
 * (dacă sesiunea a fost reluată) și jurnal. Codul îl pune în fișier ca `📝(type: "Summary")`.
 */
export async function summarizeSession(
  rt: Runtime,
  llm: LlmProvider,
  model: string,
): Promise<string> {
  const journal = rt.journal.map((j) => `[${j.where}] ${j.text}`).join("\n");
  const text = await llm.complete({
    model,
    temperature: 0.2,
    messages: [
      {
        role: "system",
        content: [
          "Ești cronicarul unei sesiuni de roleplay cu mai multe personaje.",
          "Scrie un rezumat scurt, în română, ca listă de 5–10 fapte (câte un rând, fiecare începând cu „- ”):",
          "ce s-a întâmplat, cine a făcut ce, ce s-a schimbat și ce a rămas nerezolvat.",
          "Doar fapte din jurnal, fără interpretări și fără citate lungi.",
        ].join("\n"),
      },
      {
        role: "user",
        content: [
          ...(rt.summary ? ["Rezumatul de până acum:", rt.summary, ""] : []),
          "Jurnalul:",
          journal || "(gol)",
        ].join("\n"),
      },
    ],
  });
  return text.trim();
}

/** Sesiunile salvate, cele mai noi primele. */
export async function listSessions(ws: Workspace): Promise<string[]> {
  const dir = join(ws.root, SESSIONS_DIR);
  if (!existsSync(dir)) return [];
  const files = (await readdir(dir)).filter((f) => f.endsWith(".kn"));
  return files
    .map((f) => f.slice(0, -3))
    .sort()
    .reverse();
}

/** Găsește fișierul unei sesiuni: numele din `/session` (cu sau fără `.kn`) sau cel dat la salvare. */
export function sessionFile(ws: Workspace, name: string): string {
  const dir = join(ws.root, SESSIONS_DIR);
  const exact = join(dir, name.endsWith(".kn") ? name : `${name}.kn`);
  return existsSync(exact)
    ? exact
    : join(dir, sessionFileName(name, new Date()));
}

/**
 * Reia o sesiune: starea inițială, apoi ce s-a schimbat, jurnalul și conversațiile.
 * Regulile cu condiție deja adevărată nu mai pornesc din nou.
 */
export async function loadSession(
  ws: Workspace,
  rt: Runtime,
  file: string,
): Promise<RestoredSession> {
  const program = parse(await readFile(file, "utf8"), file);
  const paper = commandsOf(program.body).find((c) => c.emoji === E.paper);
  if (!paper) throw new Error(`${file}: nu conține un 📄 de sesiune`);
  return restoreSession(ws, rt, paper);
}

export function restoreSession(
  ws: Workspace,
  rt: Runtime,
  paper: Command,
): RestoredSession {
  const problems: string[] = [];
  const known = (id: string) => ws.entities.has(id) || ws.agents.has(id);
  rt.reset();
  for (const agent of ws.agents.values()) agent.history.length = 0;
  const summary = commandsOf(paper.body ?? []).find(
    (c) => c.emoji === E.note && attrText(c, "type") === "Summary",
  )?.data?.[0];
  rt.summary = typeof summary === "string" ? summary : undefined;

  for (const c of commandsOf(paper.body ?? [])) {
    if (c.emoji === E.state) {
      const owner = refOf(getAttr(c, "target"));
      const key = attrText(c, "set");
      const v = getAttr(c, "value");
      if (!owner || !key || v === undefined) continue;
      if (!known(owner)) {
        problems.push(`@${owner} nu mai există: ${key} nu se reia`);
        continue;
      }
      const restored = isRef(v)
        ? v.ref.at(-1)!
        : typeof v === "object"
          ? undefined
          : v;
      if (restored !== undefined) rt.restoreVar(owner, key, restored);
    } else if (c.emoji === E.fragment) {
      const agentId = refOf(getAttr(c, "agent"));
      const parts = commandsOf(c.body ?? []).filter(
        (p) => p.emoji === E.content,
      );
      if (agentId === undefined) {
        // jurnalul
        for (const p of parts)
          for (const text of p.data ?? [])
            if (typeof text === "string")
              rt.journal.push({ where: attrText(p, "content") ?? "", text });
        continue;
      }
      const agent = ws.agents.get(agentId);
      if (!agent) {
        problems.push(`@${agentId} nu mai există: conversația nu se reia`);
        continue;
      }
      for (const p of parts) {
        const role = attrText(p, "content");
        const content = p.data?.find((d) => typeof d === "string");
        if ((role === "user" || role === "assistant") && content !== undefined)
          agent.history.push({ role, content: String(content) });
      }
    }
  }
  rt.settle();

  const habitat = refOf(getAttr(paper, "habitat"));
  const agent = refOf(getAttr(paper, "agent"));
  return {
    title: attrText(paper, "paper") ?? "",
    ...(rt.summary && { summary: rt.summary }),
    ...(habitat && { habitat }),
    ...(agent && { agent }),
    problems,
  };
}

function refOf(e: unknown): string | undefined {
  return isRef(e) ? e.ref.at(-1) : undefined;
}

/** Intrările la rând din același loc, împreună. */
function groups(journal: JournalEntry[]): { where: string; texts: string[] }[] {
  const out: { where: string; texts: string[] }[] = [];
  for (const j of journal) {
    const last = out.at(-1);
    if (last && last.where === j.where) last.texts.push(j.text);
    else out.push({ where: j.where, texts: [j.text] });
  }
  return out;
}

function command(
  emoji: string,
  attrs: [string, Value][],
  data?: Value[],
  body?: Node[],
  before?: string[],
): Command {
  return {
    kind: "command",
    step: false,
    emoji,
    attrs: attrs.map(([key, value]) => ({ key, value })),
    ...(data && { data }),
    ...(body && { body }),
    ...(before && { comments: { before } }),
  };
}

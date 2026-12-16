// O sesiune compilată într-o scenă: libretul a ce s-a întâmplat, ca program KN rulabil.
// LLM-ul alege momentele importante și răspunde cu JSON (SCENE_FORMAT); codul validează
// și scrie KN (AST + printer). Prima formă e liniară: replici (📂) și fapte (📌), în ordine,
// fără ramuri sau reguli.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  print,
  type Attribute,
  type Command,
  type Node,
  type Program,
  type Value,
} from "@genesis/kn-dsl";
import type { Agent } from "./agent.ts";
import type { LlmProvider } from "./llm.ts";
import type { StateValue } from "./prompt.ts";
import type { Runtime } from "./runtime.ts";
import { humanize, normalize, type Workspace } from "./workspace.ts";

/** Ce cere LLM-ul: marcajul după care îl recunoaște și mock-ul. */
export const SCENE_FORMAT = "Format: răspunde doar cu JSON, o scenă:";

/** Câte momente are cel mult o scenă compilată. */
const MAX_BEATS = 40;

/** Scena, așa cum o descrie LLM-ul (după validare). */
export interface SceneSpec {
  title: string;
  summary?: string;
  /** Personaje noi (cele existente se folosesc prin id). */
  cast: { name: string; traits: string[] }[];
  /** Starea de la începutul scenei. */
  facts: { who: string; key: string; value: StateValue }[];
  beats: SceneBeat[];
}

export type SceneBeat =
  | { who: string; say: string; to: string; tone?: string }
  | { who: string; set: string; value: StateValue }
  | { event: string };

/** Cererea pentru LLM: distribuția (cu id-uri), starea, rezumatul și jurnalul. */
export function compileRequest(ws: Workspace, rt: Runtime) {
  const present = [...ws.agents.values()].filter((a) =>
    rt.journal.some((j) =>
      a.names.some(
        (n) =>
          j.text.startsWith(`${n} `) ||
          j.text.startsWith(`${n}:`) ||
          j.text.includes(`→ ${n}`),
      ),
    ),
  );
  const cast = present.map((a) => {
    const state = Object.entries(rt.stateOf(a.key))
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      .join(", ");
    const aliases = a.aliases.length
      ? ` (îi mai spune: ${a.aliases.join(", ")})`
      : "";
    return `- ${a.key}: ${a.name}${aliases}${state ? `; stare acum: ${state}` : ""}`;
  });
  return [
    {
      role: "system" as const,
      content: [
        "Transformi jurnalul unei sesiuni de roleplay într-o scenă de teatru: un libret liniar,",
        "doar cu momentele importante, în ordinea în care s-au întâmplat.",
        "- Păstrează replicile care duc povestea; le poți scurta, dar nu inventa fapte.",
        "- Lasă deoparte glumele de umplutură, repetițiile și ce nu schimbă nimic.",
        "- facts = starea de la începutul scenei; set = o stare care se schimbă pe parcurs.",
        '- who și to: id-ul unui personaj din Distribuție, "user" pentru utilizator,',
        "  sau numele unui personaj nou, pe care îl pui și în cast, cu câteva trăsături.",
        `- Cel mult ${MAX_BEATS} de momente.`,
        SCENE_FORMAT,
        '{"title": "...", "summary": "o frază", "cast": [{"name": "...", "traits": ["..."]}],',
        ' "facts": [{"who": "ID", "key": "CHEIE", "value": "..."}],',
        ' "beats": [{"who": "ID", "say": "replica", "to": "ID|user", "tone": "ANGER"},',
        '           {"who": "ID", "set": "CHEIE", "value": "..."}, {"event": "NUME"}]}',
      ].join("\n"),
    },
    {
      role: "user" as const,
      content: [
        "Distribuție:",
        ...(cast.length ? cast : ["(nimeni)"]),
        ...(rt.summary ? ["", "Rezumatul de până acum:", rt.summary] : []),
        "",
        "Jurnalul:",
        ...rt.journal.map((j) => `[${j.where}] ${j.text}`),
      ].join("\n"),
    },
  ];
}

/** Cere scena de la LLM și o validează. Aruncă o eroare clară dacă JSON-ul nu e bun. */
export async function compileSession(
  ws: Workspace,
  rt: Runtime,
  llm: LlmProvider,
  model: string,
): Promise<SceneSpec> {
  const text = await llm.complete({
    model,
    temperature: 0.2,
    messages: compileRequest(ws, rt),
  });
  return parseSceneSpec(text, ws);
}

/** JSON-ul de la LLM → SceneSpec. Momentele cu un personaj necunoscut se ignoră. */
export function parseSceneSpec(text: string, ws: Workspace): SceneSpec {
  const json = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "");
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error(
      `LLM-ul n-a răspuns cu JSON: ${text.slice(0, 160).replace(/\s+/g, " ")}…`,
    );
  }
  if (!isObject(raw)) throw new Error("scena trebuie să fie un obiect JSON");
  const cast = (Array.isArray(raw.cast) ? raw.cast : [])
    .filter(isObject)
    .map((c) => ({
      name: String(c.name ?? "").trim(),
      traits: (Array.isArray(c.traits) ? c.traits : []).map(String),
    }))
    .filter((c) => c.name);
  const known = (who: unknown) =>
    typeof who === "string" &&
    (who === "user" ||
      !!ws.findAgent(who) ||
      cast.some((c) => normalize(c.name) === normalize(who)));
  const value = (v: unknown): StateValue | undefined =>
    typeof v === "string" || typeof v === "number" || typeof v === "boolean"
      ? v
      : undefined;

  const facts = (Array.isArray(raw.facts) ? raw.facts : [])
    .filter(isObject)
    .flatMap((f) => {
      const v = value(f.value);
      return known(f.who) && typeof f.key === "string" && v !== undefined
        ? [{ who: String(f.who), key: stateKey(f.key), value: v }]
        : [];
    });
  const beats: SceneBeat[] = (Array.isArray(raw.beats) ? raw.beats : [])
    .filter(isObject)
    .flatMap((b): SceneBeat[] => {
      if (typeof b.event === "string" && b.event.trim())
        return [{ event: stateKey(b.event) }];
      if (!known(b.who) || b.who === "user") return [];
      if (typeof b.say === "string" && b.say.trim())
        return [
          {
            who: String(b.who),
            say: b.say.trim(),
            to: known(b.to) ? String(b.to) : "user",
            ...(typeof b.tone === "string" && b.tone.trim()
              ? { tone: b.tone.trim() }
              : {}),
          },
        ];
      const v = value(b.value);
      if (typeof b.set === "string" && v !== undefined)
        return [{ who: String(b.who), set: stateKey(b.set), value: v }];
      return [];
    })
    .slice(0, MAX_BEATS);
  if (!beats.length) throw new Error("scena n-are niciun moment valid");
  return {
    title: String(raw.title ?? "").trim() || "Sesiune",
    ...(typeof raw.summary === "string" &&
      raw.summary.trim() && { summary: raw.summary.trim() }),
    cast,
    facts,
    beats,
  };
}

/**
 * Scena ca program KN: un 📄 cu personajele noi, faptele de la început și momentele,
 * fiecare agent jucând în rolul lui (👤(actor: @ID)). Replicile la rând ale aceluiași
 * personaj stau în același bloc; dialogul alternat înseamnă blocuri succesive.
 */
export function sceneProgram(
  ws: Workspace,
  spec: SceneSpec,
  id: string,
  source: string,
): Program {
  const newIds = new Map<string, string>();
  for (const c of spec.cast) {
    if (ws.findAgent(c.name)) continue;
    let key = `${id}_AGT_${identifier(c.name)}`;
    for (
      let i = 2;
      ws.entities.has(key) || [...newIds.values()].includes(key);
      i++
    )
      key = `${id}_AGT_${identifier(c.name)}_${i}`;
    newIds.set(normalize(c.name), key);
  }
  const resolve = (who: string): string | null => {
    if (who === "user") return null;
    const agent: Agent | undefined = ws.findAgent(who);
    return agent?.key ?? newIds.get(normalize(who)) ?? null;
  };
  const ref = (key: string): Value => ({ ref: [key] });
  const val = (v: StateValue): Value =>
    typeof v === "string" && (ws.entities.has(v) || ws.agents.has(v))
      ? ref(v)
      : v;

  const body: Node[] = [];
  if (spec.summary) body.push(cmd("📝", [], [spec.summary]));
  for (const c of spec.cast) {
    const key = newIds.get(normalize(c.name));
    if (!key) continue;
    body.push(
      cmd(
        "👤",
        [
          ["agent", c.name],
          ["id", ref(key)],
        ],
        undefined,
        c.traits.length ? [cmd("📝", [], c.traits)] : undefined,
      ),
    );
  }

  // blocuri de rol: pașii la rând ai aceluiași personaj, împreună
  const steps: Node[] = [];
  const open: { who: string | null; body: Node[] } = { who: null, body: [] };
  const flush = () => {
    if (open.who && open.body.length)
      steps.push(
        cmd("👤", [["actor", ref(open.who)]], undefined, open.body, true),
      );
    open.who = null;
    open.body = [];
  };
  const inRole = (who: string, node: Node) => {
    if (open.who !== who) {
      flush();
      open.who = who;
    }
    open.body.push(node);
  };

  for (const f of spec.facts) {
    const who = resolve(f.who);
    if (who)
      inRole(
        who,
        cmd(
          "📌",
          [
            ["set", f.key],
            ["value", val(f.value)],
          ],
          undefined,
          undefined,
          true,
        ),
      );
  }
  flush();
  const firstBeat = steps.length;
  for (const b of spec.beats) {
    if ("event" in b) {
      flush();
      steps.push(cmd("📡", [["event", b.event]], undefined, undefined, true));
      continue;
    }
    const who = resolve(b.who);
    if (!who) continue;
    if ("say" in b) {
      const to = resolve(b.to);
      inRole(
        who,
        cmd(
          "💬",
          [
            ["type", "Line"],
            ["to", to ? ref(to) : ref("USER")],
          ],
          undefined,
          [
            ...(b.tone ? [cmd("🎭", [["intent", b.tone.toUpperCase()]])] : []),
            cmd("📂", [["content", "Line"]], [b.say]),
          ],
          true,
        ),
      );
    } else {
      inRole(
        who,
        cmd(
          "📌",
          [
            ["set", b.set],
            ["value", val(b.value)],
          ],
          undefined,
          undefined,
          true,
        ),
      );
    }
  }
  flush();
  if (steps[0]) note(steps[0], "Faptele de la început");
  if (steps[firstBeat]) note(steps[firstBeat], "Momentele, în ordine");

  return {
    file: "",
    header: [
      `${spec.title} — scenă compilată din sesiunea „${source}”`,
      "",
      "Un libret liniar: replicile (📂) și faptele (📌), în ordinea în care s-au întâmplat.",
      "Generat de genesis (LLM-ul a ales momentele, codul a scris KN-ul); se poate edita.",
      `Se rulează cu /run @${id}.`,
    ],
    body: [
      cmd(
        "📄",
        [
          ["paper", spec.title],
          ["id", ref(id)],
        ],
        undefined,
        [...body, ...steps],
        true,
      ),
    ],
  };
}

/** Scrie scena în `scenes/<nume>.kn` și întoarce calea și id-ul. */
export async function writeScene(
  ws: Workspace,
  spec: SceneSpec,
  source: string,
): Promise<{ file: string; id: string }> {
  const slug = identifier(spec.title).toLowerCase() || "sesiune";
  let id = `SCN_${identifier(spec.title)}`;
  for (let i = 2; ws.entities.has(id); i++)
    id = `SCN_${identifier(spec.title)}_${i}`;
  const dir = join(ws.root, "scenes");
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${slug}${id.match(/_\d+$/)?.[0] ?? ""}.kn`);
  await writeFile(file, print(sceneProgram(ws, spec, id, source)));
  return { file, id };
}

// ── Ajutoare ─────────────────────────────────────────────────────────────

function cmd(
  emoji: string,
  attrs: [string, Value][],
  data?: Value[],
  body?: Node[],
  step = false,
): Command {
  return {
    kind: "command",
    step,
    emoji,
    ...(attrs.length && {
      attrs: attrs.map(([key, value]): Attribute => ({ key, value })),
    }),
    ...(data && { data }),
    ...(body && { body }),
  };
}

function note(node: Node, text: string): void {
  node.comments = { before: [text] };
}

/** „Evantaiele lui Anran!” → EVANTAIELE_LUI_ANRAN */
function identifier(text: string): string {
  return normalize(text).toUpperCase().replace(/\s+/g, "_").slice(0, 40);
}

/** O cheie de stare ca în restul exemplelor: ZHUQUE_FANS. */
function stateKey(text: string): string {
  return identifier(humanize(text)) || "FACT";
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

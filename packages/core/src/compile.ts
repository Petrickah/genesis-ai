// O sesiune compilată într-o scenă: libretul a ce s-a întâmplat, ca program KN rulabil.
// LLM-ul alege momentele importante și răspunde cu JSON (SCENE_FORMAT); codul validează
// și scrie KN (AST + printer). Prima formă e liniară: replici (📂) și fapte (📌), în ordine,
// fără ramuri sau reguli. Faptele de la început și de la final le pune codul, din starea
// declarată în fișiere și din starea sesiunii; LLM-ul doar așază schimbările pe parcurs.
// Implicit, scena e capitolul curent (sau ultimul cu ceva în el). Un subiect care e titlul
// unui capitol alege capitolul; altfel, din toată sesiunea rămâne doar firul subiectului.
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
import type { JournalEntry, Runtime } from "./runtime.ts";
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
  /** Starea de la începutul scenei (o pune codul, nu LLM-ul). */
  facts: Fact[];
  beats: SceneBeat[];
  /** Starea de la final, unde momentele n-au ajuns singure la ea (tot din cod). */
  ending: Fact[];
}

export interface Fact {
  who: string;
  key: string;
  value: StateValue;
}

/** O schimbare de stare din sesiune: de la valoarea din fișiere la cea de acum. */
interface Change {
  who: string;
  key: string;
  from?: StateValue;
  to: StateValue;
}

/** Cât context se păstrează în jurul unei intrări despre subiect (replicile vecine). */
const THREAD_CONTEXT = 2;

export type SceneBeat =
  | { who: string; say: string; to: string; tone?: string }
  | { who: string; set: string; value: StateValue }
  | { event: string };

/**
 * Firul unui subiect din jurnal: intrările care îl pomenesc (în text sau în locul unde
 * s-au întâmplat) și câte două replici în jurul lor, ca răspunsurile să nu rămână fără
 * întrebare. Fără subiect: tot jurnalul.
 */
export function selectThread(
  journal: JournalEntry[],
  subject?: string,
): JournalEntry[] {
  const words = normalize(subject ?? "")
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .map((w) => w.slice(0, Math.max(3, w.length - 3)));
  if (!words.length) return journal;
  const hit = journal.map((j) => {
    const text = normalize(`${j.where} ${j.text}`);
    return words.some((w) => text.includes(w));
  });
  return journal.filter((_, i) =>
    hit
      .slice(Math.max(0, i - THREAD_CONTEXT), i + THREAD_CONTEXT + 1)
      .some(Boolean),
  );
}

/** Agenții care apar în jurnal: vorbesc sau li se vorbește. */
function presentIn(ws: Workspace, journal: JournalEntry[]): Agent[] {
  return [...ws.agents.values()].filter((a) =>
    journal.some((j) =>
      a.names.some(
        (n) =>
          j.text.startsWith(`${n} `) ||
          j.text.startsWith(`${n}:`) ||
          j.text.includes(`→ ${n}`),
      ),
    ),
  );
}

/** Ce s-a schimbat în sesiune față de fișiere, pentru niște agenți. */
function changes(rt: Runtime, agents: string[]): Change[] {
  const initial = rt.initialState();
  return agents.flatMap((who) =>
    Object.entries(rt.stateOf(who))
      .filter(([key, to]) => initial.get(who)?.get(key) !== to)
      .map(([key, to]) => {
        const from = initial.get(who)?.get(key);
        return { who, key, to, ...(from !== undefined && { from }) };
      }),
  );
}

/** Ce intră în scenă: un capitol întreg sau firul unui subiect, cu rezumatul potrivit. */
export function sceneSource(
  rt: Runtime,
  subject?: string,
): { journal: JournalEntry[]; chapter?: string; summary?: string } {
  const wanted = normalize(subject ?? "");
  let index = wanted
    ? rt.chapters.findIndex((c) => normalize(c.title) === wanted)
    : rt.chapter;
  if (wanted && index < 0)
    index = rt.chapters.findIndex((c) => normalize(c.title).includes(wanted));
  if (index < 0) return { journal: selectThread(rt.journal, subject) };
  // capitolul abia început (de exemplu, la reluarea sesiunii): cel dinainte
  while (!wanted && index > 0 && !rt.chapterJournal(index).length) index--;
  const chapter = rt.chapters[index]!;
  return {
    journal: rt.chapterJournal(index),
    chapter: chapter.title,
    ...(chapter.summary && { summary: chapter.summary }),
  };
}

/** Cererea pentru LLM: distribuția (cu id-uri și ce s-a schimbat), rezumatul și jurnalul. */
export function compileRequest(ws: Workspace, rt: Runtime, subject?: string) {
  const source = sceneSource(rt, subject);
  const { journal } = source;
  // un capitol ales după titlu nu mai e „un subiect” de filtrat
  if (source.chapter) subject = undefined;
  const present = presentIn(ws, journal);
  const changed = changes(
    rt,
    present.map((a) => a.key),
  );
  const cast = present.map((a) => {
    const aliases = a.aliases.length
      ? ` (îi mai spune: ${a.aliases.join(", ")})`
      : "";
    const moved = changed
      .filter((c) => c.who === a.key)
      .map(
        (c) =>
          `${c.key}: ${c.from === undefined ? "(nimic)" : JSON.stringify(c.from)} → ${JSON.stringify(c.to)}`,
      );
    return `- ${a.key}: ${a.name}${aliases}${moved.length ? `; s-a schimbat: ${moved.join(", ")}` : ""}`;
  });
  return [
    {
      role: "system" as const,
      content: [
        "Transformi jurnalul unei sesiuni de roleplay într-o scenă de teatru: un libret liniar,",
        "doar cu momentele importante, în ordinea în care s-au întâmplat.",
        "- Păstrează replicile care duc povestea; le poți scurta, dar nu inventa fapte.",
        '- Păstrează și replicile utilizatorului la care răspunde cineva (who: "user"),',
        "  ca răspunsurile să aibă o întrebare.",
        "- Lasă deoparte glumele de umplutură, repetițiile și ce nu schimbă nimic.",
        ...(subject
          ? [
              `- Scena e despre: ${subject}. Lasă deoparte tot ce ține de alte subiecte.`,
            ]
          : [
              "- Dacă jurnalul are mai multe fire fără legătură, păstrează doar firul principal.",
            ]),
        "- set = o stare care se schimbă: pune-l în momentul în care s-a schimbat",
        "  (vezi „s-a schimbat” la Distribuție și rândurile cu „=” din jurnal).",
        '- who și to: id-ul unui personaj din Distribuție, "user" pentru utilizator,',
        "  sau numele unui personaj nou, pe care îl pui și în cast, cu câteva trăsături.",
        `- Cel mult ${MAX_BEATS} de momente.`,
        SCENE_FORMAT,
        '{"title": "...", "summary": "o frază", "cast": [{"name": "...", "traits": ["..."]}],',
        ' "beats": [{"who": "ID|user", "say": "replica", "to": "ID|user", "tone": "ANGER"},',
        '           {"who": "ID", "set": "CHEIE", "value": "..."}, {"event": "NUME"}]}',
      ].join("\n"),
    },
    {
      role: "user" as const,
      content: [
        ...(subject ? [`Subiectul: ${subject}`, ""] : []),
        ...(source.chapter ? [`Capitolul: ${source.chapter}`, ""] : []),
        "Distribuție:",
        ...(cast.length ? cast : ["(nimeni)"]),
        ...(source.summary
          ? ["", "Rezumatul de până acum:", source.summary]
          : []),
        "",
        "Jurnalul:",
        ...journal.map((j) => `[${j.where}] ${j.text}`),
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
  subject?: string,
): Promise<SceneSpec> {
  const text = await llm.complete({
    model,
    temperature: 0.2,
    messages: compileRequest(ws, rt, subject),
    purpose: "scenă",
  });
  return withFacts(parseSceneSpec(text, ws), ws, rt);
}

/**
 * Faptele scenei, din cod: pentru personajele care joacă în ea și pentru ce s-a schimbat
 * în sesiune, valoarea din fișiere la început și cea din sesiune la final (doar unde
 * momentele așezate de LLM n-au ajuns singure acolo).
 */
export function withFacts(
  spec: SceneSpec,
  ws: Workspace,
  rt: Runtime,
): SceneSpec {
  const inScene = new Set(
    spec.beats.flatMap((b) =>
      "event" in b
        ? []
        : [b.who, "to" in b ? b.to : ""]
            .map((w) => ws.findAgent(w)?.key)
            .filter((k): k is string => !!k),
    ),
  );
  const changed = changes(rt, [...inScene]);
  const facts = changed.flatMap((c) =>
    c.from === undefined ? [] : [{ who: c.who, key: c.key, value: c.from }],
  );
  // unde ajunge fiecare cheie după momente
  const last = new Map(facts.map((f) => [`${f.who}:${f.key}`, f.value]));
  for (const b of spec.beats)
    if ("set" in b) {
      const who = ws.findAgent(b.who)?.key;
      if (who) last.set(`${who}:${b.set}`, b.value);
    }
  const ending = changed
    .filter((c) => !same(last.get(`${c.who}:${c.key}`), c.to))
    .map((c) => ({ who: c.who, key: c.key, value: c.to }));
  return { ...spec, facts, ending };
}

/** 40 și "40" sunt aceeași valoare (LLM-ul scrie des numerele ca text). */
function same(a: StateValue | undefined, b: StateValue): boolean {
  return a !== undefined && String(a) === String(b);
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

  const beats: SceneBeat[] = (Array.isArray(raw.beats) ? raw.beats : [])
    .filter(isObject)
    .flatMap((b): SceneBeat[] => {
      if (typeof b.event === "string" && b.event.trim())
        return [{ event: stateKey(b.event) }];
      if (!known(b.who)) return [];
      // utilizatorul spune ceva cuiva din scenă; altceva nu face
      if (b.who === "user")
        return typeof b.say === "string" &&
          b.say.trim() &&
          known(b.to) &&
          b.to !== "user"
          ? [{ who: "user", say: b.say.trim(), to: String(b.to) }]
          : [];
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
    facts: [],
    beats,
    ending: [],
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
    Array.isArray(v)
      ? v.join(", ")
      : typeof v === "string" && (ws.entities.has(v) || ws.agents.has(v))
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

  const setState = (who: string, key: string, value: StateValue) =>
    inRole(
      who,
      cmd(
        "📌",
        [
          ["set", key],
          ["value", val(value)],
        ],
        undefined,
        undefined,
        true,
      ),
    );
  const line = (attrs: [string, Value][], say: string, tone?: string) =>
    cmd("💬", [["type", "Line"], ...attrs], undefined, [
      ...(tone ? [cmd("🎭", [["intent", tone.toUpperCase()]])] : []),
      cmd("📂", [["content", "Line"]], [say]),
    ]);
  const step = (node: Command) => ((node.step = true), node);

  for (const f of spec.facts) {
    const who = resolve(f.who);
    if (who) setState(who, f.key, f.value);
  }
  flush();
  const firstBeat = steps.length;
  for (const b of spec.beats) {
    if ("event" in b) {
      flush();
      steps.push(cmd("📡", [["event", b.event]], undefined, undefined, true));
      continue;
    }
    if ("say" in b && b.who === "user") {
      // replica utilizatorului: nu e un rol, stă direct în scenă
      const to = resolve(b.to);
      if (!to) continue;
      flush();
      steps.push(
        step(
          line(
            [
              ["from", ref("USER")],
              ["to", ref(to)],
            ],
            b.say,
          ),
        ),
      );
      continue;
    }
    const who = resolve(b.who);
    if (!who) continue;
    if ("say" in b) {
      const to = resolve(b.to);
      inRole(who, step(line([["to", ref(to ?? "USER")]], b.say, b.tone)));
    } else setState(who, b.set, b.value);
  }
  flush();
  const lastBeat = steps.length;
  for (const f of spec.ending) {
    const who = resolve(f.who);
    if (who) setState(who, f.key, f.value);
  }
  flush();
  if (firstBeat > 0) note(steps[0]!, "Faptele de la început");
  if (steps[firstBeat] && lastBeat > firstBeat)
    note(steps[firstBeat], "Momentele, în ordine");
  if (steps[lastBeat]) note(steps[lastBeat], "Cum se încheie sesiunea");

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

// O fișă de personaj în proză (markdown) → ciornă de agent KN. LLM-ul doar sortează
// propozițiile fișei pe categorii (CARD_FORMAT, JSON). Codul numerotează rândurile fișei,
// iar LLM-ul spune doar numerele din care vine fiecare element: textul exact îl pune codul
// (un model mic nu copiază fidel). Codul validează și scrie KN-ul (AST + printer), cu
// rândul din fișă ca comentariu deasupra fiecărui rând KN. Ciorna ajunge în drafts/.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  print,
  type Attribute,
  type Command,
  type Expr,
  type Node,
  type Program,
  type Value,
} from "@genesis/kn-dsl";
import { parseFrontmatter } from "./frontmatter.ts";
import type { LlmProvider } from "./llm.ts";
import type { StateValue } from "./prompt.ts";
import { normalize, type Workspace } from "./workspace.ts";

/** Ce cere LLM-ului: marcajul după care îl recunoaște și mock-ul. */
export const CARD_FORMAT = "Format: răspunde doar cu JSON, o fișă:";

/** Dosarul ciornelor (nu se încarcă; `/index` nu le propune). */
export const DRAFTS_DIR = "drafts";

interface Sourced {
  /** Propoziția din fișă din care vine elementul. */
  source: string;
}

export interface CardSpec {
  name: string;
  aliases: (Sourced & { value: string })[];
  stance?: Sourced & { value: string; traits: string[] };
  keys: (Sourced & { value: string })[];
  facts: (Sourced & { text: string })[];
  state: (Sourced & { key: string; value: StateValue })[];
  links: (Sourced & { type: string; to: string })[];
  rules: (Sourced & { when: string[]; do: string })[];
  guidance: (Sourced & { text: string })[];
  voice: (Sourced & { line: string })[];
  dropped: (Sourced & { why: string })[];
}

/**
 * Rândurile fișei, numerotate de la 1: textul fără markdown, un paragraf lung tăiat în
 * propoziții. Titlurile nu au număr (sunt context, nu surse).
 */
export function cardLines(card: string): { lines: string[]; text: string } {
  const { body } = parseFrontmatter(card);
  const lines: string[] = [];
  const shown: string[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^-{3,}$/.test(line)) continue;
    const clean = line
      .replace(/^#+\s*/, "")
      .replace(/^[•*-]\s+/, "")
      .replace(/\*\*|__|`/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) continue;
    if (/^#/.test(line)) {
      shown.push(`### ${clean}`);
      continue;
    }
    const parts =
      clean.length > 200 ? clean.split(/(?<=[.!?])\s+(?=\p{Lu})/u) : [clean];
    for (const part of parts) {
      lines.push(part);
      shown.push(`[${lines.length}] ${part}`);
    }
  }
  return { lines, text: shown.join("\n") };
}

/** Cererea pentru LLM: fișa, cu rândurile numerotate. */
export function cardRequest(card: string) {
  const { text } = cardLines(card);
  return [
    {
      role: "system" as const,
      content: [
        "Transformi o fișă de personaj, scrisă în proză, în date pentru o fișă de agent.",
        "Rândurile fișei sunt numerotate ([3] …); titlurile (###) n-au număr, sunt doar context.",
        'Fiecare element are "from": numerele rândurilor din care vine, de exemplu [3] sau [3, 4].',
        "Nu inventa nimic ce nu e în fișă; ce nu se potrivește nicăieri lași deoparte. Categoriile:",
        "- name: numele scurt sub care e cunoscut în povești (de exemplu „Anran”, nu",
        "  „Anran Ye”; „Cypher”, nu „Douglas Ramsey”). Celelalte nume merg la aliases.",
        "- aliases: alte nume (nume civil, porecle, alias operativ).",
        "- stance: un cuvânt pentru atitudine și 2–4 trăsături scurte (din profilul psihologic).",
        "- keys: 3–6 domenii, câte un cuvânt.",
        "- facts: propoziții scurte, la persoana a treia, cu fapte despre cine e (rol, origine,",
        "  familie). Fără superlative și fără metafore de sistem.",
        "- state: fapte cu o valoare precisă (un număr de subiect, cine deține ce); key în",
        '  MAJUSCULE_CU_UNDERSCORE; numerele ca numere (8, nu "08").',
        "- links: legături cu alte personaje numite în fișă: type (Sibling, Mentor, Ally,",
        "  Rival…), to = numele celuilalt. Dacă fișa nu-l numește („sora mai mare”), pune",
        "  faptul la facts, nu la links.",
        "- rules: doar comportament declanșat de ce scrie utilizatorul: when = 2–5 cuvinte",
        "  sau rădăcini pe care le-ar scrie el (cu litere mici), do = o instrucțiune completă,",
        "  la imperativ, pentru personaj. Declanșatorii care nu sunt în mesajul utilizatorului",
        "  (evenimente ale sistemului, „mereu activ”) merg la dropped.",
        "- guidance: cum să gândească sau să răspundă în general; o instrucțiune completă,",
        "  la imperativ, pe element.",
        "- voice: replici citate exact în fișă (dacă nu sunt, listă goală).",
        "- dropped: ce nu e despre personaj (statusuri, coduri, metadate de sistem) sau nu se",
        "  poate traduce, cu un motiv scurt.",
        CARD_FORMAT,
        '{"name": "...", "aliases": [{"value": "...", "from": [1]}],',
        ' "stance": {"value": "...", "traits": ["..."], "from": [1]},',
        ' "keys": [{"value": "...", "from": [1]}], "facts": [{"text": "...", "from": [1]}],',
        ' "state": [{"key": "CHEIE", "value": "...", "from": [1]}],',
        ' "links": [{"type": "...", "to": "...", "from": [1]}],',
        ' "rules": [{"when": ["..."], "do": "...", "from": [1]}],',
        ' "guidance": [{"text": "...", "from": [1]}], "voice": [{"line": "...", "from": [1]}],',
        ' "dropped": [{"why": "...", "from": [1]}]}',
      ].join("\n"),
    },
    { role: "user" as const, content: text },
  ];
}

/** Cere sortarea de la LLM și o validează. */
export async function draftCard(
  card: string,
  llm: LlmProvider,
  model: string,
): Promise<CardSpec> {
  const text = await llm.complete({
    model,
    temperature: 0.2,
    messages: cardRequest(card),
  });
  return parseCardSpec(text, cardLines(card).lines);
}

/**
 * JSON-ul de la LLM → CardSpec. `from` (numerele rândurilor) devine textul exact al
 * rândurilor; un număr care nu există se ignoră. Elementele fără conținut ies.
 */
export function parseCardSpec(text: string, lines: string[]): CardSpec {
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
  if (!isObject(raw)) throw new Error("fișa trebuie să fie un obiect JSON");
  const name = str(raw.name);
  if (!name) throw new Error("fișa n-are un nume");
  const items = (key: string) =>
    (Array.isArray(raw[key]) ? raw[key] : []).filter(isObject);
  const source = (o: Record<string, unknown>) =>
    (Array.isArray(o.from) ? o.from : [o.from])
      .map((n) => (typeof n === "number" ? lines[n - 1] : undefined))
      .filter((l): l is string => !!l)
      .join(" / ");
  const stance = isObject(raw.stance) ? raw.stance : undefined;
  return {
    name,
    aliases: items("aliases").flatMap((o) =>
      str(o.value) && normalize(str(o.value)) !== normalize(name)
        ? [{ value: str(o.value), source: source(o) }]
        : [],
    ),
    ...(stance &&
      str(stance.value) && {
        stance: {
          value: str(stance.value),
          traits: (Array.isArray(stance.traits) ? stance.traits : [])
            .map(str)
            .filter(Boolean),
          source: source(stance),
        },
      }),
    keys: items("keys").flatMap((o) =>
      keyName(str(o.value)) ? [{ value: str(o.value), source: source(o) }] : [],
    ),
    facts: items("facts").flatMap((o) =>
      str(o.text) ? [{ text: str(o.text), source: source(o) }] : [],
    ),
    state: items("state").flatMap((o) => {
      // „08” e tot un număr
      const value =
        typeof o.value === "number" || typeof o.value === "boolean"
          ? o.value
          : /^\d+$/.test(str(o.value))
            ? Number(str(o.value))
            : str(o.value);
      const key = stateKey(str(o.key));
      return key && value !== "" ? [{ key, value, source: source(o) }] : [];
    }),
    links: items("links").flatMap((o) =>
      str(o.type) && str(o.to)
        ? [{ type: str(o.type), to: str(o.to), source: source(o) }]
        : [],
    ),
    rules: items("rules").flatMap((o) => {
      const when = (Array.isArray(o.when) ? o.when : [])
        .map((w) => str(w).toLowerCase())
        .filter(Boolean);
      return when.length && str(o.do)
        ? [{ when, do: str(o.do), source: source(o) }]
        : [];
    }),
    guidance: items("guidance").flatMap((o) =>
      str(o.text) ? [{ text: str(o.text), source: source(o) }] : [],
    ),
    voice: items("voice").flatMap((o) =>
      str(o.line) ? [{ line: str(o.line), source: source(o) }] : [],
    ),
    dropped: items("dropped").flatMap((o) =>
      source(o) ? [{ why: str(o.why), source: source(o) }] : [],
    ),
  };
}

/** Ciorna ca program KN: agentul, cu rândul din fișă deasupra fiecărui rând KN. */
export function cardProgram(
  ws: Workspace,
  spec: CardSpec,
  from: string,
  id = agentId(spec.name),
): Program {
  // rândul exact din fișă; fără el, LLM-ul n-a spus de unde vine elementul
  const quote = (s: Sourced) =>
    s.source ? `„${oneLine(s.source)}”` : "⚠ LLM-ul n-a spus din ce rând vine";
  const ref = (key: string): Value => ({ ref: [key] });
  const body: Node[] = [];
  const add = (node: Command, comments: string[]) => {
    if (comments.length) node.comments = { before: comments };
    body.push(node);
  };

  if (spec.stance)
    add(cmd("🧩", [["stance", spec.stance.value]], spec.stance.traits), [
      quote(spec.stance),
    ]);
  if (spec.keys.length)
    add(
      cmd(
        "🔑",
        [],
        spec.keys.map((k) => ref(keyName(k.value))),
      ),
      spec.keys.map((k) => `@${keyName(k.value)} ← ${quote(k)}`),
    );
  if (spec.facts.length)
    add(
      cmd(
        "📝",
        [],
        spec.facts.map((f) => f.text),
      ),
      spec.facts.map((f) => `• ${quote(f)}`),
    );
  for (const s of spec.state)
    add(
      cmd("📌", [
        ["set", s.key],
        ["value", s.value],
      ]),
      [quote(s)],
    );
  for (const l of spec.links) {
    const other = ws.findAgent(l.to);
    if (other) add(cmd("🔗", [["type", l.type]], [ref(other.key)]), [quote(l)]);
    else
      body.push({
        kind: "command",
        step: false,
        emoji: "📝",
        data: [`Legătură (${l.type}): ${l.to}.`],
        comments: {
          before: [
            quote(l),
            `${l.to} nu e încă agent: când îl faci, înlocuiește rândul cu 🔗(type: "${l.type}") [ @… ]`,
          ],
        },
      });
  }

  // comportamentul: reguli pe ce scrie utilizatorul, apoi instrucțiunile generale
  if (spec.rules.length || spec.guidance.length) {
    const branches: Command[] = spec.rules.map((r) => {
      const branch = cmd("⚓️", [["condition", matches(r.when)]], undefined, [
        reply([r.do]),
      ]);
      branch.comments = { before: [quote(r)] };
      return branch;
    });
    const fallback = cmd("⚓️", [], undefined, [
      cmd(
        "🧬",
        [
          ["op", "RECALL"],
          ["target", ref("JOURNAL")],
        ],
        undefined,
        undefined,
        true,
      ),
      reply(spec.guidance.map((g) => g.text)),
    ]);
    fallback.comments = {
      before: [
        "Altfel: instrucțiunile generale",
        ...spec.guidance.map((g) => `• ${quote(g)}`),
      ],
    };
    add(cmd("🔀", [["on", "INPUT"]], undefined, [...branches, fallback]), [
      "Ce face când îi scrii",
    ]);
  }

  const tail: string[] = [
    spec.voice.length
      ? "Vocea: replicile citate în fișă, de pus ca 📂 într-un 💬 (sunt exemple de stil):"
      : "Vocea: fișa n-are replici. Scrie 3–5, ca 📂 într-un 💬: sunt exemple de stil.",
    ...spec.voice.map((v) => `  „${oneLine(v.line)}” ← ${quote(v)}`),
    ...(spec.dropped.length
      ? [
          "",
          "Lăsate deoparte:",
          ...spec.dropped.map(
            (d) => `  ${quote(d)}${d.why ? ` — ${oneLine(d.why)}` : ""}`,
          ),
        ]
      : []),
  ];

  const agent = cmd(
    "👤",
    [
      ["agent", spec.name],
      ["id", ref(id)],
    ],
    spec.aliases.length ? spec.aliases.map((a) => a.value) : undefined,
    body,
    true,
  );
  const aliasNotes = spec.aliases.map((a) => `„${a.value}” ← ${quote(a)}`);
  if (aliasNotes.length)
    agent.comments = { before: ["Alias-uri:", ...aliasNotes] };

  return {
    file: "",
    header: [
      `${spec.name} — ciornă de agent, din ${from}`,
      "",
      "Scrisă de /card: LLM-ul a sortat propozițiile fișei, codul a scris KN-ul. Deasupra",
      "fiecărui rând KN e rândul din fișă din care vine; ⚠ = LLM-ul n-a spus de unde vine.",
      "Verific-o cu /dry după ce o muți în agents/; ciorna din drafts/ nu se încarcă.",
    ],
    body: [agent],
    footer: tail,
  };
}

/** Scrie ciorna în `drafts/<nume>.kn` (fără să suprascrie) și întoarce calea și id-ul. */
export async function writeCard(
  ws: Workspace,
  spec: CardSpec,
  from: string,
): Promise<{ file: string; id: string; existing?: string }> {
  const dir = join(ws.root, DRAFTS_DIR);
  await mkdir(dir, { recursive: true });
  const slug = identifier(spec.name).toLowerCase() || "agent";
  let file = join(dir, `${slug}.kn`);
  for (let i = 2; existsSync(file); i++) file = join(dir, `${slug}-${i}.kn`);
  const existing = ws.findAgent(spec.name);
  const id = existing?.key ?? agentId(spec.name);
  await writeFile(file, print(cardProgram(ws, spec, from, id)));
  return { file, id, ...(existing && { existing: existing.name }) };
}

// ── Ajutoare ─────────────────────────────────────────────────────────────

/** `@INPUT ~ "amân|mâine"`: un cuvânt din listă, oriunde în mesaj. */
function matches(words: string[]): Expr {
  return {
    op: "~",
    left: { ref: ["INPUT"] },
    right: words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
  };
}

function reply(instructions: string[]): Command {
  return cmd(
    "💬",
    [
      ["type", "Reply"],
      ["to", { ref: ["USER"] }],
    ],
    undefined,
    instructions.length ? [cmd("📝", [], instructions)] : [],
    true,
  );
}

function cmd(
  emoji: string,
  attrs: [string, Expr][],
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

function agentId(name: string): string {
  return `GEN_AGT_${identifier(name)}`;
}

/** „Language Mastery” → LanguageMastery (o referință `@…` dintr-un cuvânt-cheie). */
function keyName(text: string): string {
  return text
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join("");
}

function identifier(text: string): string {
  return normalize(text).toUpperCase().replace(/\s+/g, "_").slice(0, 40);
}

function stateKey(text: string): string {
  return identifier(text.replace(/[^\p{L}\p{N}]+/gu, " ").trim());
}

function oneLine(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 140 ? `${t.slice(0, 140)}…` : t;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

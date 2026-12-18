// O fișă de personaj în proză (markdown) → ciornă de agent KN. LLM-ul doar sortează
// propozițiile fișei pe categorii (CARD_FORMAT, JSON). Codul numerotează rândurile fișei,
// iar LLM-ul spune doar numerele din care vine fiecare element: textul exact îl pune codul
// (un model mic nu copiază fidel). Codul validează și scrie KN-ul (AST + printer), cu
// rândul din fișă ca comentariu deasupra fiecărui rând KN. Ciorna ajunge în drafts/.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  canonicalKey,
  getAttr,
  normalizeEmoji,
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
import { keysOf, normalize, titleOf, type Workspace } from "./workspace.ts";

/** Ce cere LLM-ului: marcajul după care îl recunoaște și mock-ul. */
export const CARD_FORMAT = "Format: răspunde doar cu JSON, o fișă:";

/** Dosarul ciornelor (nu se încarcă; `/index` nu le propune). */
export const DRAFTS_DIR = "drafts";

/**
 * Ce fel de ciornă: un agent (vorbește), un concept (cunoaștere) sau un protocol
 * (un concept cu reguli declanșate de ce scrie utilizatorul, chemat de un agent).
 */
export type CardKind = "agent" | "concept" | "protocol";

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
  /** Sinteza Cerebro (🧬 CARVE): biletul fiecărei lentile despre fragment. */
  lenses?: { lens: string; text: string }[];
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
export function cardRequest(card: string, kind: CardKind = "agent") {
  const { text } = cardLines(card);
  const agent = kind === "agent";
  return [
    {
      role: "system" as const,
      content: [
        agent
          ? "Transformi o fișă de personaj, scrisă în proză, în date pentru o fișă de agent."
          : kind === "protocol"
            ? "Transformi notițe despre un protocol (reguli de comportament declanșate de ce scrie utilizatorul) în date pentru o intrare de cunoaștere."
            : "Transformi notițe despre un concept (o idee, un loc, un grup, o persoană care nu vorbește) în date pentru o intrare de cunoaștere.",
        "Rândurile fișei sunt numerotate ([3] …); titlurile (###) n-au număr, sunt doar context.",
        'Fiecare element are "from": numerele rândurilor din care vine, de exemplu [3] sau [3, 4].',
        "Nu inventa nimic ce nu e în fișă; ce nu se potrivește nicăieri lași deoparte. Categoriile:",
        ...(agent
          ? [
              "- name: numele scurt sub care e cunoscut în povești (de exemplu „Anran”, nu",
              "  „Anran Ye”; „Cypher”, nu „Douglas Ramsey”). Celelalte nume merg la aliases.",
              "- aliases: alte nume (nume civil, porecle, alias operativ).",
              "- stance: un cuvânt pentru atitudine și 2–4 trăsături scurte (din profilul psihologic).",
            ]
          : [
              "- name: numele conceptului, scurt.",
              "- aliases: alte nume sub care apare în text (după ele îl recunoaște glosarul).",
            ]),
        "- keys: 3–6 domenii, câte un cuvânt.",
        agent
          ? "- facts: propoziții scurte, la persoana a treia, cu fapte despre cine e (rol, origine,\n  familie). Fără superlative și fără metafore de sistem."
          : "- facts: propoziții scurte cu ce este și ce face. Fără superlative și fără metafore de sistem.",
        "- state: fapte cu o valoare precisă (un număr de subiect, cine deține ce); key în",
        '  MAJUSCULE_CU_UNDERSCORE; numerele ca numere (8, nu "08").',
        "- links: legături cu alte personaje numite în fișă: type (Sibling, Mentor, Ally,",
        "  Rival…), to = numele celuilalt. Dacă fișa nu-l numește („sora mai mare”), pune",
        "  faptul la facts, nu la links.",
        "- rules: doar comportament declanșat de ce scrie utilizatorul: when = 2–5 cuvinte",
        "  sau rădăcini pe care le-ar scrie el (cu litere mici), do = o instrucțiune completă,",
        `  la imperativ, pentru ${agent ? "personaj" : "agentul care aplică protocolul"}. Declanșatorii care nu sunt în mesajul utilizatorului`,
        "  (evenimente ale sistemului, „mereu activ”) merg la dropped.",
        `- guidance: cum să ${agent ? "gândească sau să răspundă" : "răspundă agentul care îl folosește"} în general; o instrucțiune completă,`,
        "  la imperativ, pe element.",
        ...(agent
          ? [
              "- voice: replici citate exact în fișă (dacă nu sunt, listă goală).",
            ]
          : []),
        `- dropped: ce nu e despre ${agent ? "personaj" : "subiect"} (statusuri, coduri, metadate de sistem) sau nu se`,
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
  kind: CardKind = "agent",
): Promise<CardSpec> {
  const text = await llm.complete({
    model,
    temperature: 0.2,
    messages: cardRequest(card, kind),
    purpose: "/card",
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

// rândul exact din fișă; fără el, LLM-ul n-a spus de unde vine elementul
const quote = (s: Sourced) =>
  s.source ? `„${oneLine(s.source)}”` : "⚠ LLM-ul n-a spus din ce rând vine";
const ref = (key: string): Value => ({ ref: [key] });

/** Ciorna ca program KN: agentul (sau conceptul), cu rândul din fișă deasupra fiecărui rând KN. */
export function cardProgram(
  ws: Workspace,
  spec: CardSpec,
  from: string,
  id?: string,
  kind: CardKind = "agent",
  /** Fișierul subiectului existent: ciorna e o completare (doar ce lipsește). */
  complementOf?: string,
): Program {
  if (kind !== "agent")
    return conceptProgram(
      ws,
      spec,
      from,
      id ?? conceptId(spec.name),
      kind,
      complementOf,
    );
  id ??= agentId(spec.name);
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
  knowledge(ws, spec, add, body);

  // comportamentul: reguli pe ce scrie utilizatorul (un tabel de tactici), apoi
  // instrucțiunile generale
  const tactics = tacticsFor(ws, spec, id);
  if (spec.rules.length || spec.guidance.length)
    add(cmd("🔀", [["on", "INPUT"]], undefined, branches(spec, tactics)), [
      "Ce face când îi scrii",
    ]);

  const tail: string[] = [
    spec.voice.length
      ? "Vocea: replicile citate în fișă, de pus ca 📂 într-un 💬 (sunt exemple de stil):"
      : "Vocea: fișa n-are replici. Scrie 3–5, ca 📂 într-un 💬: sunt exemple de stil.",
    ...spec.voice.map((v) => `  „${oneLine(v.line)}” ← ${quote(v)}`),
    ...dropped(spec),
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
    header: complementOf
      ? complementHeader(spec.name, from, id, complementOf)
      : [
          `${spec.name} — ciornă de agent, din ${from}`,
          "",
          "Scrisă de /card: LLM-ul a sortat propozițiile fișei, codul a scris KN-ul. Deasupra",
          "fiecărui rând KN e rândul din fișă din care vine; ⚠ = LLM-ul n-a spus de unde vine.",
          "Verific-o cu /dry după ce o muți în agents/; ciorna din drafts/ nu se încarcă.",
        ],
    body: [agent, ...tactics.nodes],
    footer: tail,
  };
}

/**
 * Un concept (sau protocol) ca program KN: 🧠 cu chei, fapte, stare și legături; un
 * protocol are și un arbore `➡️ 🔀`, care rulează cu vocea agentului care îl cheamă.
 */
function conceptProgram(
  ws: Workspace,
  spec: CardSpec,
  from: string,
  id: string,
  kind: CardKind,
  complementOf?: string,
): Program {
  const body: Node[] = [];
  const add = (node: Command, comments: string[]) => {
    if (comments.length) node.comments = { before: comments };
    body.push(node);
  };
  // alias-urile intră în glosar ca chei-text: după ele e recunoscut conceptul
  const keys: Value[] = [
    ...spec.keys.map((k) => ref(keyName(k.value))),
    ...spec.aliases.map((a) => a.value),
  ];
  if (keys.length)
    add(cmd("🔑", [], keys), [
      ...spec.keys.map((k) => `@${keyName(k.value)} ← ${quote(k)}`),
      ...spec.aliases.map((a) => `„${a.value}” ← ${quote(a)}`),
    ]);
  knowledge(ws, spec, add, body);
  const protocol = kind === "protocol" && spec.rules.length > 0;
  const tactics = tacticsFor(ws, protocol ? spec : { ...spec, rules: [] }, id);
  if (protocol) {
    add(
      cmd(
        "🧬",
        [
          ["op", "RECALL"],
          ["target", ref(id)],
        ],
        undefined,
        undefined,
        true,
      ),
      ["Cine îl cheamă primește și textul protocolului"],
    );
    add(cmd("🔀", [], undefined, branches(spec, tactics), true), [
      "Rulează cu vocea agentului care îl cheamă",
    ]);
  }
  const tail: string[] = [
    ...(protocol
      ? [
          'Un protocol rulează doar dacă un agent îl cheamă, din 🔀(on: "INPUT") al lui:',
          `  ⚓️(condition: @INPUT has @${id}) { ➡️ @${id} }`,
        ]
      : []),
    ...(!protocol && (spec.rules.length || spec.guidance.length)
      ? [
          "Instrucțiuni găsite (un concept nu rulează: pune-le la agentul care îl folosește):",
          ...spec.rules.map(
            (r) =>
              `  dacă „${r.when.join("|")}”: ${oneLine(r.do)} ← ${quote(r)}`,
          ),
          ...spec.guidance.map((g) => `  ${oneLine(g.text)} ← ${quote(g)}`),
        ]
      : []),
    ...dropped(spec),
  ];
  return {
    file: "",
    header: complementOf
      ? complementHeader(spec.name, from, id, complementOf)
      : [
          `${spec.name} — ciornă de ${kind === "protocol" ? "protocol" : "concept"}, din ${from}`,
          "",
          "Scrisă de /card: LLM-ul a sortat propozițiile, codul a scris KN-ul. Deasupra",
          "fiecărui rând KN e rândul din care vine; ⚠ = LLM-ul n-a spus de unde vine.",
          "Mut-o într-un habitat, leag-o cu /index add, apoi verific-o cu /dry.",
        ],
    body: [
      cmd(
        "🧠",
        [
          ["concept", spec.name],
          ["id", ref(id)],
        ],
        undefined,
        body,
      ),
      ...tactics.nodes,
    ],
    footer: tail,
  };
}

/** Fapte, stare și legături: la fel pentru agent și concept. */
function knowledge(
  ws: Workspace,
  spec: CardSpec,
  add: (node: Command, comments: string[]) => void,
  body: Node[],
): void {
  if (spec.facts.length)
    add(
      cmd(
        "📝",
        [],
        spec.facts.map((f) => f.text),
      ),
      spec.facts.map((f) => `• ${quote(f)}`),
    );
  // Sinteza Cerebro: textul biletelor, scris de cod (LLM-ul nu scrie KN)
  for (const l of spec.lenses ?? [])
    add(
      cmd(
        "📝",
        [["type", `Cerebro · ${l.lens}`]],
        [l.text.replace(/\s+/g, " ").trim()],
      ),
      [`Sinteza Cerebro: biletul lui ${l.lens}`],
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
}

/** Ramurile: apelul tacticilor (un rând de tabel pe regulă), apoi „altfel”. */
function branches(spec: CardSpec, tactics: Tactics): Node[] {
  const rules: Node[] = tactics.call ? [tactics.call] : [];
  // o ramură „altfel” mereu: fără ea, un mesaj nepotrivit rămâne fără răspuns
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
  return [...rules, fallback];
}

function dropped(spec: CardSpec): string[] {
  return spec.dropped.length
    ? [
        "",
        "Lăsate deoparte:",
        ...spec.dropped.map(
          (d) => `  ${quote(d)}${d.why ? ` — ${oneLine(d.why)}` : ""}`,
        ),
      ]
    : [];
}

/**
 * Scrie ciorna în `drafts/[dosar/]<nume>.kn` (fără să suprascrie) și întoarce calea și
 * id-ul. Dacă subiectul există deja, ciorna e o completare: are doar ce lipsește din
 * fișa existentă; dacă nu lipsește nimic, nu se scrie nicio ciornă (`file` lipsește).
 */
export async function writeCard(
  ws: Workspace,
  spec: CardSpec,
  from: string,
  kind: CardKind = "agent",
  subdir = "",
  /** Înainte de scriere, doar dacă ciorna chiar se scrie (de exemplu, biletele Cerebro). */
  enrich?: (spec: CardSpec) => Promise<void>,
): Promise<{ file?: string; id: string; existing?: string }> {
  const agent = kind === "agent" ? ws.findAgent(spec.name) : undefined;
  const entity =
    kind === "agent"
      ? agent && ws.entities.get(agent.key)
      : ws.findEntity(spec.name);
  const id =
    agent?.key ??
    entity?.id ??
    (kind === "agent" ? agentId(spec.name) : conceptId(spec.name));
  const existing = agent?.name ?? (entity && titleOf(entity.cmd));
  if (entity) {
    spec = newOnly(
      ws,
      spec,
      entity.cmd,
      agent ? [agent.name, ...agent.aliases] : [],
    );
    if (isEmptySpec(spec)) return { id, existing: existing! };
  }
  if (enrich) await enrich(spec);
  const dir = join(ws.root, DRAFTS_DIR, subdir);
  await mkdir(dir, { recursive: true });
  const slug = identifier(spec.name).toLowerCase() || kind;
  let file = join(dir, `${slug}.kn`);
  for (let i = 2; existsSync(file); i++) file = join(dir, `${slug}-${i}.kn`);
  await writeFile(
    file,
    print(cardProgram(ws, spec, from, id, kind, entity && ws.rel(entity.file))),
  );
  return { file, id, ...(existing && { existing }) };
}

function complementHeader(
  name: string,
  from: string,
  id: string,
  file: string,
): string[] {
  return [
    `${name} — completare pentru @${id} (${file}), din ${from}`,
    "",
    "Doar ce lipsește din fișa existentă. Deasupra fiecărui rând KN e rândul din care",
    "vine; ⚠ = LLM-ul n-a spus de unde vine. Șterge ce nu vrei, apoi:",
    "  /card merge <această ciornă>   → intră în fișa existentă, marcat „+ /card”.",
  ];
}

/**
 * Doar ce nu e deja în fișa existentă: alias-uri, chei, fapte, stări, legături, reguli și
 * instrucțiuni noi. Un text e „deja acolo” dacă apare (fără diacritice și semne) într-un
 * text al fișei sau fișa îl conține; 🧩 rămâne doar dacă fișa n-are atitudine.
 */
export function newOnly(
  ws: Workspace,
  spec: CardSpec,
  existing: Command,
  names: string[] = [],
): CardSpec {
  const texts = new Set<string>();
  const states = new Set<string>();
  const links = new Set<string>();
  /** Textele din condiții: declanșatorii regulilor existente. */
  const conditions: string[] = [];
  let stance = false;
  const visit = (cmd: Command) => {
    for (const v of cmd.data ?? []) {
      if (typeof v === "string") texts.add(normalize(v));
      else if (typeof v === "object") links.add(v.ref.join("::"));
    }
    for (const a of cmd.attrs ?? [])
      leaves(a.value, (t) => {
        texts.add(normalize(t));
        // declanșatorii: condițiile ramurilor și semnalele din tabelele de tactici
        if (["condition", "semnal"].includes(canonicalKey(a.key)))
          conditions.push(normalize(t));
      });
    const emoji = normalizeEmoji(cmd.emoji);
    if (emoji === "🧩") stance = true;
    if (emoji === "📌") {
      const key = getAttr(cmd, "set");
      if (typeof key === "string") states.add(key.toUpperCase());
    }
    for (const n of ws.children(cmd)) {
      if (n.kind === "command") visit(n);
      // @GEN_FRG_TACTICA(fiecare: @TAB): tacticile din tabel sunt deja ale fișei
      const each =
        n.kind === "call" &&
        n.args?.find((a) => canonicalKey(a.key) === "each")?.value;
      const table =
        each && typeof each === "object" && "ref" in each
          ? ws.entities.get(each.ref.at(-1)!)
          : undefined;
      if (table) visit(table.cmd);
    }
  };
  visit(existing);
  for (const n of names) texts.add(normalize(n));
  const keys = new Set(keysOf(existing).map(normalize));
  const known = (text: string) => {
    const t = normalize(text);
    if (!t) return true;
    if (texts.has(t)) return true;
    // un text lung inclus în altul (sau invers) e același lucru, spus altfel
    return (
      t.length >= 20 &&
      [...texts].some((x) => x.length >= 20 && (x.includes(t) || t.includes(x)))
    );
  };
  const linked = (to: string) => {
    const agent = ws.findAgent(to);
    return !!agent && links.has(agent.key);
  };
  return {
    ...spec,
    aliases: spec.aliases.filter((a) => !known(a.value)),
    ...(stance ? { stance: undefined } : {}),
    keys: spec.keys.filter(
      (k) =>
        !keys.has(normalize(k.value)) && !keys.has(normalize(keyName(k.value))),
    ),
    facts: spec.facts.filter((f) => !known(f.text)),
    state: spec.state.filter((s) => !states.has(s.key)),
    links: spec.links.filter((l) => !linked(l.to)),
    // o regulă e deja acolo dacă instrucțiunea e acolo sau toți declanșatorii ei sunt
    rules: spec.rules.filter(
      (r) =>
        !known(r.do) &&
        !r.when.every((w) => conditions.some((c) => c.includes(normalize(w)))),
    ),
    guidance: spec.guidance.filter((g) => !known(g.text)),
    voice: spec.voice.filter((v) => !known(v.line)),
  };
}

/** Ciorna n-are nimic de adăugat (ce e lăsat deoparte nu contează). */
export function isEmptySpec(spec: CardSpec): boolean {
  return (
    !spec.aliases.length &&
    !spec.stance &&
    !spec.keys.length &&
    !spec.facts.length &&
    !spec.state.length &&
    !spec.links.length &&
    !spec.rules.length &&
    !spec.guidance.length &&
    !spec.voice.length
  );
}

/** Textele dintr-o expresie (`@INPUT ~ "a|b"` → „a|b”). */
function leaves(e: Expr, add: (text: string) => void): void {
  if (typeof e === "string") add(e);
  else if (typeof e !== "object" || "ref" in e) return;
  else if ("args" in e) e.args.forEach((a) => leaves(a, add));
  else if ("arg" in e) leaves(e.arg, add);
  else {
    leaves(e.left, add);
    leaves(e.right, add);
  }
}

// ── Tacticile: un tabel și un apel, nu o ramură pe regulă ────────────────

/** Funcția de tactici: un 📑 cu parametrii `semnal` și `replica`. */
export const TACTIC_FUNCTION = "GEN_FRG_TACTICA";

interface Tactics {
  /** `@FUNCȚIE(fiecare: @TABEL)`, în 🔀; lipsește dacă nu sunt reguli. */
  call?: Node;
  /** Tabelul (și funcția, dacă workspace-ul n-o are), după subiect. */
  nodes: Command[];
}

/** Id-ul funcției de tactici din workspace: un 📑 cu parametrii `semnal` și `replica`. */
export function tacticFunction(ws: Workspace): string | undefined {
  for (const [id, entity] of ws.entities) {
    if (normalizeEmoji(entity.cmd.emoji) !== "📑") continue;
    const params = (entity.cmd.body ?? [])
      .filter(
        (n): n is Command =>
          n.kind === "command" && normalizeEmoji(n.emoji) === "📥",
      )
      .map((p) => String(p.attrs?.[0]?.value ?? ""));
    if (params.includes("semnal") && params.includes("replica")) return id;
  }
  return undefined;
}

/** Tabelul de tactici al unui subiect: `GEN_AGT_X` → `GEN_TAB_X_TACTICI`. */
export function tacticTableId(id: string): string {
  return `${id.replace(/^GEN_(AGT|CON)_/, "GEN_TAB_")}_TACTICI`;
}

function tacticsFor(ws: Workspace, spec: CardSpec, id: string): Tactics {
  if (!spec.rules.length) return { nodes: [] };
  const existing = tacticFunction(ws);
  const fn = existing ?? TACTIC_FUNCTION;
  const table = tacticTableId(id);
  const used = new Set<string>();
  const rows = spec.rules.map((r) => {
    const right = matches(r.when) as { right: string };
    // cheia: eticheta din instrucțiune („Cleanse: …”) sau primul cuvânt-semnal
    const head = /^([^:]{2,30}):/.exec(r.do)?.[1] ?? r.when[0] ?? "";
    const base =
      identifier(head).split("_").filter(Boolean).slice(0, 3).join("_") ||
      "TACTICA";
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}_${n}`;
    used.add(key);
    const row = cmd("🔹", [
      ["cheie", ref(key)],
      ["semnal", right.right],
      ["replica", r.do],
    ]);
    row.comments = { before: [quote(r)] };
    return row;
  });
  const tab = cmd(
    "🗂️",
    [
      ["tabel", `Tactici ${spec.name}`],
      ["id", ref(table)],
    ],
    undefined,
    rows,
  );
  tab.comments = {
    before: [
      `Tacticile: semnalul (regex pe mesaj) și ce face; le rulează @${fn}. Una nouă = un rând.`,
    ],
  };
  const nodes = [tab];
  if (!existing) {
    const def = tacticDefinition(fn);
    def.comments = {
      before: [
        `Funcția de tactici nu e încă în workspace: mut-o o singură dată într-un fișier comun`,
        "(de exemplu habitats/protocols/common.kn) și șterge-o din celelalte ciorne.",
      ],
    };
    nodes.push(def);
  }
  return {
    call: {
      kind: "call",
      step: false,
      target: { ref: [fn] },
      args: [{ key: "fiecare", value: ref(table) }],
    },
    nodes,
  };
}

/** Funcția de tactici: dacă mesajul se potrivește cu semnalul, răspunde după replică. */
function tacticDefinition(id: string): Command {
  return cmd(
    "📑",
    [
      ["fragment", "Tactică"],
      ["id", ref(id)],
    ],
    undefined,
    [
      cmd("📥", [["parametru", "semnal"]]),
      cmd("📥", [["parametru", "replica"]]),
      cmd(
        "⚓️",
        [
          [
            "condition",
            {
              op: "~",
              left: { ref: ["INPUT"] },
              right: { ref: ["ARGS", "SEMNAL"] },
            },
          ],
        ],
        undefined,
        [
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
          reply([{ ref: ["ARGS", "REPLICA"] }]),
        ],
      ),
    ],
  );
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

function reply(instructions: Value[]): Command {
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

function conceptId(name: string): string {
  return `GEN_CON_${identifier(name)}`;
}

/** „Language Mastery” → LanguageMastery (o referință `@…` dintr-un cuvânt-cheie). */
function keyName(text: string): string {
  return text
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join("");
}

export function identifier(text: string): string {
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

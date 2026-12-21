// O fișă „Subject Report” (markdown cu secțiuni fixe: metadate, funcție, lore, motor, profil
// psihologic, rol, constrângeri) → fișă de agent KN, fără LLM. Fiecare secțiune are un loc
// fix în agent, ca la o fișă scrisă de mână. Ce nu are loc (coduri, moduri de execuție)
// apare la final, ca un comentariu: nimic din fișă nu se pierde fără să știi.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  getAttr,
  isRef,
  print,
  type Attribute,
  type Command,
  type Expr,
  type Node,
  type Program,
  type Value,
} from "@genesis/kn-dsl";
import { isRule } from "./agent.ts";
import { parseFrontmatter } from "./frontmatter.ts";
import {
  attrText,
  commandsOf,
  normalize,
  type Workspace,
} from "./workspace.ts";

/** Un rând `**Nume**: descriere` dintr-o listă (motor, profil). */
export interface Trait {
  name: string;
  text: string;
}

export interface SubjectReport {
  /** Numele scurt din „FUNCȚIE ÎN SISTEM: SUBIECTUL 11 (XAVIER)”. */
  short: string;
  /** Câmpurile `- **Cheie**: valoare` (metadate, funcție, constrângeri), în ordine. */
  fields: { section: string; key: string; value: string }[];
  status?: string;
  tags: string[];
  lore: string[];
  engine: Trait[];
  profile: Trait[];
  /** „ROLUL ÎN CONSILIU (MASA DE IARNĂ)” și propoziția de sub el. */
  role?: { where: string; text: string };
  /** Rândurile pe care fișa le are, dar agentul nu le folosește. */
  unused: string[];
}

const SECTION = {
  metadata: /DATE DE IDENTIFICARE/i,
  function: /FUNCȚIE ÎN SISTEM/i,
  lore: /ARHIVĂ NARATIV|ARHIVĂ NARRATIV|LORE CORE/i,
  engine: /SPECIFICAȚII TEHNICE|THE ENGINE/i,
  profile: /PROFIL PSIHOLOGIC/i,
  role: /^ROLUL ÎN/i,
  constraints: /EXECUTION CONSTRAINTS/i,
};

/** Fără markdown: `**`, `` ` ``, spații multiple. */
function clean(text: string): string {
  return text
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Propozițiile unui paragraf (punct, semn de exclamare sau întrebare urmat de spațiu). */
function sentences(text: string): string[] {
  return clean(text)
    .split(/(?<=[.!?”"])\s+(?=[A-ZĂÂÎȘȚ„"])/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Fișa ca structură, sau `null` dacă nu e o fișă „Subject Report” (îi lipsesc metadatele,
 * profilul sau lore-ul). Recunoașterea e după titlurile secțiunilor, nu după fișier.
 */
export function parseSubjectReport(md: string): SubjectReport | null {
  const { data, body } = parseFrontmatter(md);
  const report: SubjectReport = {
    short: "",
    fields: [],
    tags: Array.isArray(data.tags) ? data.tags : [],
    lore: [],
    engine: [],
    profile: [],
    unused: [],
  };
  const seen = new Set<keyof typeof SECTION>();
  let section: keyof typeof SECTION | "head" = "head";
  let roleWhere = "";
  const paragraph: string[] = [];
  const flush = () => {
    const text = paragraph.splice(0).join(" ");
    if (!text) return;
    if (section === "lore") report.lore.push(...sentences(text));
    else if (section === "role")
      report.role = { where: roleWhere, text: clean(text) };
    else report.unused.push(clean(text));
  };
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^-{3,}$/.test(line)) {
      flush();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const title = clean(heading[1]!)
        .replace(/^[^\p{L}]+/u, "")
        .trim();
      const found = (Object.keys(SECTION) as (keyof typeof SECTION)[]).find(
        (k) => SECTION[k].test(title),
      );
      if (found) {
        section = found;
        seen.add(found);
        if (found === "function") {
          const short = /\(([^)]+)\)\s*$/.exec(title);
          if (short) report.short = short[1]!.trim();
        }
        if (found === "role") roleWhere = title.replace(/^ROLUL ÎN\s*/i, "");
      } else section = "head";
      continue;
    }
    const bullet = /^[•*-]\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      const item = clean(bullet[1]!);
      const kv = /^([^:]{1,60}?):\s*(.+)$/.exec(item);
      if ((section === "engine" || section === "profile") && kv) {
        report[section].push({ name: kv[1]!.trim(), text: kv[2]!.trim() });
        continue;
      }
      if (kv && section !== "lore") {
        report.fields.push({
          section,
          key: kv[1]!.trim(),
          value: kv[2]!.trim(),
        });
        continue;
      }
      if (section === "lore") report.lore.push(item);
      else report.unused.push(item);
      continue;
    }
    const status = /^STATUT:\s*(.+)$/i.exec(clean(line));
    if (status) {
      report.status = status[1]!.trim();
      continue;
    }
    if (section === "lore" || section === "role") paragraph.push(line);
    else report.unused.push(clean(line));
  }
  flush();
  const ok = seen.has("metadata") && seen.has("profile") && seen.has("lore");
  return ok ? report : null;
}

/** Valoarea unui câmp, după cheie (fără diacritice și majuscule). */
function field(report: SubjectReport, key: string): string | undefined {
  const k = normalize(key);
  return report.fields.find((f) => normalize(f.key) === k)?.value;
}

/** Ce au în comun agenții existenți: template-urile moștenite și ce aduc la INPUT. */
interface House {
  prefix: string;
  templates: string[];
  recalls: string[];
}

/**
 * „Casa” agenților deja scriși: prefixul id-urilor (KRK_AGT_), template-urile moștenite de
 * toți și ce aduc toți în context la un mesaj (fără jurnal și fără conceptele lor proprii).
 * Fișele noi arată ca ele.
 */
export function houseOf(ws: Workspace): House {
  const agents = [...ws.agents.values()];
  const prefixes = new Map<string, number>();
  for (const a of agents) {
    const m = /^(.*_AGT_)/.exec(a.key);
    if (m) prefixes.set(m[1]!, (prefixes.get(m[1]!) ?? 0) + 1);
  }
  const prefix =
    [...prefixes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "GEN_AGT_";
  const common = (lists: string[][]) =>
    lists.length
      ? lists[0]!.filter((x) => lists.every((l) => l.includes(x)))
      : [];
  const templates = common(
    agents.map((a) =>
      a
        .sources(ws)
        .slice(1)
        .map((c) => attrId(c))
        .filter((id): id is string => !!id),
    ),
  );
  const recalls = common(
    agents.map((a) => {
      const own = new Set(
        commandsOf(ws.children(a.cmd))
          .map((c) => attrId(c))
          .filter(Boolean),
      );
      const out: string[] = [];
      const visit = (nodes: readonly Node[]) => {
        for (const c of commandsOf(nodes)) {
          if (
            c.emoji === "🧬" &&
            attrText(c, "op")?.toUpperCase() === "RECALL"
          ) {
            const t = getAttr(c, "target");
            const id = isRef(t) && t.ref.length === 1 ? t.ref[0]! : undefined;
            if (id && id !== "JOURNAL" && !own.has(id) && ws.entities.has(id))
              out.push(id);
          }
          visit(ws.children(c));
        }
      };
      visit(
        a.rules(ws).filter((r) => isRule(r) && attrText(r, "on") === "INPUT"),
      );
      return out;
    }),
  );
  return {
    prefix,
    templates: [...new Set(templates)],
    recalls: [...new Set(recalls)],
  };
}

function attrId(cmd: Command): string | undefined {
  const id = getAttr(cmd, "id");
  return isRef(id) ? id.ref.at(-1) : undefined;
}

/** „Professor X” → PROFESSOR_X (pentru id-uri). */
function idPart(text: string): string {
  return normalize(text)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

/** „Social Engineering” → SocialEngineering (o cheie `@…`). */
function keyName(text: string): string {
  return text
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join("");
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

const ref = (id: string): Value => ({ ref: [id] });

/** „MEMBRU FONDATOR (CTO) / X-FORCE” → „Membru fondator (CTO) / X-Force”: acronimele rămân. */
function sentenceCase(text: string): string {
  if (text !== text.toUpperCase()) return text;
  const words = text.split(/(\s+)/).map((w) => {
    // (CTO) rămâne; X-FORCE → X-Force; restul cu litere mici
    if (/^\([A-Z]{2,5}\)[.,;:]?$/.test(w)) return w;
    if (/^\p{L}-\p{L}+$/u.test(w))
      return w[0] + "-" + w[2] + w.slice(3).toLowerCase();
    return w.toLowerCase();
  });
  return words.join("").replace(/^\p{L}/u, (c) => c.toUpperCase());
}
const sentence = (s: string) =>
  /[.!?…”"]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`;

export interface SubjectAgent {
  id: string;
  name: string;
  program: Program;
}

/**
 * Fișa ca agent KN. Numele e aliasul operativ (Professor X), cu numele civil și numele
 * scurt ca alias-uri; id-ul: prefixul agenților existenți + numele scurt (KRK_AGT_XAVIER).
 */
export function subjectAgent(
  ws: Workspace,
  report: SubjectReport,
  from: string,
  house: House = houseOf(ws),
  /** Etichetele comune tuturor fișelor din dosar (quiet-council): nu spun nimic despre una. */
  commonTags: readonly string[] = [],
): SubjectAgent {
  const civil = field(report, "Nume Civil") ?? "";
  const alias = (field(report, "Alias Operativ") ?? "")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  const name = alias[0] || civil || report.short || "Subiect";
  const short = report.short || alias[0] || civil;
  const id = `${house.prefix}${idPart(short)}`;
  const aliases = [
    ...alias.slice(1),
    civil,
    short && short.toLowerCase() !== name.toLowerCase()
      ? short[0] +
        short
          .slice(1)
          .toLowerCase()
          .replace(/(\s\w)/g, (m) => m.toUpperCase())
      : "",
    // prenumele, dacă e un nume (nu „En” din „En Sabah Nur”)
    civil.split(/\s+/).length > 1 && civil.split(/\s+/)[0]!.length > 2
      ? civil.split(/\s+/)[0]!
      : "",
  ].filter(
    (a, i, all) =>
      a &&
      normalize(a) !== normalize(name) &&
      all.findIndex((b) => normalize(b) === normalize(a)) === i,
  );

  const body: Node[] = [];
  const add = (node: Command, comment?: string) => {
    if (comment) node.comments = { before: [comment] };
    body.push(node);
  };
  for (const t of house.templates)
    add(
      cmd("🔗", [["type", "Inheritance"]], [ref(t)]),
      "Ca ceilalți agenți: aceleași legi",
    );

  // cheile: etichetele fișei (fără cele comune tuturor fișelor din dosar) și clasificarea rolului
  const roleClass = (field(report, "Clasificare Rol") ?? "")
    .split("/")
    .map((s) => s.replace(/\(.*?\)/g, "").trim())
    .filter(Boolean);
  const keys = [
    ...report.tags.filter((t) => !commonTags.includes(t)),
    ...roleClass,
  ]
    .map(keyName)
    .filter((k, i, all) => k && all.indexOf(k) === i);
  if (keys.length)
    add(
      cmd("🔑", [], keys.map(ref)),
      "Etichetele fișei și clasificarea rolului",
    );

  const role = field(report, "Rol Tehnic");
  const duty = field(report, "Atribuție Vault");
  if (role)
    add(cmd("⚖️", [["intent", "Rol"]], [sentence(role)]), "Funcția în sistem");
  if (duty) add(cmd("⚖️", [["intent", "Atribuție"]], [sentence(duty)]));

  if (report.profile.length)
    add(
      cmd(
        "🧩",
        [["stance", report.profile[0]!.name]],
        // prima trăsătură e chiar atitudinea: fără numele ei încă o dată
        report.profile.map((t, i) =>
          i === 0 ? sentence(t.text) : `${t.name}: ${sentence(t.text)}`,
        ),
      ),
      "Profilul psihologic",
    );

  const origin = field(report, "Origine");
  const facts = [
    ...(report.status
      ? [`Statut: ${sentence(sentenceCase(report.status))}`]
      : []),
    ...(origin ? [`Origine: ${sentence(origin)}`] : []),
    ...report.lore,
  ];
  if (facts.length) add(cmd("📝", [], facts), "Arhiva narativă (lore)");
  // biblioteca agentului (alături de el, în programul lui): abilitățile și constrângerile
  const base = house.prefix.replace(/AGT_$/, "");
  const library: Command[] = [];
  if (report.engine.length) {
    const table = cmd(
      "🗂️",
      [
        ["table", "Abilități"],
        ["id", ref(`${base}TAB_${idPart(short)}_ABILITATI`)],
      ],
      undefined,
      report.engine.map((t) =>
        cmd("🔹", [
          ["key", { ref: [keyName(t.name)] }],
          ["value", sentence(t.text)],
        ]),
      ),
    );
    table.comments = { before: ["Specificațiile tehnice (motorul)"] };
    library.push(table);
  }
  const constraints = report.fields.filter((f) => f.section === "constraints");
  if (constraints.length) {
    const concept = cmd(
      "🧠",
      [
        ["concept", `${name}: Execution Constraints`],
        ["id", ref(`${base}CON_${idPart(short)}_EXECUTION`)],
      ],
      undefined,
      [
        cmd(
          "📝",
          [],
          constraints.map((c) => `${c.key}: ${sentence(c.value)}`),
        ),
      ],
    );
    concept.comments = {
      before: ["Când intră în joc (EXECUTION CONSTRAINTS)"],
    };
    library.push(concept);
  }

  const recalls: Node[] = [
    cmd("🧬", [
      ["op", "RECALL"],
      ["target", { ref: ["JOURNAL"] }],
      ["limit", 5],
    ]),
    ...house.recalls.map((r) =>
      cmd("🧬", [
        ["op", "RECALL"],
        ["target", { ref: [r] }],
      ]),
    ),
  ];
  const instructions = report.profile.map((t) => sentence(t.text));
  const reply = cmd(
    "💬",
    [
      ["type", "Reply"],
      ["to", { ref: ["USER"] }],
    ],
    undefined,
    instructions.length ? [cmd("📝", [], instructions)] : [],
  );
  add(
    cmd("🔀", [["on", "INPUT"]], undefined, [
      cmd("⚓️", [], undefined, [...recalls, reply]),
    ]),
    "Ce face când îi scrii",
  );

  const agent = cmd(
    "👤",
    [
      ["agent", name],
      ["id", ref(id)],
    ],
    aliases.length ? aliases : undefined,
    body,
    true,
  );

  // ce nu are loc în agent, ca să nu se piardă fără să știi
  const unusedFields = report.fields
    .filter(
      (f) =>
        f.section !== "constraints" &&
        ![
          "nume civil",
          "alias operativ",
          "origine",
          "clasificare rol",
          "rol tehnic",
          "atributie vault",
        ].includes(normalize(f.key)),
    )
    .map((f) => `${f.key}: ${f.value}`);
  // alți agenți pomeniți pe nume (sau alias) în lore și în constrângeri
  const said = ` ${normalize([...report.lore, ...constraints.map((c) => c.value)].join(" "))} `;
  const mentions = [...ws.agents.values()]
    .filter(
      (a) =>
        a.key !== id &&
        [a.name, ...a.aliases].some((n) =>
          said.includes(` ${normalize(n)} `.replace(/\s+/g, " ")),
        ),
    )
    .map((a) => `${a.name} (@${a.key})`);
  const footer = [
    ...(report.role
      ? [
          `Rolul în ${report.role.where}: „${report.role.text}”`,
          `  Într-un protocol: 👤(actor: @${id}, id: @…) { 📥(param: "reply") ➡️ 💬 … }, cu replica asta.`,
        ]
      : []),
    ...(mentions.length
      ? [
          `Fișa pomenește: ${[...new Set(mentions)].join(", ")}; o legătură 🔗(type: "…") [ @… ]?`,
        ]
      : []),
    ...(unusedFields.length || report.unused.length
      ? [
          "Din fișă, nefolosite:",
          ...[...unusedFields, ...report.unused].map((u) => `  ${u}`),
        ]
      : []),
  ];
  return {
    id,
    name,
    program: {
      file: "",
      header: [
        `${name} — programul agentului, din ${from}`,
        "",
        "Scris de /card fără LLM: fiecare secțiune a fișei are locul ei. Agentul (👤) e",
        "identitatea și regulile lui; restul programului e biblioteca lui, care intră în",
        "prompt cu el (cu semantic: true pe 📄, doar ce e despre mesaj). La final, ce n-a",
        "avut loc. Verifică-l cu /explică și /dry.",
      ],
      body: [
        cmd(
          "📄",
          [
            ["paper", name],
            ["id", ref(`${base}PAP_${idPart(short)}`)],
          ],
          undefined,
          [agent, ...library],
          true,
        ),
      ],
      footer,
    },
  };
}

/** Etichetele pe care le au toate fișele (cel puțin două): ale dosarului, nu ale uneia. */
export function commonTagsOf(reports: readonly SubjectReport[]): string[] {
  if (reports.length < 2) return [];
  return reports[0]!.tags.filter((t) =>
    reports.every((r) => r.tags.includes(t)),
  );
}

/**
 * Scrie agentul în `dir` (implicit drafts/), fără să suprascrie. Un agent care există deja
 * (același id) nu se scrie: `existing` spune unde e.
 */
export async function writeSubject(
  ws: Workspace,
  report: SubjectReport,
  from: string,
  dir: string,
  house?: House,
  commonTags?: readonly string[],
): Promise<{ file?: string; id: string; name: string; existing?: string }> {
  const agent = subjectAgent(ws, report, from, house, commonTags);
  const found = ws.entities.get(agent.id);
  if (found && ws.agents.has(agent.id))
    return { id: agent.id, name: agent.name, existing: ws.rel(found.file) };
  await mkdir(dir, { recursive: true });
  const slug = idPart(report.short || agent.name).toLowerCase() || "subiect";
  let file = join(dir, `${slug}.kn`);
  for (let i = 2; existsSync(file); i++) file = join(dir, `${slug}-${i}.kn`);
  await writeFile(file, print(agent.program));
  return { file, id: agent.id, name: agent.name };
}

// Trierea unui dosar de notițe vechi (/card <dosar>). Notițele au puțină informație
// utilă, împrăștiată prin mai multe fișiere, iar restul e balast. Două treceri:
//   1. triere: pentru fiecare fișier, LLM-ul spune ce subiecte are (agent, concept,
//      protocol) și ce rânduri contează pentru fiecare (doar numere; textul îl pune codul);
//   2. ciorne: rândurile despre același subiect, din toate fișierele, se strâng împreună
//      și devin o singură ciornă (draftCard), numai din ce s-a păstrat.
// La final, un raport (drafts/_triaj.md) spune ce a ieșit din fiecare fișier.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  cardLines,
  draftCard,
  DRAFTS_DIR,
  writeCard,
  type CardKind,
} from "./card.ts";
import type { LlmProvider } from "./llm.ts";
import { normalize, titleOf, type Workspace } from "./workspace.ts";

/** Marcajul cererii de triere (îl recunoaște și mock-ul). */
export const TRIAGE_FORMAT = "Format: răspunde doar cu JSON, o triere:";

/** Raportul trierii, în dosarul ciornelor. */
export const TRIAGE_REPORT = "_triaj.md";

const KINDS: readonly CardKind[] = ["agent", "concept", "protocol"];

/** Un subiect găsit într-un fișier: rândurile (textul exact) care îl privesc. */
export interface TriageItem {
  kind: CardKind;
  name: string;
  lines: string[];
}

export interface FileTriage {
  file: string;
  items: TriageItem[];
  /** Câte rânduri are fișierul și câte au rămas după triere. */
  total: number;
  kept: number;
  error?: string;
}

/** Un subiect strâns din toate fișierele. */
export interface Subject {
  kind: CardKind;
  name: string;
  /** Rândurile, grupate pe fișierul din care vin. */
  sources: { file: string; lines: string[] }[];
}

export interface DraftResult {
  /** Fără `file`, dar cu `existing`: subiectul există și n-a ieșit nimic nou. */
  subject: Subject;
  file?: string;
  id?: string;
  existing?: string;
  error?: string;
}

/** Cererea de triere: fișierul cu rânduri numerotate și numele deja cunoscute. */
export function triageRequest(name: string, text: string, known: string[]) {
  return [
    {
      role: "system" as const,
      content: [
        "Sortezi o notiță veche dintr-un vault. Notițele au mult balast: statusuri, coduri,",
        "metadate, repetiții, lore fără efect, formule pompoase. Păstrezi doar ce contează.",
        "Rândurile sunt numerotate ([3] …); titlurile (###) sunt doar context.",
        "Spui ce subiecte are notița; pentru fiecare, numerele rândurilor care spun ceva concret despre el:",
        "- agent: un personaj care vorbește și acționează (un membru, o lentilă, un asistent).",
        "- concept: cunoaștere despre ceva care nu vorbește (o idee, un loc, un grup, utilizatorul).",
        "- protocol: reguli de comportament declanșate de ce scrie utilizatorul (moduri, comenzi, cuvinte-cheie).",
        "Un rând poate fi la mai multe subiecte. Un subiect pomenit doar în treacăt nu e subiect.",
        "Dacă notița e numai balast, items e o listă goală.",
        ...(known.length
          ? [
              `Nume deja folosite (folosește-le exact, dacă e vorba de ele): ${known.join(", ")}.`,
            ]
          : []),
        "name: numele scurt (de exemplu „Cypher”, nu „Douglas Ramsey”).",
        TRIAGE_FORMAT,
        '{"items": [{"kind": "agent|concept|protocol", "name": "...", "from": [1, 2]}]}',
      ].join("\n"),
    },
    { role: "user" as const, content: `### Fișier: ${name}\n${text}` },
  ];
}

/** JSON-ul trierii → subiecte cu textul exact al rândurilor. */
export function parseTriage(text: string, lines: string[]): TriageItem[] {
  const json = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "");
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error(
      `LLM-ul n-a răspuns cu JSON: ${text.slice(0, 120).replace(/\s+/g, " ")}…`,
    );
  }
  const items =
    typeof raw === "object" && raw && "items" in raw && Array.isArray(raw.items)
      ? (raw.items as unknown[])
      : [];
  const out: TriageItem[] = [];
  for (const item of items) {
    if (typeof item !== "object" || !item) continue;
    const o = item as Record<string, unknown>;
    const kind = KINDS.find((k) => k === o.kind);
    const name = typeof o.name === "string" ? o.name.trim() : "";
    const picked = [
      ...new Set(
        (Array.isArray(o.from) ? o.from : [])
          .filter((n): n is number => typeof n === "number")
          .map((n) => lines[n - 1])
          .filter((l): l is string => !!l),
      ),
    ];
    if (kind && name && picked.length) out.push({ kind, name, lines: picked });
  }
  return out;
}

/** Trierea unui fișier. */
export async function triageFile(
  name: string,
  content: string,
  llm: LlmProvider,
  model: string,
  known: string[],
): Promise<FileTriage> {
  const { lines, text } = cardLines(content);
  if (!lines.length) return { file: name, items: [], total: 0, kept: 0 };
  const answer = await llm.complete({
    model,
    temperature: 0,
    messages: triageRequest(name, text, known),
    purpose: "/card",
  });
  const items = parseTriage(answer, lines);
  const kept = new Set(items.flatMap((i) => i.lines)).size;
  return { file: name, items, total: lines.length, kept };
}

/** Numele sub care e cunoscut deja un subiect (și tipul, dacă e un agent). */
export type Resolver = (name: string) => { name: string; kind?: CardKind };

/**
 * Numele din workspace: „Xavier” e Professor X (alias), „Arhitectul” e conceptul
 * Architect (glosarul, cu terminații). Un nume necunoscut rămâne cum e.
 */
export function workspaceResolver(ws: Workspace): Resolver {
  return (name) => {
    const agent = ws.findAgent(name);
    if (agent) return { name: agent.name, kind: "agent" };
    const entity = ws.findEntity(name);
    if (entity) return { name: titleOf(entity.cmd) };
    const ids = ws.glossary.match(name);
    if (ids.length !== 1) return { name };
    const found = ws.agents.get(ids[0]!);
    if (found) return { name: found.name, kind: "agent" };
    const e = ws.entities.get(ids[0]!);
    return e && e.cmd.emoji === "🧠" ? { name: titleOf(e.cmd) } : { name };
  };
}

/**
 * Subiectele din toate fișierele, strânse după nume (fără diacritice, litere mici;
 * numele cunoscute în workspace, după `resolve`). Tipul: al agentului existent sau
 * cel spus cel mai des; la egalitate, agent > protocol > concept.
 */
export function gatherSubjects(
  triaged: FileTriage[],
  resolve: Resolver = (name) => ({ name }),
): Subject[] {
  const byName = new Map<
    string,
    Subject & { votes: Map<CardKind, number>; fixed?: CardKind }
  >();
  for (const t of triaged)
    for (const item of t.items) {
      const known = resolve(item.name);
      const key = nameKey(known.name);
      let subject = byName.get(key);
      // între două forme ale aceluiași nume, cea scurtă („Diamond-Veil”, nu
      // „Protocolul Diamond-Veil”); un nume din workspace rămâne cum e
      if (
        subject &&
        known.name === item.name &&
        resolve(subject.name).name === subject.name &&
        !subject.fixed &&
        item.name.length < subject.name.length
      )
        subject.name = item.name;
      if (!subject) {
        subject = {
          kind: item.kind,
          name: known.name,
          sources: [],
          votes: new Map(),
          ...(known.kind && { fixed: known.kind }),
        };
        byName.set(key, subject);
      }
      subject.votes.set(item.kind, (subject.votes.get(item.kind) ?? 0) + 1);
      const from = subject.sources.find((s) => s.file === t.file);
      if (from)
        from.lines.push(...item.lines.filter((l) => !from.lines.includes(l)));
      else subject.sources.push({ file: t.file, lines: [...item.lines] });
    }
  const rank: CardKind[] = ["agent", "protocol", "concept"];
  return [...byName.values()].map(({ votes, fixed, ...subject }) => ({
    ...subject,
    kind:
      fixed ??
      [...votes].sort(
        (a, b) => b[1] - a[1] || rank.indexOf(a[0]) - rank.indexOf(b[0]),
      )[0]![0],
  }));
}

/** Cuvinte care doar spun ce fel de lucru e: „Protocolul Diamond-Veil” = „Diamond-Veil”. */
const GENERIC = new Set(["protocolul", "protocol", "conceptul", "the"]);

/**
 * Cheia sub care se unesc numele apropiate: fără diacritice, fără cuvântul generic de
 * la început și fără terminații („Neurodiversitatea” = „neurodiversitate”).
 */
export function nameKey(name: string): string {
  const words = normalize(name).split(" ").filter(Boolean);
  // „Protocolul Odin” = „Odin Protocol”
  while (words.length > 1 && GENERIC.has(words[0]!)) words.shift();
  while (words.length > 1 && GENERIC.has(words.at(-1)!)) words.pop();
  return words.map(stem).join(" ");
}

/** Fără terminații, până nu mai e nimic de scos: „războiul” = „război” = „razbo”. */
function stem(word: string): string {
  let w = word;
  for (;;) {
    if (w.length <= 5) return w;
    const next = w.replace(/(ului|elor|ilor|lui|ul|ea|ei|le|[aeiu])$/, "");
    if (next === w) return w;
    w = next;
  }
}

/**
 * Un alias care e numele altui subiect din triere sau al altui agent („Wade” la Cypher,
 * când Wade Wilson e alt subiect) nu e un alias: ar trimite mesajele lui la altcineva.
 */
function aliasesTaken(
  ws: Workspace,
  self: Subject,
  subjects: Subject[],
): (alias: string) => boolean {
  const own = nameKey(self.name);
  const others = subjects.map((s) => nameKey(s.name)).filter((k) => k !== own);
  return (alias) => {
    const key = nameKey(alias);
    const agent = ws.findAgent(alias);
    if (agent && nameKey(agent.name) !== own) return true;
    return others.some((o) => o === key || o.split(" ")[0] === key);
  };
}

/** Textul unui subiect pentru ciornă: rândurile păstrate, cu fișierul ca titlu. */
export function subjectText(subject: Subject): string {
  return subject.sources
    .map((s) => [`## ${s.file}`, ...s.lines].join("\n"))
    .join("\n\n");
}

/** Fișierele .md dintr-un dosar (cu subdosare), în ordine. */
export async function markdownFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => join(e.parentPath, e.name))
    .filter((f) => !/(^|\/)\.[^/]+\//.test(relative(dir, f)))
    .sort();
}

export interface TriageProgress {
  (
    event:
      | {
          step: "triage";
          file: string;
          done: number;
          total: number;
          result: FileTriage;
        }
      | { step: "draft"; done: number; total: number; result: DraftResult },
  ): void;
}

/**
 * Trierea unor fișiere și ciornele subiectelor găsite. Ciornele ajung în
 * drafts/agents/ și drafts/concepts/; raportul, în drafts/_triaj.md.
 */
export async function triage(
  ws: Workspace,
  files: string[],
  llm: LlmProvider,
  model: string,
  {
    progress = () => {},
    concurrency = 4,
    minLines = files.length === 1 ? 1 : 2,
    lenses,
  }: {
    progress?: TriageProgress;
    concurrency?: number;
    /** Câte rânduri trebuie să aibă un subiect ca să primească o ciornă. */
    minLines?: number;
    /**
     * Sinteza Cerebro (🧬 CARVE): biletele lentilelor despre un subiect; intră în
     * ciornă. Se cere doar pentru ciornele care chiar se scriu.
     */
    lenses?: (
      subject: Subject,
      text: string,
    ) => Promise<{ lens: string; text: string }[]>;
  } = {},
): Promise<{
  files: FileTriage[];
  drafts: DraftResult[];
  /** Subiecte cu prea puține rânduri: doar în raport, fără ciornă. */
  mentioned: Subject[];
  report: string;
}> {
  const known = new Set<string>([
    ...[...ws.agents.values()].map((a) => a.name),
    ...[...ws.entities.values()]
      .filter((e) => e.cmd.emoji === "🧠")
      .map((e) => titleOf(e.cmd)),
  ]);
  const triaged: FileTriage[] = new Array(files.length);
  let done = 0;
  await pool(files, concurrency, async (file, i) => {
    const name = ws.rel(file);
    let result: FileTriage;
    try {
      result = await triageFile(
        name,
        await readFile(file, "utf8"),
        llm,
        model,
        [...known],
      );
      // numele găsite până acum ajută fișierele următoare să le folosească la fel
      for (const item of result.items) known.add(item.name);
    } catch (err) {
      result = {
        file: name,
        items: [],
        total: 0,
        kept: 0,
        error: (err as Error).message,
      };
    }
    triaged[i] = result;
    progress({
      step: "triage",
      file: name,
      done: ++done,
      total: files.length,
      result,
    });
  });

  const all = gatherSubjects(triaged, workspaceResolver(ws));
  const size = (s: Subject) =>
    s.sources.reduce((n, src) => n + src.lines.length, 0);
  const subjects = all.filter((s) => size(s) >= minLines);
  const mentioned = all.filter((s) => size(s) < minLines);
  const drafts: DraftResult[] = new Array(subjects.length);
  done = 0;
  await pool(subjects, concurrency, async (subject, i) => {
    let result: DraftResult;
    try {
      const spec = await draftCard(
        subjectText(subject),
        llm,
        model,
        subject.kind,
      );
      // numele îl dă trierea (același în toate fișierele), nu ciorna
      spec.name = subject.name;
      const taken = aliasesTaken(ws, subject, all);
      spec.dropped.push(
        ...spec.aliases
          .filter((a) => taken(a.value))
          .map((a) => ({ ...a, why: `„${a.value}” e numele altui subiect` })),
      );
      spec.aliases = spec.aliases.filter((a) => !taken(a.value));
      const from = subject.sources.map((s) => s.file).join(", ");
      const written = await writeCard(
        ws,
        spec,
        from,
        subject.kind,
        subject.kind === "agent" ? "agents" : "concepts",
        lenses &&
          (async (s) => {
            s.lenses = await lenses(subject, subjectText(subject));
          }),
      );
      result = { subject, ...written };
    } catch (err) {
      result = { subject, error: (err as Error).message };
    }
    drafts[i] = result;
    progress({ step: "draft", done: ++done, total: subjects.length, result });
  });

  const report = join(ws.root, DRAFTS_DIR, TRIAGE_REPORT);
  await mkdir(join(ws.root, DRAFTS_DIR), { recursive: true });
  await writeFile(report, triageReport(ws, triaged, drafts, mentioned));
  return { files: triaged, drafts, mentioned, report };
}

/** Raportul trierii, în markdown. */
export function triageReport(
  ws: Workspace,
  files: FileTriage[],
  drafts: DraftResult[],
  mentioned: Subject[] = [],
): string {
  const total = files.reduce((n, f) => n + f.total, 0);
  const kept = files.reduce((n, f) => n + f.kept, 0);
  const percent = (a: number, b: number) =>
    b ? `${Math.round((a / b) * 100)}%` : "—";
  const kind = { agent: "agent", concept: "concept", protocol: "protocol" };
  const lines = [
    "# Trierea notițelor",
    "",
    `${files.length} fișiere, ${total} rânduri; păstrate ${kept} (${percent(kept, total)}), restul balast.`,
    "",
    "## Ciorne",
    "",
    "| Subiect | Tip | Ciornă | Din |",
    "|---|---|---|---|",
    ...drafts.map(
      (d) =>
        `| ${d.subject.name} | ${kind[d.subject.kind]} | ${
          d.error
            ? `⚠ ${d.error.replace(/\|/g, "/")}`
            : d.file
              ? `${ws.rel(d.file)}${d.existing ? ` (completare pentru ${d.existing}, @${d.id})` : ""}`
              : `nimic nou față de ${d.existing} (@${d.id})`
        } | ${d.subject.sources.map((s) => `${s.file} (${s.lines.length})`).join(", ")} |`,
    ),
    "",
    ...(mentioned.length
      ? [
          "## Pomenite într-un singur rând (fără ciornă)",
          "",
          "Rulează /card pe fișierul lor dacă vrei totuși o ciornă.",
          "",
          ...mentioned.map(
            (m) =>
              `- ${m.name} (${kind[m.kind]}): ${m.sources.map((s) => s.file).join(", ")}`,
          ),
          "",
        ]
      : []),
    "## Fișiere",
    "",
    "| Fișier | Păstrat | Subiecte |",
    "|---|---|---|",
    ...files.map(
      (f) =>
        `| ${f.file} | ${f.error ? `⚠ ${f.error.replace(/\|/g, "/")}` : `${f.kept}/${f.total} (${percent(f.kept, f.total)})`} | ${
          f.items.length
            ? f.items.map((i) => `${i.name} (${kind[i.kind]})`).join(", ")
            : "numai balast"
        } |`,
    ),
    "",
  ];
  return lines.join("\n");
}

async function pool<T>(
  items: T[],
  size: number,
  fn: (item: T, index: number) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i]!, i);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, worker),
  );
}

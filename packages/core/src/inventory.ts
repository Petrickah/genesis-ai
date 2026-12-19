// `genesis inventory` (docs/kn-dsl.md §6, „Din notițe vechi”): un tabel cu notițele dintr-un
// vault vechi și ce pare fiecare, fără LLM. Funcționalitate (reguli, protocoale, personaje,
// șabloane) → KN; conținut → .md legat și găsit cu RECALL; dubluri; excluse.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { parseFrontmatter } from "./frontmatter.ts";
import { sectionsOf } from "./sections.ts";

export type Proposal = "funcționalitate" | "conținut" | "dublură" | "exclus";

export interface NoteInfo {
  file: string;
  /** Calea afișată: relativă la dosarul de bază. */
  rel: string;
  bytes: number;
  title: string;
  type?: string;
  /** Câte secțiuni (`##`) are: câte 🧠 ar da `genesis split`. */
  sections: number;
  /** Rândurile care sună a regulă („Nu…”, „Always…”, „Dacă… atunci”, „Trigger”). */
  rules: number;
  /** Heading-uri de personaj: rol, voce, ton, abilități, condiție de activare. */
  persona: number;
  proposal: Proposal;
  why: string;
  /** Textul de după frontmatter (pentru asemănări); lipsește la cele excluse. */
  text?: string;
}

/** Două notițe care spun același lucru: candidate la merge. */
export interface SimilarPair {
  /** Cea care rămâne: prima în ordinea dosarelor (sursa principală). */
  keep: NoteInfo;
  /** Cea din care aduci ce lipsește. */
  other: NoteInfo;
  /** Cât din textul celei mai scurte apare și în cealaltă (fraze de 5 cuvinte). */
  shared: number;
  /** Cât de apropiate sunt după cuvinte (TF-IDF, cosinus): același subiect, altfel spus. */
  topic: number;
}

/** Fișierul cu excluderi din rădăcina workspace-ului: un tipar pe rând, `#` = comentariu. */
export const IGNORE_FILE = ".genesisignore";

export function readIgnore(root: string): string[] {
  const file = join(root, IGNORE_FILE);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter(Boolean);
}

/** Un tipar fără `*` se caută oriunde în cale; cu `*`, e un glob pe calea întreagă. */
export function ignored(rel: string, patterns: readonly string[]): boolean {
  const path = rel.replace(/\\/g, "/");
  return patterns.some((p) => {
    if (!p.includes("*")) return path.includes(p);
    const re = p
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, "§§")
      .replace(/\*/g, "[^/]*")
      .replace(/§§/g, ".*");
    return new RegExp(`(^|/)${re}$`).test(path);
  });
}

// `\b` nu știe de diacritice: marginile de cuvânt sunt scrise cu \p{L}
const RULE =
  /(?<!\p{L})(never|always|must|should|don'?t|do not|if\s.*\sthen|trigger|niciodat|întotdeauna|intotdeauna|trebuie|obligatoriu|interzis|regul[aăi]|dac[ăa]\s.*\s(atunci|→)|condiți[ea] de activare|când\s.*→)/iu;
/** Un rând (sau o bulină) care începe cu „Nu …”: o interdicție. */
const DONT = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*)?nu\s/iu;
const PERSONA =
  /\b(rol(ul)?|role|persona|voce|voice|ton(ul)?|personalitate|personality|abilit|abilities|activare|activation|stance|atitudine|registru)\b/iu;
const FUNCTIONAL_TYPES =
  /(protocol|directive|sop\b|persona|agent|subject|template|rule|policy|kernel|core|governance|constitution|anchor)/i;
/** Titluri care spun „cum funcționează sistemul”: protocoale, moduri, consiliu, instrucțiuni. */
const FUNCTIONAL_TITLE =
  /\b(protocol(ul)?|seed|master|prompt|moduri|modes?|plen(ul)?|aparat(ul)?|consiliu(l)?|council|masa|legi(le)?|laws|instruc[tț]iuni|instructions|director|routing|emotion|constitu[tț]ia)\b/iu;
const CONTENT_TYPES = /^(import|raw|reference|export|session|log|essay)$/i;
const SKIP_DIRS = /(^|\/)(\.[^/]+|node_modules)(\/|$)/;

/** Ce pare o notiță, după text: fără LLM, doar tipare. */
export function describeNote(
  md: string,
  rel: string,
): Omit<NoteInfo, "file" | "proposal" | "why" | "bytes"> {
  const { data, body } = parseFrontmatter(md.replace(/\r\n?/g, "\n"));
  const all = sectionsOf(body);
  const h1 = all.filter((s) => s.level === 1);
  const inner = h1.length === 1 ? all.filter((s) => s !== h1[0]) : all;
  const top = inner.length ? Math.min(...inner.map((s) => s.level)) : 0;
  const lines = body.split("\n");
  let fence = false;
  let rules = 0;
  for (const l of lines) {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    if (!fence && !/^\s*#/.test(l) && (RULE.test(l) || DONT.test(l))) rules++;
  }
  const title =
    (typeof data.title === "string" && data.title) ||
    (h1.length === 1 ? h1[0]!.title : "") ||
    basename(rel).replace(/\.md$/i, "");
  return {
    rel,
    title,
    ...(typeof data.type === "string" && { type: data.type }),
    sections: inner.filter((s) => s.level === top).length,
    rules,
    persona: all.filter((s) => PERSONA.test(s.title)).length,
  };
}

function propose(n: Omit<NoteInfo, "proposal" | "why">): {
  proposal: Proposal;
  why: string;
} {
  const path = n.rel.replace(/\\/g, "/");
  // exporturi de conversații, surse brute: conținut, chiar dacă vorbesc despre reguli
  if (n.type && CONTENT_TYPES.test(n.type))
    return {
      proposal: "conținut",
      why: `type: ${n.type}${n.rules >= 8 ? `; ${n.rules} rânduri de regulă: poate merită citit` : ""}`,
    };
  if (n.type && FUNCTIONAL_TYPES.test(n.type))
    return { proposal: "funcționalitate", why: `type: ${n.type}` };
  if (FUNCTIONAL_TITLE.test(n.title) || FUNCTIONAL_TITLE.test(basename(path)))
    return {
      proposal: "funcționalitate",
      why: "titlul: protocol / mod / consiliu",
    };
  if (/(^|\/)(Subjects|Templates)\//i.test(path) || /TEMP|SOP/.test(path))
    return {
      proposal: "funcționalitate",
      why: /Subjects/i.test(path)
        ? "personaj (Subjects)"
        : "șablon / procedură",
    };
  if (n.persona >= 2)
    return {
      proposal: "funcționalitate",
      why: `${n.persona} secțiuni de personaj`,
    };
  const lines = Math.max(1, n.bytes / 80);
  if (n.rules >= 8 || (n.rules >= 3 && n.rules / lines >= 0.12))
    return { proposal: "funcționalitate", why: `${n.rules} rânduri de regulă` };
  return {
    proposal: "conținut",
    why: n.rules ? `${n.rules} rânduri de regulă, puține` : "text",
  };
}

/**
 * Notițele .md din dosare (recursiv, fără cele ascunse), cu o propunere pentru fiecare.
 * Două fișiere cu același nume și același text: primul (în ordinea dosarelor) rămâne, al
 * doilea e dublură. Cu același nume dar alt text, amândouă rămân, cu o notă.
 */
export async function inventory(
  dirs: string[],
  options: { base: string; ignore?: readonly string[] },
): Promise<NoteInfo[]> {
  const out: NoteInfo[] = [];
  const seen = new Map<string, NoteInfo>();
  const byName = new Map<string, NoteInfo>();
  for (const dir of dirs) {
    const entries = await readdir(dir, {
      recursive: true,
      withFileTypes: true,
    });
    const files = entries
      .filter((e) => e.isFile() && /\.md$/i.test(e.name))
      .map((e) => join(e.parentPath, e.name))
      .filter((f) => !SKIP_DIRS.test(relative(dir, f)))
      .sort();
    for (const file of files) {
      const rel = relative(options.base, file);
      const text = await readFile(file, "utf8");
      const bytes = Buffer.byteLength(text);
      if (ignored(rel, options.ignore ?? [])) {
        out.push({
          file,
          rel,
          bytes,
          title: basename(file, ".md"),
          sections: 0,
          rules: 0,
          persona: 0,
          proposal: "exclus",
          why: IGNORE_FILE,
        });
        continue;
      }
      const hash = createHash("sha1")
        .update(parseFrontmatter(text).body.trim())
        .digest("hex");
      const info = {
        file,
        bytes,
        ...describeNote(text, rel),
        text: parseFrontmatter(text).body,
      };
      const twin = seen.get(hash);
      if (twin) {
        out.push({
          ...info,
          proposal: "dublură",
          why: `identic cu ${twin.rel}`,
        });
        continue;
      }
      const note: NoteInfo = { ...info, ...propose(info) };
      const named = byName.get(basename(file));
      if (named)
        note.why += `; același nume ca ${named.rel}, alt text (${note.bytes > named.bytes ? "mai lung" : "mai scurt"})`;
      seen.set(hash, note);
      if (!named) byName.set(basename(file), note);
      out.push(note);
    }
  }
  return out;
}

/** Cuvintele unui text, fără markdown, diacritice și cuvinte de legătură. */
function wordsOf(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\[\[([^\]|]*)(\|[^\]]*)?\]\]/g, "$1")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

const STOP = new Set(
  "the and for with that this are was not you your from have has but can will its into who which what when than then they them their also cum care din pentru este sunt sau mai fie fost lui iar dar cei cel cea ale unei unui prin dupa intre catre acest aceasta asta fara doar foarte tot toate".split(
    " ",
  ),
);

/**
 * Perechile de notițe care spun același lucru, fără LLM: fraze comune (text copiat sau
 * versiuni ale aceluiași document) sau aceleași cuvinte rare (același subiect, altfel
 * spus). Notițele foarte scurte (sub 40 de cuvinte) nu intră: le-ar potrivi orice.
 */
export function similarPairs(
  notes: readonly NoteInfo[],
  min = { shared: 0.3, topic: 0.6 },
): SimilarPair[] {
  const docs = notes
    .filter(
      (n) =>
        n.text &&
        (n.proposal === "funcționalitate" || n.proposal === "conținut"),
    )
    .map((n) => ({ note: n, words: wordsOf(n.text!) }))
    .filter((d) => d.words.length >= 40);
  const shingles = docs.map((d) => {
    const set = new Set<string>();
    for (let i = 0; i + 5 <= d.words.length; i++)
      set.add(d.words.slice(i, i + 5).join(" "));
    return set;
  });
  // TF-IDF: un cuvânt din toate notițele nu spune nimic despre subiect
  const df = new Map<string, number>();
  for (const d of docs)
    for (const w of new Set(d.words)) df.set(w, (df.get(w) ?? 0) + 1);
  const vectors = docs.map((d) => {
    const tf = new Map<string, number>();
    for (const w of d.words) tf.set(w, (tf.get(w) ?? 0) + 1);
    const v = new Map<string, number>();
    let norm = 0;
    for (const [w, c] of tf) {
      const x = (1 + Math.log(c)) * Math.log(docs.length / df.get(w)!);
      if (x <= 0) continue;
      v.set(w, x);
      norm += x * x;
    }
    return { v, norm: Math.sqrt(norm) || 1 };
  });
  const out: SimilarPair[] = [];
  for (let i = 0; i < docs.length; i++)
    for (let j = i + 1; j < docs.length; j++) {
      const [a, b] = [shingles[i]!, shingles[j]!];
      const [small, big] = a.size <= b.size ? [a, b] : [b, a];
      let common = 0;
      for (const s of small) if (big.has(s)) common++;
      const shared = small.size ? common / small.size : 0;
      const [va, vb] = [vectors[i]!, vectors[j]!];
      let dot = 0;
      for (const [w, x] of va.v) dot += x * (vb.v.get(w) ?? 0);
      const topic = dot / (va.norm * vb.norm);
      if (shared >= min.shared || topic >= min.topic)
        out.push({ keep: docs[i]!.note, other: docs[j]!.note, shared, topic });
    }
  return out.sort((x, y) => y.shared + y.topic - (x.shared + x.topic));
}

const ORDER: Proposal[] = ["funcționalitate", "conținut", "dublură", "exclus"];

const HELP: Record<Proposal, string> = {
  funcționalitate:
    "Reguli, protocoale, personaje, șabloane: devin KN (agenți, protocoale cu tabele signal/reply). Le lucrăm pe teme.",
  conținut:
    "Text de referință: rămâne .md, trece prin `genesis split` și se leagă dintr-un habitat; agenții îl aduc cu RECALL.",
  dublură: "Același text ca alt fișier din listă: se ignoră.",
  exclus: `Potrivit de ${IGNORE_FILE}: nu se importă.`,
};

/** Raportul, ca markdown: rezumat, apoi câte un tabel pe propunere, pe dosare. */
export function inventoryReport(
  notes: NoteInfo[],
  title: string,
  pairs: readonly SimilarPair[] = [],
): string {
  const kb = (b: number) => Math.max(1, Math.round(b / 1024));
  const out = [
    `# Inventar: ${title}`,
    "",
    "Făcut de `genesis inventory`, fără LLM. Propunerea e o ghicire după tipare (frontmatter,",
    "rânduri care sună a regulă, heading-uri de personaj): mută rândurile dintr-un tabel în altul",
    "dacă greșește.",
    "",
    ...ORDER.map((p) => {
      const these = notes.filter((n) => n.proposal === p);
      return `- **${p}**: ${these.length} fișiere, ${kb(these.reduce((s, n) => s + n.bytes, 0))} KB`;
    }),
  ];
  for (const p of ORDER) {
    const these = notes.filter((n) => n.proposal === p);
    if (!these.length) continue;
    out.push("", `## ${p} (${these.length})`, "", HELP[p], "");
    out.push("| Fișier | KB | Tip | Secțiuni | Reguli | De ce |");
    out.push("| --- | --: | --- | --: | --: | --- |");
    for (const n of these)
      out.push(
        `| ${n.rel.replace(/\|/g, "\\|")} | ${kb(n.bytes)} | ${n.type ?? ""} | ${n.sections || ""} | ${n.rules || ""} | ${n.why.replace(/\|/g, "\\|")} |`,
      );
  }
  if (pairs.length) {
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    const kind = (p: SimilarPair) => {
      const [a, b] = [p.keep.bytes, p.other.bytes].sort((x, y) => x - y);
      return b! > a! * 2 && p.shared >= 0.6 ? "cuprins" : "versiuni";
    };
    const q = (p: string) => `"${p.replace(/"/g, '\\"')}"`;
    out.push(
      "",
      `## Seamănă (${pairs.length} perechi)`,
      "",
      "Notițe care spun același lucru, chiar cu alt nume. **Text comun**: cât din cea mai scurtă",
      "apare și în cealaltă (versiuni, copieri). **Subiect**: aceleași cuvinte rare, altfel spuse.",
      "",
      "Merge, ca la git: rulează comanda din rădăcina workspace-ului. VS Code le pune una lângă",
      "alta: în dreapta e cea pe care o păstrezi; săgeata dintre ele aduce un bloc din stânga.",
      "Ce nu aduci nu intră. Salvează, apoi șterge (sau mută în `archive/`) fișierul din stânga.",
      "",
      "**Fel**: *versiuni* = cam aceeași mărime, merge-ul are rost; *cuprins* = cea mică stă aproape",
      "întreagă în cea mare (o fișă copiată într-un monolit): păstrezi fișa, iar din monolit nu",
      "aduci nimic.",
      "",
      "| Fel | Păstrezi (dreapta) | Aduci din (stânga) | Text comun | Subiect | Comanda |",
      "| --- | --- | --- | --: | --: | --- |",
    );
    for (const p of pairs)
      out.push(
        `| ${kind(p)} | ${p.keep.rel.replace(/\|/g, "\\|")} | ${p.other.rel.replace(/\|/g, "\\|")} | ${pct(p.shared)} | ${pct(p.topic)} | \`code --diff ${q(p.other.rel)} ${q(p.keep.rel)}\` |`,
      );
  }
  return `${out.join("\n")}\n`;
}

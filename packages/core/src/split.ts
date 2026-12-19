// `genesis split` (docs/kn-dsl.md §6, „Din notițe vechi”): dintr-un .md face un schelet KN,
// fără LLM. Un `📄` legat de fișier, cu frontmatter-ul mutat în KN, și câte un `🧠` legat de
// fiecare secțiune (`file: "#"`). Omul doar șterge ce nu vrea și scrie 📝/🔑.
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import {
  parse,
  printNode,
  type Attribute,
  type Command,
  type Value,
} from "@genesis/kn-dsl";
import { parseFrontmatter, type FrontmatterValue } from "./frontmatter.ts";
import { findSection, headOf, sectionsOf } from "./sections.ts";

export interface SplitOptions {
  /** Prefixul id-urilor: `GEN` → `@GEN_PAP_…`, `@GEN_CON_…`. */
  prefix: string;
  /** Id-urile deja folosite (în workspace și în scheletele de dinainte). */
  taken: Set<string>;
}

export interface SplitResult {
  /** Textul KN al scheletului. */
  kn: string;
  paperId: string;
  /** Titlurile conceptelor, câte unul pe secțiune. */
  concepts: string[];
  /** Câmpurile din frontmatter mutate în KN. */
  fields: string[];
}

/** Câmpurile din frontmatter care au un loc al lor (nu devin 📌). */
const TITLE = ["title", "titlu"];
const SUMMARY = ["summary", "description", "rezumat", "descriere"];
const KEYS = ["tags", "keys", "keywords", "aliases", "chei", "etichete"];

/** „Cognitive Model — how it works” → `COGNITIVE_MODEL_HOW_IT_WORKS`; diacriticele ies. */
export function slug(text: string): string {
  const full = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (full.length <= 40) return full || "X";
  // cel mult 40 de caractere, tăiat între cuvinte când se poate
  const cut = full.slice(0, 41).lastIndexOf("_");
  return cut > 0 ? full.slice(0, cut) : full.slice(0, 40);
}

function freshId(base: string, taken: Set<string>): string {
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  taken.add(id);
  return id;
}

function command(
  emoji: string,
  attrs: [string, Value][],
  data?: Value[],
  body?: Command[],
): Command {
  return {
    kind: "command",
    step: false,
    emoji,
    ...(attrs.length && {
      attrs: attrs.map(([key, value]): Attribute => ({ key, value })),
    }),
    ...(data && { data }),
    ...(body?.length && { body }),
  };
}

/** O valoare din frontmatter: număr, da/nu sau text. */
function scalar(v: string): Value {
  // doar dacă numărul se scrie la fel înapoi: „2.0” sau „007” rămân text
  if (/^-?\d+(\.\d+)?$/.test(v) && String(Number(v)) === v) return Number(v);
  if (v === "true" || v === "false") return v === "true";
  return v;
}

const asList = (v: FrontmatterValue): string[] => (Array.isArray(v) ? v : [v]);

/**
 * Scheletul unui .md. `link` e calea fișierului văzută din .kn (de obicei doar numele,
 * fiindcă scheletul stă lângă el). Secțiunile sunt heading-urile de sub titlu: dacă
 * fișierul are un singur `#`, ele sunt `##`-urile; altfel nivelul cel mai de sus.
 */
export function splitNote(
  md: string,
  link: string,
  options: SplitOptions,
): SplitResult {
  const { data, body } = parseFrontmatter(md.replace(/\r\n?/g, "\n"));
  const all = sectionsOf(body);
  const h1 = all.filter((s) => s.level === 1);
  const inner = h1.length === 1 ? all.filter((s) => s !== h1[0]) : all;
  const level = Math.min(...inner.map((s) => s.level));
  const sections = inner.filter((s) => s.level === level);

  const pick = (names: string[]) =>
    names.map((n) => data[n]).find((v) => v !== undefined);
  const titleValue = pick(TITLE);
  const title =
    (typeof titleValue === "string" && titleValue) ||
    (h1.length === 1 ? h1[0]!.title : "") ||
    basename(link).replace(/\.md$/i, "");

  const fmId = typeof data.id === "string" ? data.id.replace(/^@/, "") : "";
  const paperId =
    /^[\p{L}_][\p{L}\p{N}_]*$/u.test(fmId) && !options.taken.has(fmId)
      ? (options.taken.add(fmId), fmId)
      : freshId(`${options.prefix}_PAP_${slug(title)}`, options.taken);

  const inside: Command[] = [];
  const fields: string[] = [];
  const summary = pick(SUMMARY);
  if (summary !== undefined) inside.push(command("📝", [], asList(summary)));
  const keys = KEYS.flatMap((k) =>
    data[k] === undefined ? [] : asList(data[k]),
  )
    .map((k) => k.replace(/^#/, "").trim())
    .filter(Boolean);
  if (keys.length) inside.push(command("🔑", [], [...new Set(keys)]));
  for (const [key, value] of Object.entries(data)) {
    if ([...TITLE, ...SUMMARY, ...KEYS, "id"].includes(key)) {
      fields.push(key);
      continue;
    }
    fields.push(key);
    const name = slug(key);
    inside.push(
      Array.isArray(value)
        ? command(
            "📌",
            [
              ["set", name],
              ["type", "list"],
            ],
            value,
          )
        : command("📌", [
            ["set", name],
            ["value", scalar(value)],
          ]),
    );
  }

  const concepts: string[] = [];
  const skipped: string[] = [];
  for (const s of sections) {
    const head = headOf(s.title);
    // `#` dacă titlul scurt duce chiar la secțiunea asta; altfel titlul întreg
    const anchor =
      findSection(body, head)?.start === s.start
        ? "#"
        : findSection(body, s.title)?.start === s.start
          ? `#${s.title}`
          : undefined;
    if (!anchor) {
      skipped.push(s.title);
      continue;
    }
    concepts.push(head);
    inside.push(
      command("🧠", [
        ["concept", head],
        [
          "id",
          {
            ref: [
              freshId(`${options.prefix}_CON_${slug(head)}`, options.taken),
            ],
          },
        ],
        ["file", anchor],
      ]),
    );
  }

  const paper = command(
    "📄",
    [
      ["paper", title],
      ["id", { ref: [paperId] }],
      ["file", link],
    ],
    undefined,
    inside,
  );
  paper.comments = {
    before: [
      `Schelet din ${basename(link)} (genesis split, fără LLM). Fiecare 🧠 e o secțiune din fișier.`,
      "De făcut: un 📝 de un rând și 🔑 pe fiecare 🧠; șterge ce nu-ți trebuie (secțiunea rămâne",
      'atunci în textul paper-ului); leagă fișierul dintr-un habitat cu 📄(paper: "…", file: "….kn").',
      ...(skipped.length
        ? [`Heading-uri dublate, nelegate: ${skipped.join(", ")}`]
        : []),
    ],
  };
  const kn = `${printNode(paper)}\n`;
  // printerul scrie KN valid prin construcție; parsarea prinde orice scăpare
  parse(kn, link);
  return { kn, paperId, concepts, fields };
}

export interface SplitFileResult {
  md: string;
  /** Scheletul scris (sau care s-ar scrie, cu `dry`). */
  kn?: string;
  result?: SplitResult;
  /** De ce a fost sărit. */
  skipped?: string;
}

/** Dosarele în care nu caută: arhive, sesiuni, ciorne, dependențe, ascunse. */
const SKIP_DIRS = /(^|\/)(node_modules|archive|sessions|drafts|\.[^/]+)(\/|$)/;

/** Fișierele .md dintr-o listă de căi (fișiere sau dosare, recursiv). */
export async function notesIn(paths: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const p of paths) {
    if (p.toLowerCase().endsWith(".md")) {
      out.push(p);
      continue;
    }
    const entries = await readdir(p, { recursive: true, withFileTypes: true });
    for (const e of entries) {
      const full = join(e.parentPath, e.name);
      if (
        e.isFile() &&
        /\.md$/i.test(e.name) &&
        !SKIP_DIRS.test(relative(p, full))
      )
        out.push(full);
    }
  }
  return [...new Set(out)].sort();
}

/**
 * Scrie scheletele lângă fișiere (`notițe/x.md` → `notițe/x.kn`). Sare peste un .md deja
 * legat din workspace și peste unul care are deja un .kn alături (fără `force`). Cu
 * `strip`, scoate frontmatter-ul din .md după ce l-a mutat în KN. Cu `dry`, nu scrie nimic.
 */
export async function splitFiles(
  mds: string[],
  options: SplitOptions & {
    linked?: ReadonlySet<string>;
    force?: boolean;
    strip?: boolean;
    dry?: boolean;
  },
): Promise<SplitFileResult[]> {
  const out: SplitFileResult[] = [];
  for (const md of mds) {
    const kn = join(dirname(md), basename(md).replace(/\.md$/i, ".kn"));
    if (options.linked?.has(md)) {
      out.push({ md, skipped: "e deja legat din workspace" });
      continue;
    }
    if (existsSync(kn) && !options.force) {
      out.push({ md, kn, skipped: `${basename(kn)} există deja` });
      continue;
    }
    const text = await readFile(md, "utf8");
    const result = splitNote(text, basename(md), options);
    if (!options.dry) {
      await writeFile(kn, result.kn);
      if (options.strip && result.fields.length)
        await writeFile(md, parseFrontmatter(text).body.replace(/^\s+/, ""));
    }
    out.push({ md, kn, result });
  }
  return out;
}

/** Prefixul cel mai folosit în id-urile workspace-ului (`GEN_CON_X` → `GEN`). */
export function commonPrefix(ids: Iterable<string>, fallback = "KN"): string {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const parts = id.split("_");
    if (parts.length < 3) continue;
    counts.set(parts[0]!, (counts.get(parts[0]!) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
}

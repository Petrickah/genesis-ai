// Hook-ul de frontmatter (docs/kn-dsl.md §6): un agent (sau omul) scrie un .md
// cu intrarea de index în frontmatter, în formă simplă; codul o traduce în KN,
// o inserează în indexul habitatului și lasă în fișier doar `id:`.
// LLM-ul nu vede și nu scrie niciodată sintaxă KN.
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, relative } from "node:path";
import {
  getId,
  parse,
  print,
  type Attribute,
  type Command,
  type Node,
} from "@genesis/kn-dsl";

export type FrontmatterValue = string | string[];

export interface Frontmatter {
  data: Record<string, FrontmatterValue>;
  /** Textul de după frontmatter. */
  body: string;
}

const FENCE = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/**
 * Un subset mic de YAML: `cheie: valoare`, `cheie: [a, b]` și listele pe rânduri
 * (`cheie:` urmat de `  - a`). Restul (obiecte imbricate) se ignoră.
 */
export function parseFrontmatter(md: string): Frontmatter {
  const m = FENCE.exec(md);
  if (!m) return { data: {}, body: md };
  const data: Record<string, FrontmatterValue> = {};
  let last: string | undefined;
  for (const line of m[1]!.split(/\r?\n/)) {
    const item = /^\s*-\s+(.*?)\s*$/.exec(line);
    if (item && last !== undefined) {
      const prev = data[last];
      const list = Array.isArray(prev) ? prev : prev ? [prev] : [];
      data[last] = [...list, unquote(item[1]!)].filter(Boolean);
      continue;
    }
    const kv = /^([\w-]+):\s*(.*?)\s*$/.exec(line);
    last = kv?.[1]!.toLowerCase();
    if (!kv) continue;
    const raw = kv[2]!;
    const list = /^\[(.*)\]$/.exec(raw);
    data[kv[1]!.toLowerCase()] = list
      ? list[1]!.split(",").map(unquote).filter(Boolean)
      : unquote(raw);
  }
  return { data, body: md.slice(m[0].length) };
}

function unquote(s: string): string {
  const t = s.trim();
  return /^(["']).*\1$/.test(t) ? t.slice(1, -1) : t;
}

/** Ce emoji primește intrarea, după cheia care îi dă numele. */
const KINDS: Record<string, string> = {
  concept: "🧠",
  fragment: "📑",
  paper: "📄",
  agent: "👤",
};

/** „Porțile Krakoei” → `PorțileKrakoei` (un nume valid după `@`). */
export function toRefName(term: string): string {
  return term
    .split(/[^\p{L}\p{N}_]+/u)
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join("");
}

/**
 * Frontmatter simplu → intrare KN:
 * `concept:` → `🧠(concept: ...)`, `keys:` → `🔑[...]`, `summary:` → `📝[...]`,
 * restul câmpurilor devin atribute.
 */
export function frontmatterToEntry(
  data: Record<string, FrontmatterValue>,
  file?: string,
): Command {
  const kind = Object.keys(KINDS).find((k) => typeof data[k] === "string");
  if (!kind)
    throw new Error(
      `Frontmatter-ul nu spune ce e intrarea (una dintre: ${Object.keys(KINDS).join(", ")})`,
    );
  const id = data.id;
  if (typeof id !== "string" || !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(id))
    throw new Error(
      `Frontmatter-ul are nevoie de un id valid (ex: KRK_CON_PORTAL)`,
    );

  const attrs: Attribute[] = [
    { key: kind, value: data[kind] as string },
    { key: "id", value: { ref: [id] } },
  ];
  if (file) attrs.push({ key: "file", value: file });
  for (const [key, value] of Object.entries(data)) {
    if ([kind, "id", "file", "keys", "summary"].includes(key)) continue;
    attrs.push({ key, value: Array.isArray(value) ? value.join(", ") : value });
  }

  const body: Command[] = [];
  const keys = asList(data.keys).map(toRefName).filter(Boolean);
  if (keys.length)
    body.push({
      kind: "command",
      step: false,
      emoji: "🔑",
      data: keys.map((k) => ({ ref: [k] })),
    });
  const summary = asList(data.summary);
  if (summary.length)
    body.push({ kind: "command", step: false, emoji: "📝", data: summary });

  return {
    kind: "command",
    step: false,
    emoji: KINDS[kind]!,
    attrs,
    ...(body.length && { body }),
  };
}

function asList(v: FrontmatterValue | undefined): string[] {
  return v === undefined ? [] : Array.isArray(v) ? v : [v];
}

/** Frontmatter-ul redus la `id:`, cu textul neschimbat. */
export function withIdOnly(md: string, id: string): string {
  return `---\nid: ${id}\n---\n${parseFrontmatter(md).body.replace(/^(?!\n)/, "\n")}`;
}

export interface IndexedNote {
  entry: Command;
  /** Fișierul index modificat. */
  indexFile: string;
}

/**
 * Adaugă un .md în indexul unui habitat: traduce frontmatter-ul, inserează intrarea
 * în corpul comenzii `@habitatId`, verifică indexul parsându-l din nou și abia apoi
 * scrie ambele fișiere. Dacă ceva nu e valid, nu se scrie nimic.
 */
export async function indexNote(
  indexFile: string,
  habitatId: string,
  mdFile: string,
): Promise<IndexedNote> {
  if (!existsSync(mdFile)) throw new Error(`Nu există ${mdFile}`);
  const md = await readFile(mdFile, "utf8");
  const { data } = parseFrontmatter(md);
  const entry = frontmatterToEntry(
    data,
    relative(dirname(indexFile), mdFile).split("\\").join("/"),
  );
  const id = getId(entry)!;

  const program = parse(await readFile(indexFile, "utf8"), indexFile);
  const target = findById(program.body, habitatId);
  if (!target) throw new Error(`@${habitatId} nu e în ${indexFile}`);
  if (findById(program.body, id)) throw new Error(`@${id} e deja în index`);
  target.body = [...(target.body ?? []), { ...entry, blankBefore: true }];

  const source = print(program);
  parse(source, indexFile); // validare: un index stricat nu se salvează
  await writeFile(indexFile, source);
  await writeFile(mdFile, withIdOnly(md, id));
  return { entry, indexFile };
}

/**
 * Leagă un .kn de indexul workspace-ului: adaugă `📄(paper: "Titlu", file: "cale")`
 * în primul 📄 din index.kn. Fișierul trebuie să se parseze; indexul e verificat
 * înainte de a fi scris, ca un index stricat să nu se salveze.
 */
export async function linkKnFile(
  indexFile: string,
  knFile: string,
): Promise<IndexedNote> {
  if (!existsSync(knFile)) throw new Error(`Nu există ${knFile}`);
  if (!knFile.endsWith(".kn")) throw new Error(`${knFile} nu e un fișier .kn`);
  const link = relative(dirname(indexFile), knFile).split("\\").join("/");
  if (link.startsWith(".."))
    throw new Error(`${knFile} e în afara workspace-ului`);
  // un .kn cu greșeli de sintaxă nu se leagă: eroarea spune unde e problema
  const first = parse(await readFile(knFile, "utf8"), link).body.find(
    (n): n is Command => n.kind === "command",
  );
  const name = first?.attrs?.[0]?.value;
  const title =
    typeof name === "string" && name ? name : basename(knFile, ".kn");

  const program = parse(await readFile(indexFile, "utf8"), indexFile);
  if (linksTo(program.body, link))
    throw new Error(`${link} e deja legat din index`);
  const entry: Command = {
    kind: "command",
    step: false,
    emoji: "📄",
    attrs: [
      { key: "paper", value: title },
      { key: "file", value: link },
    ],
  };
  const root = program.body.find(
    (n): n is Command => n.kind === "command" && n.emoji === "📄" && !n.step,
  );
  if (root) root.body = [...(root.body ?? []), entry];
  else program.body.push({ ...entry, blankBefore: true });

  const source = print(program);
  parse(source, indexFile); // validare
  await writeFile(indexFile, source);
  return { entry, indexFile };
}

function linksTo(nodes: Node[], link: string): boolean {
  return nodes.some(
    (n) =>
      n.kind === "command" &&
      (n.attrs?.some((a) => a.key === "file" && a.value === link) ||
        linksTo(n.body ?? [], link)),
  );
}

function findById(nodes: Node[], id: string): Command | undefined {
  for (const node of nodes) {
    if (node.kind !== "command") continue;
    if (getId(node) === id) return node;
    const inner = findById(node.body ?? [], id);
    if (inner) return inner;
  }
  return undefined;
}

import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  getAttributeStrings,
  KnSyntaxError,
  parse,
  type ConceptDecl,
  type PaperDecl,
} from "@genesis/kn-dsl/legacy";
import { Agent } from "./agent.ts";

/**
 * Workspace-ul utilizatorului — dosarul în care rulează `genesis`:
 *
 *   agents/            🧬 agenți (.kn)
 *   habitats/<temă>/   💡 concepte și 📄 papers (.kn)
 */
export interface Workspace {
  root: string;
  agents: Map<string, Agent>;
  habitats: Map<string, Habitat>;
  /** Probleme la încărcare (erori de sintaxă, declarații puse greșit). Nu opresc încărcarea. */
  problems: string[];
}

export function isWorkspace(dir: string): boolean {
  return existsSync(join(dir, "agents")) || existsSync(join(dir, "habitats"));
}

export async function loadWorkspace(root: string): Promise<Workspace> {
  const ws: Workspace = {
    root,
    agents: new Map(),
    habitats: new Map(),
    problems: [],
  };

  for (const file of await findKnFiles(join(root, "agents"))) {
    for (const decl of await parseFile(file, ws)) {
      if (decl.kind === "agent")
        ws.agents.set(decl.name, new Agent(decl, file));
      else
        ws.problems.push(
          `${relative(root, file)}: «${decl.name}» (${decl.kind}) ar trebui să stea într-un habitat`,
        );
    }
  }

  const habitatsDir = join(root, "habitats");
  const entries = existsSync(habitatsDir)
    ? await readdir(habitatsDir, { withFileTypes: true })
    : [];
  for (const entry of entries
    .filter((e) => e.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const habitat = new Habitat(entry.name, join(habitatsDir, entry.name));
    for (const file of await findKnFiles(habitat.dir)) {
      for (const decl of await parseFile(file, ws)) {
        if (decl.kind === "agent")
          ws.agents.set(decl.name, new Agent(decl, file));
        else habitat.add(decl);
      }
    }
    ws.habitats.set(habitat.name, habitat);
  }

  return ws;
}

async function parseFile(file: string, ws: Workspace) {
  const source = await readFile(file, "utf8");
  try {
    return parse(source, relative(ws.root, file)).declarations;
  } catch (err) {
    if (err instanceof KnSyntaxError) {
      ws.problems.push(err.format());
      return [];
    }
    throw err;
  }
}

async function findKnFiles(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && e.name.endsWith(".kn"))
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

// ── Habitat ──────────────────────────────────────────────────────────────

/** Un habitat = o temă: colecție de concepte și white papers, indexată de un glosar. */
export class Habitat {
  readonly name: string;
  readonly dir: string;
  readonly concepts = new Map<string, ConceptDecl>();
  readonly papers = new Map<string, PaperDecl>();
  private cachedGlossary: Glossary | null = null;

  constructor(name: string, dir: string) {
    this.name = name;
    this.dir = dir;
  }

  add(decl: ConceptDecl | PaperDecl): void {
    if (decl.kind === "concept") this.concepts.set(decl.name, decl);
    else this.papers.set(decl.name, decl);
    this.cachedGlossary = null;
  }

  get glossary(): Glossary {
    this.cachedGlossary ??= new Glossary(this.concepts.values());
    return this.cachedGlossary;
  }
}

// ── Glosar ───────────────────────────────────────────────────────────────

/** Normalizează un termen: fără diacritice, litere mici, spații comprimate. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();
}

export interface GlossaryEntry {
  /** Termenul normalizat (id sau alias). */
  term: string;
  /** Forma originală, pentru afișare. */
  label: string;
  conceptId: string;
}

/**
 * Glosarul unui habitat: indexează fiecare concept după id și aliasuri,
 * ca să poată fi recunoscut în textul utilizatorului.
 */
export class Glossary {
  readonly entries: GlossaryEntry[] = [];

  constructor(concepts: Iterable<ConceptDecl>) {
    for (const concept of concepts) {
      for (const label of [
        concept.name,
        ...getAttributeStrings(concept, "aliases"),
      ]) {
        this.entries.push({
          term: normalize(label),
          label,
          conceptId: concept.name,
        });
      }
    }
    // termenii lungi primii, ca „insula krakoa” să fie preferat lui „krakoa”
    this.entries.sort((a, b) => b.term.length - a.term.length);
  }

  /** Id-urile conceptelor menționate în text (fără duplicate, în ordinea găsirii). */
  match(text: string): string[] {
    const haystack = ` ${normalize(text).replace(/[^\p{L}\p{N} ]/gu, " ")} `;
    const found = new Set<string>();
    for (const entry of this.entries) {
      if (haystack.includes(` ${entry.term} `)) found.add(entry.conceptId);
    }
    return [...found];
  }

  mentions(text: string, conceptId: string): boolean {
    return this.match(text).includes(conceptId);
  }
}

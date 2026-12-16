import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { KnSyntaxError, parse } from "@genesis/kn-dsl";
import { Agent } from "./agent.ts";
import { Habitat } from "./habitat.ts";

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

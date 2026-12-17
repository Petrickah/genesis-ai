// Unde lucrează `genesis`: comanda merge din orice dosar. Ordinea:
//   1. `genesis -w <dosar>` (sau `--workspace <dosar>`);
//   2. dosarul curent sau unul dintre părinții lui, dacă are index.kn;
//   3. variabila GENESIS_HOME;
//   4. „acasă”, din ~/.config/genesis/config.json (o alegi cu `genesis home <dosar>`).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isWorkspace } from "@genesis/core";

export interface Located {
  root: string;
  /** De unde s-a ales: pentru mesajul de la pornire. */
  from: "argument" | "dosarul curent" | "GENESIS_HOME" | "acasă";
}

/** Fișierul de configurare (XDG_CONFIG_HOME, dacă e setat). */
export function configFile(env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "genesis", "config.json");
}

/** Workspace-ul „acasă” din configurare, dacă există. */
export function readHome(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const file = configFile(env);
  if (!existsSync(file)) return undefined;
  try {
    const home = (JSON.parse(readFileSync(file, "utf8")) as { home?: unknown })
      .home;
    return typeof home === "string" && home ? home : undefined;
  } catch {
    return undefined;
  }
}

/** Alege workspace-ul „acasă” (îl folosește `genesis` pornit din afara unui workspace). */
export function writeHome(
  dir: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const file = configFile(env);
  mkdirSync(dirname(file), { recursive: true });
  const root = resolve(dir);
  writeFileSync(file, `${JSON.stringify({ home: root }, null, 2)}\n`);
  return root;
}

/** Primul dosar cu index.kn, de la `start` în sus. */
export function findUp(start: string): string | undefined {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    if (isWorkspace(dir)) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

/** Workspace-ul în care pornește consola (sau `undefined`: nu e niciunul). */
export function locate(
  cwd: string,
  explicit: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): Located | undefined {
  if (explicit) return { root: resolve(cwd, explicit), from: "argument" };
  const up = findUp(cwd);
  if (up) return { root: up, from: "dosarul curent" };
  const fromEnv = env.GENESIS_HOME?.trim();
  if (fromEnv) return { root: resolve(fromEnv), from: "GENESIS_HOME" };
  const home = readHome(env);
  if (home) return { root: home, from: "acasă" };
  return undefined;
}

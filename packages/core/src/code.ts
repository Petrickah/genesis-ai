// Codul unui workspace: fișierele `.ts` legate de scheme cu `file:`. O schemă își găsește
// codul după numele ei: `🧱(facet: "Abilitate", file: "reguli.ts")` caută exportul
// `abilitate` (sau `Abilitate`, sau `default`). Exportul e o funcție (ce face nodul, funcția,
// zarul) sau un obiect `{ run, check, text }`, când schema vrea și verificări proprii
// (`check`) ori altă formă în prompt (`text`).
import { readFileSync, statSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Un nume în camelCase, fără diacritice: „Scut Pragmatic” → `scutPragmatic`. */
export function camelName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w, i) =>
      i === 0
        ? w.toLowerCase()
        : w[0]!.toUpperCase() + w.slice(1).toLowerCase(),
    )
    .join("");
}

/** Numele sub care se caută exportul unei scheme: exact, camelCase, apoi `default`. */
export function exportNames(name: string): string[] {
  const camel = camelName(name);
  const exact = /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name) ? [name] : [];
  return [...new Set([...exact, camel, "default"])].filter(Boolean);
}

/** Exporturile unui fișier TypeScript, citite din text (fără să-l ruleze). */
export function scanExports(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(
    /export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([\p{L}_$][\p{L}\p{N}_$]*)/gu,
  ))
    out.add(m[1]!);
  if (/export\s+default\b/.test(text)) out.add("default");
  for (const m of text.matchAll(/export\s*\{([^}]*)\}/g))
    for (const part of m[1]!.split(",")) {
      const name = part
        .trim()
        .split(/\s+as\s+/)
        .at(-1)
        ?.trim();
      if (name) out.add(name);
    }
  return out;
}

/** Exportul găsit, după numele încercate în ordine. */
export function pickExport(
  available: Set<string> | Record<string, unknown>,
  name: string,
): string | undefined {
  const has = (n: string) =>
    available instanceof Set ? available.has(n) : n in available;
  return exportNames(name).find(has);
}

/** Ce poate exporta o schemă: funcția, sau un obiect cu ce face, ce verifică, cum se scrie. */
export interface CodeHooks {
  run?: (...args: unknown[]) => unknown;
  check?: (...args: unknown[]) => unknown;
  text?: (...args: unknown[]) => unknown;
}

export function hooksOf(value: unknown): CodeHooks | undefined {
  if (typeof value === "function") return { run: value as CodeHooks["run"] };
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    const fn = (k: string) =>
      typeof o[k] === "function"
        ? (o[k] as (...args: unknown[]) => unknown)
        : undefined;
    const hooks: CodeHooks = {};
    if (fn("run")) hooks.run = fn("run");
    if (fn("check")) hooks.check = fn("check");
    if (fn("text")) hooks.text = fn("text");
    return Object.keys(hooks).length ? hooks : undefined;
  }
  return undefined;
}

/** Poate runtime-ul curent să încarce `.ts`? (Node 23.6+ cu type stripping.) */
export function canRunTypeScript(): boolean {
  const features = process.features as { typescript?: unknown };
  return !!features.typescript;
}

/** Modulele încărcate, după fișier și momentul ultimei schimbări. */
export class CodeCache {
  private readonly modules = new Map<
    string,
    { mtime: number; mod: Record<string, unknown> }
  >();
  readonly errors = new Map<string, string>();

  /** Încarcă (sau reîncarcă, dacă s-a schimbat) fișierele. */
  async load(files: Iterable<string>): Promise<void> {
    for (const file of files) {
      let mtime: number;
      try {
        mtime = statSync(file).mtimeMs;
      } catch {
        continue; // lipsa fișierului o raportează încărcarea workspace-ului
      }
      if (this.modules.get(file)?.mtime === mtime) continue;
      try {
        const mod = (await import(
          `${pathToFileURL(file).href}?v=${mtime}`
        )) as Record<string, unknown>;
        this.modules.set(file, { mtime, mod });
        this.errors.delete(file);
      } catch (err) {
        this.modules.delete(file);
        this.errors.set(file, (err as Error).message);
      }
    }
  }

  get(file: string): Record<string, unknown> | undefined {
    return this.modules.get(file)?.mod;
  }

  /** Exportul unei scheme din fișierul ei. */
  hooks(file: string, name: string): CodeHooks | undefined {
    const mod = this.get(file);
    if (!mod) return undefined;
    const key = pickExport(mod, name);
    return key ? hooksOf(mod[key]) : undefined;
  }
}

/** Textul unui fișier, pentru verificarea exporturilor (fără să-l ruleze). */
export function readCode(file: string): string | undefined {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}

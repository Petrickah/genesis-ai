// `genesis gather` (docs/kn-dsl.md §6, „Din notițe vechi”): adună notițele răsfirate din
// mai multe surse în habitate, după un plan pe care îl scrie omul (sau îl propune codul).
// Planul e text: `sursă -> destinație`, un rând pe mutare, căi relative la workspace.
// Nu scrie niciodată peste un fișier: unul identic se șterge din sursă, unul diferit rămâne.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rmdir,
  stat,
  unlink,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { ignored } from "./inventory.ts";

export interface GatherRule {
  from: string;
  to: string;
  line: number;
}

export type MoveStatus = "mută" | "identic" | "conflict" | "exclus";

export interface Move {
  from: string;
  to: string;
  status: MoveStatus;
  rule: GatherRule;
}

/** Planul propus și citit din `drafts/_mutare.txt`. */
export const GATHER_PLAN = "_mutare.txt";

/** Fișierele-marcaj care țin un dosar gol în viață (Obsidian, git, macOS). */
const PLACEHOLDERS = new Set(
  [".păstrează", ".gitkeep", ".keep", ".DS_Store"].map((n) =>
    n.normalize("NFC"),
  ),
);

/** „01_THE_CITADEL” → `citadel`, „02_Profiles” → `profiles`, „Genesis Protocol” → `genesis-protocol`. */
export function habitatName(name: string): string {
  return (
    name
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/\.md$/i, "")
      .replace(/^\d+[\s_.)-]*/, "")
      .replace(/^the[\s_-]+/i, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "diverse"
  );
}

/**
 * Planul propus: fiecare dosar de sub o sursă merge în `habitats/<nume>`, iar fișierele
 * de la rădăcina sursei, în `habitats/<numele sursei>`. Dosare cu același nume din surse
 * diferite (01_THE_CITADEL în două vault-uri) ajung în același habitat.
 */
export async function proposePlan(
  sources: string[],
  root: string,
): Promise<string> {
  const lines = [
    "# Planul de mutare pentru `genesis gather`: un rând pe mutare, `sursă -> destinație`,",
    "# căi relative la workspace. Schimbă destinațiile cum vrei; un rând mai specific pus",
    "# înaintea unuia general câștigă (de ex. un subdosar mutat în alt habitat). Rândurile",
    "# cu # în față sunt sărite. Apoi: `genesis gather` arată ce s-ar muta, `--go` mută.",
    "",
  ];
  for (const source of sources) {
    const rel = relative(root, source);
    lines.push(`# ${rel}`);
    const entries = (await readdir(source, { withFileTypes: true }))
      .filter((e) => !e.name.startsWith("."))
      .sort((a, b) => a.name.localeCompare(b.name));
    const files = entries.filter((e) => e.isFile());
    for (const e of entries.filter((e) => e.isDirectory()))
      lines.push(`${join(rel, e.name)} -> habitats/${habitatName(e.name)}`);
    for (const f of files)
      lines.push(
        `${join(rel, f.name)} -> habitats/${habitatName(basename(source))}`,
      );
    lines.push("");
  }
  return lines.join("\n");
}

export function parsePlan(text: string): GatherRule[] {
  const rules: GatherRule[] = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const m = /^(.+?)\s*->\s*(.+)$/.exec(line);
    if (!m)
      throw new Error(`rândul ${i + 1}: lipsește „->” (sursă -> destinație)`);
    rules.push({ from: m[1]!.trim(), to: m[2]!.trim(), line: i + 1 });
  });
  return rules;
}

async function filesUnder(path: string): Promise<string[]> {
  const s = await stat(path);
  if (s.isFile()) return [path];
  const entries = await readdir(path, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .filter(
      // dosarele și fișierele ascunse (.obsidian, .trash, marcaje) rămân pe loc
      (f) =>
        !relative(path, f)
          .split("/")
          .some((part) => part.startsWith(".")),
    )
    .sort();
}

async function sameContent(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([readFile(a), readFile(b)]);
  return (
    x.length === y.length &&
    createHash("sha1").update(x).digest("hex") ===
      createHash("sha1").update(y).digest("hex")
  );
}

/**
 * Ce ar face planul, fără să mute nimic. Fiecare fișier ascultă de primul rând care îl
 * cuprinde; structura de sub sursă se păstrează sub destinație.
 */
export async function planMoves(
  rules: GatherRule[],
  root: string,
  ignore: readonly string[] = [],
): Promise<{ moves: Move[]; missing: GatherRule[] }> {
  const moves: Move[] = [];
  const missing: GatherRule[] = [];
  const claimed = new Set<string>();
  const targets = new Set<string>();
  for (const rule of rules) {
    const from = resolve(root, rule.from);
    if (!existsSync(from)) {
      missing.push(rule);
      continue;
    }
    const isFile = (await stat(from)).isFile();
    for (const file of await filesUnder(from)) {
      if (claimed.has(file)) continue;
      claimed.add(file);
      const to = join(
        resolve(root, rule.to),
        isFile ? basename(file) : relative(from, file),
      );
      const status: MoveStatus = ignored(relative(root, file), ignore)
        ? "exclus"
        : targets.has(to)
          ? "conflict"
          : existsSync(to)
            ? (await sameContent(file, to))
              ? "identic"
              : "conflict"
            : "mută";
      if (status === "mută") targets.add(to);
      moves.push({ from: file, to, status, rule });
    }
  }
  return { moves, missing };
}

/** Mută: „mută” → rename, „identic” → șterge din sursă; apoi curăță dosarele rămase goale. */
export async function applyMoves(moves: Move[], root: string): Promise<number> {
  let done = 0;
  const dirs = new Set<string>();
  for (const m of moves) {
    if (m.status === "mută") {
      await mkdir(dirname(m.to), { recursive: true });
      await rename(m.from, m.to);
    } else if (m.status === "identic") await unlink(m.from);
    else continue;
    done++;
    for (
      let d = dirname(m.from);
      d.startsWith(resolve(root)) && d !== resolve(root);
      d = dirname(d)
    )
      dirs.add(d);
  }
  // cele mai adânci întâi; un dosar cu doar marcaje (.păstrează, .DS_Store) e gol
  for (const d of [...dirs].sort((a, b) => b.length - a.length)) {
    if (!existsSync(d)) continue;
    const left = await readdir(d);
    if (left.every((n) => PLACEHOLDERS.has(n.normalize("NFC")))) {
      for (const n of left) await unlink(join(d, n)).catch(() => {});
      await rmdir(d).catch(() => {});
    }
  }
  return done;
}

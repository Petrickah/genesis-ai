import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import chalk from "chalk";
import {
  applyEdits,
  loadWorkspace,
  type Problem,
  type TextEdit,
} from "@genesis/core";
import { findUp } from "./home.ts";

/** Rezultatul lui `genesis check`: rândurile de afișat și câte erori sunt. */
export interface CheckResult {
  root: string;
  lines: string[];
  errors: number;
  warnings: number;
  hints: number;
  /** Cu `fix`: câte reparații s-au aplicat și în câte fișiere. */
  fixed?: { edits: number; files: number };
}

const MARK = {
  error: chalk.red("eroare"),
  warning: chalk.yellow("avertisment"),
  hint: chalk.dim("sugestie"),
} as const;

/** Un rând: `fișier:linie:col: tip: mesaj` (erorile de sintaxă, cu linia sursă). */
export function formatProblem(p: Problem): string {
  const where = p.file
    ? `${p.file}:${p.line ?? "?"}${p.col ? `:${p.col}` : ""}: `
    : "";
  const [, ...rest] = p.text.split("\n");
  return [`${where}${MARK[p.severity]}: ${p.message}`, ...rest].join("\n");
}

/**
 * Verifică un workspace (sau doar un fișier din el), fără LLM: sintaxa, legăturile,
 * atributele și parametrii, ca la încărcarea din consolă.
 */
export async function check(
  target: string,
  { hints = false, fix = false }: { hints?: boolean; fix?: boolean } = {},
): Promise<CheckResult | undefined> {
  const path = resolve(target);
  if (!existsSync(path)) return undefined;
  const isFile = statSync(path).isFile();
  const root = findUp(isFile ? dirname(path) : path);
  if (!root) return undefined;
  const only = isFile ? relative(root, path) : undefined;
  let ws = await loadWorkspace(root, { code: true });
  let fixed: CheckResult["fixed"];
  if (fix) {
    // o reparație care se suprapune cu alta se aplică la trecerea următoare
    const touched = new Set<string>();
    let edits = 0;
    for (let pass = 0; pass < 5; pass++) {
      const applied = applyFixes(root, ws.issues, only, touched);
      if (!applied) break;
      edits += applied;
      ws = await loadWorkspace(root, { code: true });
    }
    fixed = { edits, files: touched.size };
  }
  const shown = ws.issues.filter(
    (p) =>
      (hints || p.severity !== "hint") &&
      (only === undefined || p.file === only),
  );
  const count = (s: Problem["severity"]) =>
    ws.issues.filter(
      (p) => p.severity === s && (only === undefined || p.file === only),
    ).length;
  return {
    root,
    lines: shown.map(formatProblem),
    errors: count("error"),
    warnings: count("warning"),
    hints: count("hint"),
    ...(fixed && { fixed }),
  };
}

/** Editarea unei probleme: `edit`, sau reparația de alias (`fix`) de la poziția ei. */
function editOf(p: Problem, text: string): Omit<TextEdit, "title"> | undefined {
  if (p.edit) return p.edit;
  if (!p.fix || p.start === undefined) return undefined;
  const end = p.start + p.fix.from.length;
  if (text.slice(p.start, end) !== p.fix.from) return undefined;
  return { start: p.start, end, newText: p.fix.to };
}

/** Aplică reparațiile problemelor, fișier cu fișier; întoarce câte s-au aplicat. */
function applyFixes(
  root: string,
  issues: readonly Problem[],
  only: string | undefined,
  touched: Set<string>,
): number {
  const byFile = new Map<string, Problem[]>();
  for (const p of issues)
    if (p.file && (p.edit || p.fix) && (only === undefined || p.file === only))
      byFile.set(p.file, [...(byFile.get(p.file) ?? []), p]);
  let total = 0;
  for (const [file, problems] of byFile) {
    const abs = join(root, file);
    const text = readFileSync(abs, "utf8");
    const edits = problems
      .map((p) => editOf(p, text))
      .filter((e): e is Omit<TextEdit, "title"> => e !== undefined);
    const { text: out, applied } = applyEdits(text, edits);
    if (!applied || out === text) continue;
    writeFileSync(abs, out);
    touched.add(file);
    total += applied;
  }
  return total;
}

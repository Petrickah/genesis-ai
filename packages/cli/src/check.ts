import { existsSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import chalk from "chalk";
import { loadWorkspace, type Problem } from "@genesis/core";
import { findUp } from "./home.ts";

/** Rezultatul lui `genesis check`: rândurile de afișat și câte erori sunt. */
export interface CheckResult {
  root: string;
  lines: string[];
  errors: number;
  warnings: number;
  hints: number;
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
  { hints = false }: { hints?: boolean } = {},
): Promise<CheckResult | undefined> {
  const path = resolve(target);
  if (!existsSync(path)) return undefined;
  const isFile = statSync(path).isFile();
  const root = findUp(isFile ? dirname(path) : path);
  if (!root) return undefined;
  const ws = await loadWorkspace(root, { code: true });
  const only = isFile ? relative(root, path) : undefined;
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
  };
}

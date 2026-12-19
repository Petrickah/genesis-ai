// `genesis split` și `/split`: scheletul KN al unor notițe .md, fără LLM (core/split.ts).
import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import chalk from "chalk";
import {
  commonPrefix,
  notesIn,
  splitFiles,
  type Workspace,
} from "@genesis/core";

export interface SplitFlags {
  prefix?: string;
  dry?: boolean;
  force?: boolean;
  strip?: boolean;
}

/** Rulează split pe căi (fișiere .md sau dosare) și întoarce rândurile de afișat. */
export async function runSplit(
  paths: string[],
  base: string,
  flags: SplitFlags,
  ws?: Workspace,
): Promise<{ lines: string[]; written: number }> {
  const lines: string[] = [];
  const rel = (p: string) => relative(ws?.root ?? base, p) || p;
  const targets = paths.map((p) => resolve(base, p));
  const missing = targets.filter((p) => !existsSync(p));
  if (missing.length)
    return {
      lines: missing.map((p) => chalk.red(`${rel(p)}: nu există`)),
      written: 0,
    };
  const mds = await notesIn(targets);
  if (!mds.length)
    return { lines: [chalk.dim("Niciun fișier .md aici.")], written: 0 };
  const taken = new Set([
    ...(ws?.entities.keys() ?? []),
    ...(ws?.agents.keys() ?? []),
  ]);
  const prefix = (
    flags.prefix ?? commonPrefix(ws?.entities.keys() ?? [])
  ).toUpperCase();
  const results = await splitFiles(mds, {
    prefix,
    taken,
    ...(ws && { linked: ws.linked }),
    ...(flags.force && { force: true }),
    ...(flags.strip && { strip: true }),
    ...(flags.dry && { dry: true }),
  });
  let written = 0;
  for (const r of results) {
    if (r.skipped) {
      lines.push(chalk.dim(`  – ${rel(r.md)}: ${r.skipped}`));
      continue;
    }
    written++;
    const { concepts, fields, paperId } = r.result!;
    lines.push(
      `  ${flags.dry ? "○" : chalk.green("✓")} ${rel(r.kn!)} ${chalk.dim(`@${paperId}`)}: ${concepts.length} concepte${fields.length ? `, frontmatter → KN (${fields.join(", ")})` : ""}`,
    );
    if (flags.dry && results.length === 1) lines.push("", r.result!.kn);
  }
  const verb = flags.dry ? "s-ar scrie" : "scrise";
  lines.push(
    "",
    `${written} schelete ${verb}, ${results.length - written} sărite. Prefix: ${prefix}.`,
  );
  if (written && !flags.dry)
    lines.push(
      chalk.dim(
        [
          "Mai departe, pentru fiecare .kn:",
          "  1. deschide-l: pune un 📝 de un rând și 🔑 pe conceptele care contează, șterge restul;",
          '  2. leagă-l dintr-un habitat: 📄(paper: "…", file: "cale/x.kn") sau /index add cale/x.kn;',
          "  3. genesis check.",
        ].join("\n"),
      ),
    );
  return { lines, written };
}

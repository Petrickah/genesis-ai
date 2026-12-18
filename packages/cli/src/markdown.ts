// Markdown în terminal, cu chalk: ce scriu modelele în replici (bold, italic, cod,
// titluri, liste, citate, linkuri). Fără dependențe noi și fără o interfață React:
// textul rămâne text, doar marcajele devin stiluri. Fără culori (nu e TTY), marcajele
// dispar și rămâne textul curat.
import defaultChalk, { type ChalkInstance } from "chalk";

/** O replică în markdown, pentru consolă. */
export function renderMarkdown(
  text: string,
  chalk: ChalkInstance = defaultChalk,
): string {
  const out: string[] = [];
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) {
      out.push(chalk.cyan(`  ${line}`));
      continue;
    }
    const heading = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      out.push(chalk.bold.underline(inline(heading[1]!, chalk)));
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push(chalk.dim("─".repeat(24)));
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      out.push(chalk.dim("│ ") + chalk.italic(inline(quote[1]!, chalk)));
      continue;
    }
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (bullet) {
      out.push(`${bullet[1]}• ${inline(bullet[2]!, chalk)}`);
      continue;
    }
    out.push(inline(line, chalk));
  }
  return out.join("\n");
}

/** Marcajele dintr-un rând: `cod`, **bold**, *italic*, [text](url). */
function inline(line: string, chalk: ChalkInstance): string {
  // codul întâi, ca * și _ din el să rămână neatinse
  const parts = line.split(/(`[^`]+`)/);
  return parts
    .map((part) =>
      /^`[^`]+`$/.test(part)
        ? chalk.cyan(part.slice(1, -1))
        : part
            .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, (_, t) => chalk.bold(t))
            .replace(
              /(?<![\p{L}\p{N}_])__(?=\S)(.+?)(?<=\S)__(?![\p{L}\p{N}_])/gu,
              (_, t) => chalk.bold(t),
            )
            .replace(
              /(?<![*\p{L}\p{N}])\*(?=\S)([^*]+?)(?<=\S)\*(?!\*)/gu,
              (_, t) => chalk.italic(t),
            )
            // _x_ doar ca cuvânt întreg: GEN_AGT_CYPHER rămâne cum e
            .replace(
              /(?<![\p{L}\p{N}_])_(?=\S)([^_]+?)(?<=\S)_(?![\p{L}\p{N}_])/gu,
              (_, t) => chalk.italic(t),
            )
            .replace(
              /\[([^\]]+)\]\((https?:[^)\s]+)\)/g,
              (_, t, url) => `${chalk.underline(t)} ${chalk.dim(`(${url})`)}`,
            ),
    )
    .join("");
}

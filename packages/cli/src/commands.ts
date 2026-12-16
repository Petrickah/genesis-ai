import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import chalk from "chalk";
import {
  KnSyntaxError,
  loadGrammar,
  outline,
  parse,
  stripSpans,
} from "@genesis/kn-dsl";
import { getAttributeStrings, legacyGrammar } from "./legacy.ts";
import type { Session } from "./repl.ts";

export interface Command {
  usage: string;
  description: string;
  run(session: Session, args: string[]): Promise<"exit" | void>;
}

const out = (...lines: string[]) => console.log(lines.join("\n"));
const active = (yes: boolean) => (yes ? chalk.green("●") : chalk.dim("○"));

function requireHabitat(session: Session) {
  if (!session.habitat)
    out(
      chalk.yellow("Niciun habitat activ. Creează unul în habitats/<nume>/."),
    );
  return session.habitat;
}

export const commands: Record<string, Command> = {
  help: {
    usage: "/help",
    description: "Lista comenzilor",
    async run() {
      for (const cmd of Object.values(commands)) {
        out(`  ${chalk.cyan(cmd.usage.padEnd(18))} ${cmd.description}`);
      }
      out("", chalk.dim("  Orice alt text este trimis agentului activ."));
    },
  },

  habitats: {
    usage: "/habitats",
    description: "Habitatele (temele) din workspace",
    async run(session) {
      if (session.ws.habitats.size === 0)
        return out(chalk.dim("  (niciun habitat)"));
      for (const h of session.ws.habitats.values()) {
        out(
          `  ${active(h === session.habitat)} ${chalk.bold(h.name)} ${chalk.dim(`💡${h.concepts.size} 📄${h.papers.size}`)}`,
        );
      }
    },
  },

  habitat: {
    usage: "/habitat <nume>",
    description: "Schimbă habitatul activ",
    async run(session, [name]) {
      const habitat = name ? session.ws.habitats.get(name) : undefined;
      if (!habitat)
        return out(chalk.red(`Habitat necunoscut: ${name ?? "(lipsă)"}`));
      session.habitat = habitat;
      out(`Habitat activ: ${chalk.bold(habitat.name)}`);
    },
  },

  agents: {
    usage: "/agents",
    description: "Agenții din workspace",
    async run(session) {
      if (session.ws.agents.size === 0)
        return out(chalk.dim("  (niciun agent)"));
      for (const a of session.ws.agents.values()) {
        out(
          `  ${active(a === session.agent)} 🧬 ${chalk.bold(a.name)} ${chalk.dim(`${a.role} · ${a.model(session.defaultModel)}`)}`,
        );
      }
    },
  },

  agent: {
    usage: "/agent <nume>",
    description: "Schimbă agentul activ",
    async run(session, [name]) {
      const agent = name ? session.ws.agents.get(name) : undefined;
      if (!agent)
        return out(chalk.red(`Agent necunoscut: ${name ?? "(lipsă)"}`));
      session.agent = agent;
      out(`Agent activ: 🧬 ${chalk.bold(agent.name)}`);
    },
  },

  concepts: {
    usage: "/concepts",
    description: "Conceptele habitatului activ",
    async run(session) {
      const habitat = requireHabitat(session);
      if (!habitat) return;
      for (const c of habitat.concepts.values()) {
        const tags = getAttributeStrings(c, "tags")
          .map((t) => `#${t}`)
          .join(" ");
        out(
          `  💡 ${chalk.bold(c.name)} ${chalk.dim(tags)}`,
          chalk.dim(`     ${c.text.replace(/\s+/g, " ")}`),
        );
      }
    },
  },

  papers: {
    usage: "/papers",
    description: "White papers din habitatul activ",
    async run(session) {
      const habitat = requireHabitat(session);
      if (!habitat) return;
      for (const p of habitat.papers.values()) {
        const title = getAttributeStrings(p, "title")[0] ?? p.name;
        const refs = getAttributeStrings(p, "concepts")
          .map((c) => `💡${c}`)
          .join(" ");
        out(
          `  📄 ${chalk.bold(title)} ${chalk.dim(`(${p.name})`)}`,
          `     ${refs}`,
        );
      }
    },
  },

  glossary: {
    usage: "/glossary",
    description: "Glosarul habitatului activ",
    async run(session) {
      const habitat = requireHabitat(session);
      if (!habitat) return;
      const entries = [...habitat.glossary.entries].sort((a, b) =>
        a.term.localeCompare(b.term),
      );
      for (const e of entries)
        out(`  ${e.label.padEnd(22)} ${chalk.dim("→")} 💡${e.conceptId}`);
    },
  },

  parse: {
    usage: "/parse <fișier> [json]",
    description: "Parsează un .kn (v0.2): arborele, sau forma JSON",
    async run(_session, [path, format]) {
      if (!path) return out(chalk.red("Folosire: /parse <fișier.kn> [json]"));
      try {
        const source = await readFile(resolve(path), "utf8");
        const program = parse(source, path);
        out(
          format === "json"
            ? JSON.stringify(stripSpans(program), null, 2)
            : outline(program),
        );
      } catch (err) {
        out(
          chalk.red(err instanceof KnSyntaxError ? err.format() : String(err)),
        );
      }
    },
  },

  trace: {
    usage: "/trace",
    description: "Arată/ascunde execuția behavior tree-ului",
    async run(session) {
      session.showTrace = !session.showTrace;
      out(`Trace: ${session.showTrace ? "pornit" : "oprit"}`);
    },
  },

  reload: {
    usage: "/reload",
    description: "Reîncarcă gramatica KN-DSL și fișierele .kn",
    async run(session) {
      try {
        loadGrammar();
        legacyGrammar();
      } catch (err) {
        out(chalk.red(err instanceof Error ? err.message : String(err)));
        out(chalk.yellow("Gramatica veche rămâne activă."));
      }
      await session.reload();
      reportProblems(session);
      out(
        `Reîncărcat: ${session.ws.agents.size} agenți, ${session.ws.habitats.size} habitate.`,
      );
    },
  },

  exit: {
    usage: "/exit",
    description: "Ieșire",
    async run() {
      return "exit";
    },
  },
};

export function reportProblems(session: Session): void {
  for (const problem of session.ws.problems) out(chalk.yellow(`⚠ ${problem}`));
}

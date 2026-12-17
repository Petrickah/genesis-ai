import { readFile } from "node:fs/promises";
import { basename, relative, resolve } from "node:path";
import chalk from "chalk";
import {
  KnSyntaxError,
  loadGrammar,
  outline,
  parse,
  printNode,
  stripSpans,
} from "@genesis/kn-dsl";
import {
  frontmatterToEntry,
  indexNote,
  keysOf,
  listSessions,
  loadSession,
  parseFrontmatter,
  sessionFile,
  compileSession,
  writeScene,
  titleOf,
} from "@genesis/core";
import { showResult, type Session } from "./repl.ts";

export interface Command {
  usage: string;
  description: string;
  run(session: Session, args: string[]): Promise<"exit" | void>;
}

const out = (...lines: string[]) => console.log(lines.join("\n"));
const active = (yes: boolean) => (yes ? chalk.green("●") : chalk.dim("○"));
const errorText = (err: unknown) =>
  err instanceof KnSyntaxError
    ? err.format()
    : err instanceof Error
      ? err.message
      : String(err);

function requireHabitat(session: Session) {
  if (!session.habitat)
    out(
      chalk.yellow("Niciun habitat activ. Leagă un 📄 cu propriul index.kn."),
    );
  return session.habitat;
}

export const commands: Record<string, Command> = {
  help: {
    usage: "/help",
    description: "Lista comenzilor",
    async run() {
      for (const cmd of Object.values(commands)) {
        out(`  ${chalk.cyan(cmd.usage.padEnd(24))} ${cmd.description}`);
      }
      out(
        "",
        chalk.dim(
          "  Orice alt text e trimis agentului activ (evenimentul INPUT).",
        ),
      );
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
          `  ${active(h === session.habitat)} 📄 ${chalk.bold(h.name)} ${chalk.dim(`@${h.id} · ${h.entries.length} intrări · ${session.ws.rel(h.file)}`)}`,
        );
      }
    },
  },

  habitat: {
    usage: "/habitat <nume|@id>",
    description: "Schimbă habitatul activ",
    async run(session, [name]) {
      const habitat = name ? session.ws.findHabitat(name) : undefined;
      if (!habitat)
        return out(chalk.red(`Habitat necunoscut: ${name ?? "(lipsă)"}`));
      session.setHabitat(habitat);
      out(`Habitat activ: 📄 ${chalk.bold(habitat.name)}`);
    },
  },

  agents: {
    usage: "/agents",
    description: "Agenții din workspace",
    async run(session) {
      if (session.ws.agents.size === 0)
        return out(chalk.dim("  (niciun agent)"));
      for (const a of session.ws.agents.values()) {
        const events = a.events(session.ws);
        const info = [
          a.id ? `@${a.id}` : null,
          a.model ?? null,
          events.length ? `reacționează la: ${events.join(", ")}` : null,
          session.ws.rel(a.file),
        ].filter(Boolean);
        out(
          `  ${active(a === session.agent)} 👤 ${chalk.bold(a.name)} ${chalk.dim(info.join(" · "))}`,
        );
      }
    },
  },

  agent: {
    usage: "/agent <nume|@id>",
    description: "Schimbă agentul activ",
    async run(session, [name]) {
      const agent = name ? session.ws.findAgent(name) : undefined;
      if (!agent)
        return out(chalk.red(`Agent necunoscut: ${name ?? "(lipsă)"}`));
      session.agent = agent;
      out(`Agent activ: 👤 ${chalk.bold(agent.name)}`);
    },
  },

  entries: {
    usage: "/entries",
    description: "Intrările habitatului activ",
    async run(session) {
      const habitat = requireHabitat(session);
      if (!habitat) return;
      if (!habitat.entries.length) return out(chalk.dim("  (nicio intrare)"));
      for (const e of habitat.entries) {
        const keys = keysOf(e.cmd);
        const file = e.contentFile
          ? chalk.dim(` → ${session.ws.rel(e.contentFile)}`)
          : "";
        out(
          `  ${e.cmd.emoji} ${chalk.bold(titleOf(e.cmd))} ${chalk.dim(`@${e.id}`)}${file}`,
          ...(keys.length ? [chalk.dim(`     🔑 ${keys.join(", ")}`)] : []),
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
        out(`  ${e.label.padEnd(28)} ${chalk.dim("→")} @${e.id}`);
    },
  },

  run: {
    usage: "/run <@id|nume>",
    description:
      "Rulează o scenă (📄), un fragment sau un agent, de la starea inițială",
    async run(session, [name]) {
      if (!name) return out(chalk.red("Folosire: /run <@id|nume>"));
      const target = session.ws.findAgent(name) ?? session.ws.findEntity(name);
      if (!target) return out(chalk.red(`Nu găsesc «${name}»`));
      // starea de la început, dar jurnalul sesiunii rămâne (și intră în el scena)
      session.runtime.reset({ keepSession: true });
      const result = await session.runtime.run(target);
      showResult(session, result);
      if (!result.messages.length)
        out(
          chalk.dim(`(nimeni n-a spus nimic — ${result.status}; vezi /trace)`),
        );
    },
  },

  state: {
    usage: "/state",
    description: "Variabilele 📌 din runtime",
    async run(session) {
      const { state } = session.runtime;
      if (state.size === 0) return out(chalk.dim("  (nicio variabilă)"));
      for (const [owner, vars] of state) {
        out(`  @${chalk.bold(owner)}`);
        for (const [key, value] of vars)
          out(`     ${key} ${chalk.dim("=")} ${JSON.stringify(value)}`);
      }
    },
  },

  journal: {
    usage: "/journal [n]",
    description:
      "Ce s-a întâmplat în sesiune (ultimele n intrări, implicit 20), pe capitole",
    async run(session, args) {
      const { journal, chapters } = session.runtime;
      if (!journal.length) return out(chalk.dim("  (jurnalul e gol)"));
      const n = Number(args[0]) || 20;
      let where = "";
      let chapter = -1;
      for (const j of journal.slice(-n)) {
        if ((j.chapter ?? 0) !== chapter) {
          chapter = j.chapter ?? 0;
          out(chalk.magenta(`  § ${chapters[chapter]?.title ?? ""}`));
          where = "";
        }
        if (j.where !== where) out(chalk.bold(`  ${(where = j.where)}`));
        out(`     ${j.text}`);
      }
    },
  },

  chapter: {
    usage: "/chapter [titlu]",
    description:
      "Începe un capitol nou în sesiune (fără titlu: capitolele); agenții văd de aproape doar capitolul curent",
    async run(session, args) {
      const title = args.join(" ").trim();
      const rt = session.runtime;
      if (!title) {
        rt.chapters.forEach((c, i) => {
          const current = i === rt.chapter;
          const count = rt.chapterJournal(i).length;
          out(
            `  ${current ? chalk.magenta("§") : " "} ${current ? chalk.bold(c.title) : c.title}` +
              chalk.dim(
                ` (${count} intrări${c.summary ? ", cu rezumat" : ""})`,
              ),
          );
        });
        return;
      }
      const before = rt.chapters.length;
      rt.newChapter(title);
      out(
        rt.chapters.length > before
          ? `Capitol nou: ${chalk.bold(title)}`
          : `Capitolul curent se numește acum ${chalk.bold(title)}`,
      );
    },
  },

  session: {
    usage: "/session [save [nume] | load <nume> | scene [capitol|subiect]]",
    description:
      "Salvează sesiunea în sessions/, reia una (într-un capitol nou) sau compilează capitolul curent într-o scenă; cu un titlu de capitol sau un subiect, pe acela (fără argumente: lista)",
    async run(session, args) {
      const [action, ...rest] = args;
      const name = rest.join(" ").trim() || undefined;
      if (action === "save") {
        const { file, summary } = await session.save(name);
        if (summary) out(chalk.dim(summary.replace(/^/gm, "  ")));
        return out(
          `Sesiune salvată: ${chalk.bold(session.ws.rel(file))} ` +
            chalk.dim(`(${session.runtime.journal.length} intrări în jurnal)`),
        );
      }
      if (action === "load") {
        if (!name) return out(chalk.yellow("Folosire: /session load <nume>"));
        const file = sessionFile(session.ws, name);
        const restored = await loadSession(session.ws, session.runtime, file);
        session.saved(basename(file, ".kn"));
        const habitat = restored.habitat
          ? session.ws.habitats.get(restored.habitat)
          : undefined;
        if (habitat) session.setHabitat(habitat);
        const agent = restored.agent
          ? session.ws.agents.get(restored.agent)
          : undefined;
        if (agent) session.agent = agent;
        for (const p of restored.problems) out(chalk.yellow(`  ⚠ ${p}`));
        // revenirea într-o sesiune începe un capitol: ce urmează nu se amestecă cu ce a fost
        const chapter = session.resumeChapter();
        out(
          `Sesiune reluată: ${chalk.bold(restored.title)} ` +
            chalk.dim(
              `(${session.runtime.journal.length} intrări în jurnal, ${restored.chapters.length} ${restored.chapters.length === 1 ? "capitol" : "capitole"}; /journal le arată)`,
            ),
        );
        return out(
          `Capitol nou: ${chalk.bold(chapter)} ` +
            chalk.dim("(/chapter <titlu> îl redenumește)"),
        );
      }
      if (action === "scene") {
        if (!session.runtime.journal.length)
          return out(chalk.yellow("Sesiunea e goală: nimic de compilat."));
        out(
          chalk.dim(
            name
              ? `  LLM-ul alege momentele despre „${name}”…`
              : "  LLM-ul alege momentele importante…",
          ),
        );
        const spec = await compileSession(
          session.ws,
          session.runtime,
          session.llm,
          session.defaultModel,
          name,
        );
        const { file: saved } = await session.save();
        const { file, id } = await writeScene(
          session.ws,
          spec,
          basename(saved, ".kn"),
        );
        // scena intră în workspace, iar sesiunea continuă de unde era
        for (const p of await session.reload()) out(chalk.yellow(`  ⚠ ${p}`));
        session.saved(basename(saved, ".kn"));
        reportProblems(session);
        return out(
          `Scenă: ${chalk.bold(session.ws.rel(file))} ` +
            chalk.dim(
              `(${spec.beats.length} momente; /run @${id}; sesiunea e salvată în ${session.ws.rel(saved)})`,
            ),
        );
      }
      if (action)
        return out(
          chalk.yellow(
            "Folosire: /session [save [nume] | load <nume> | scene [capitol|subiect]]",
          ),
        );
      const names = await listSessions(session.ws);
      if (!names.length)
        return out(
          chalk.dim("  (nicio sesiune salvată; /session save [nume])"),
        );
      for (const n of names) out(`  ${n}`);
    },
  },

  trace: {
    usage: "/trace",
    description: "Arată/ascunde drumul prin behavior tree",
    async run(session) {
      session.showTrace = !session.showTrace;
      out(`Trace: ${session.showTrace ? "pornit" : "oprit"}`);
    },
  },

  prompt: {
    usage: "/prompt",
    description: "Ce s-a trimis la LLM ultima dată",
    async run(session) {
      if (!session.lastPrompts.length)
        return out(chalk.dim("  (niciun apel la LLM până acum)"));
      for (const p of session.lastPrompts) {
        out(
          chalk.cyan(
            `── 👤 ${p.agent} · ${p.model}${p.temperature === undefined ? "" : ` · t=${p.temperature}`}`,
          ),
        );
        for (const m of p.messages)
          out(chalk.dim(`[${m.role}]`), m.content, "");
      }
    },
  },

  index: {
    usage: "/index [add <fișier.md>]",
    description:
      "Fișierele nelegate; add = indexează un .md în habitatul activ",
    async run(session, [sub, path]) {
      if (sub === "add") {
        const habitat = requireHabitat(session);
        if (!habitat) return;
        if (!path) return out(chalk.red("Folosire: /index add <fișier.md>"));
        const file = resolve(session.ws.root, path);
        const { entry, indexFile } = await indexNote(
          habitat.file,
          habitat.id,
          file,
        );
        out(
          chalk.green(`Adăugat în ${session.ws.rel(indexFile)}:`),
          printNode(entry, "    "),
        );
        for (const p of await session.reload()) out(chalk.yellow(`  ⚠ ${p}`));
        return;
      }
      const files = await session.ws.unlinkedFiles();
      if (!files.length)
        return out(chalk.dim("  Toate fișierele sunt legate."));
      out(chalk.dim(`  ${files.length} fișiere nelegate de index.kn:`));
      for (const file of files.slice(0, 30)) {
        out(`  ${session.ws.rel(file)}`);
        if (!file.endsWith(".md")) continue;
        const { data } = parseFrontmatter(await readFile(file, "utf8"));
        try {
          const entry = frontmatterToEntry(
            data,
            session.habitat
              ? relative(resolve(session.habitat.file, ".."), file)
              : undefined,
          );
          out(chalk.dim(printNode(entry, "      ")));
        } catch {
          // fără frontmatter complet: doar îl listăm
        }
      }
      if (files.length > 30) out(chalk.dim(`  … și încă ${files.length - 30}`));
      out(
        chalk.dim(
          "  Un .md cu frontmatter (concept/fragment, id, keys, summary) se adaugă cu /index add <fișier>.",
        ),
      );
    },
  },

  parse: {
    usage: "/parse <fișier> [json]",
    description: "Parsează un .kn: arborele, sau forma JSON",
    async run(session, [path, format]) {
      if (!path) return out(chalk.red("Folosire: /parse <fișier.kn> [json]"));
      try {
        // față de workspace: consola poate porni din alt dosar
        const source = await readFile(resolve(session.ws.root, path), "utf8");
        const program = parse(source, path);
        out(
          format === "json"
            ? JSON.stringify(stripSpans(program), null, 2)
            : outline(program),
        );
      } catch (err) {
        out(chalk.red(errorText(err)));
      }
    },
  },

  reload: {
    usage: "/reload",
    description: "Reîncarcă gramatica KN-DSL și workspace-ul",
    async run(session) {
      try {
        loadGrammar();
      } catch (err) {
        out(chalk.red(errorText(err)));
        out(chalk.yellow("Gramatica veche rămâne activă."));
      }
      const lost = await session.reload();
      reportProblems(session);
      for (const p of lost) out(chalk.yellow(`  ⚠ ${p}`));
      out(
        `Reîncărcat: ${session.ws.agents.size} agenți, ${session.ws.habitats.size} habitate, ${session.ws.entities.size} intrări.`,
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

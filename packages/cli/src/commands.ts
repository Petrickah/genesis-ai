import { existsSync, statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import chalk from "chalk";
import {
  KnSyntaxError,
  loadGrammar,
  outline,
  parse,
  printNode,
  stripSpans,
  type Attribute,
} from "@genesis/kn-dsl";
import {
  explain,
  programs,
  frontmatterToEntry,
  indexNote,
  INDEX_FILE,
  linkKnFile,
  keysOf,
  listSessions,
  loadWorkspace,
  loadSession,
  parseFrontmatter,
  sessionFile,
  compileSession,
  writeScene,
  titleOf,
  markdownFiles,
  mergeDraft,
  MERGE_MARK,
  acceptMemoryDrafts,
  deleteMemory,
  listMemoryDrafts,
  openMemory,
  rejectMemoryDrafts,
  renameMemory,
  searchMemory,
  triage,
  houseOf,
  parseSubjectReport,
  commonTagsOf,
  writeSubject,
  type SubjectReport,
  DRAFTS_DIR,
  type PromptRecord,
  type UsageMeter,
  writeWorkspaceTypes,
} from "@genesis/core";
import { listSongs, play, stop } from "./player.ts";
import { showResult, type Session } from "./repl.ts";
import { runSplit } from "./split.ts";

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

/** Habitatul în al cărui dosar stă un fișier: cel cu dosarul cel mai adânc. */
function habitatOf(session: Session, file: string) {
  return [...session.ws.habitats.values()]
    .filter((h) => {
      const dir = resolve(h.file, "..");
      return file.startsWith(dir + "/") && dir !== session.ws.root;
    })
    .sort((a, b) => b.file.length - a.file.length)[0];
}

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

  joc: {
    usage: "/joc [nume|@id|-]",
    description:
      "Cine scrie acum: un jucător (👤(player: ...)), a cărui fișă e @PLAYER; fără nume, lista; „-” = utilizatorul, fără fișă",
    async run(session, [name]) {
      const players = [...session.ws.players.values()];
      if (!name) {
        if (!players.length)
          return out(
            chalk.dim(
              '  (niciun jucător: adaugă 👤(player: "Nume", id: @...) în workspace)',
            ),
          );
        for (const p of players)
          out(
            `  ${p.id === session.runtime.player ? chalk.green("›") : " "} 🎮 ${chalk.bold(p.name)} ${chalk.dim(`@${p.id}`)}`,
          );
        return;
      }
      if (name === "-") {
        session.runtime.setPlayer(undefined);
        return out("Scrie utilizatorul (fără fișă de jucător).");
      }
      const player = session.ws.findPlayer(name);
      if (!player) return out(chalk.red(`Jucător necunoscut: ${name}`));
      session.runtime.setPlayer(player.id);
      out(`Scrie: 🎮 ${chalk.bold(player.name)} (@PLAYER = @${player.id})`);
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
          ? chalk.dim(
              ` → ${session.ws.rel(e.contentFile)}${e.contentSection ? `#${e.contentSection}` : ""}`,
            )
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
    usage: "/run <@id|nume>[(arg: valoare)] [text]",
    description:
      "Rulează o scenă (📄), un fragment sau un agent, de la starea inițială; textul de după e @INPUT (de exemplu, o cale pentru Protocolul Carver); argumentele merg la parametrii 📥 ai scenei: /run @SCENA(song: true)",
    async run(session, words) {
      const call = splitRunArgs(words.join(" "));
      if (typeof call === "string") return out(chalk.red(call));
      const { name, args, text } = call;
      if (!name)
        return out(
          chalk.red("Folosire: /run <@id|nume>[(arg: valoare)] [text]"),
        );
      const target = session.ws.findAgent(name) ?? session.ws.findEntity(name);
      if (!target) return out(chalk.red(`Nu găsesc «${name}»`));
      // starea de la început, dar jurnalul sesiunii rămâne (și intră în el scena)
      session.runtime.reset({ keepSession: true });
      const result = await session.runtime.run(target, text, args);
      await showResult(session, result);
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
      showPrompts(session.lastPrompts);
    },
  },

  cost: {
    usage: "/cost [reset]",
    description:
      "Ce a consumat sesiunea: apeluri, tokeni și cost, pe scop (agent, triere, bilet…) și model",
    async run(session, args) {
      const providers = [
        ...new Set([session.llm, session.matcher, session.composer]),
      ].filter((p) => p?.usage) as { name: string; usage: UsageMeter }[];
      if (!providers.length)
        return out(chalk.dim("  Providerul nu ține socoteala."));
      if (args[0] === "reset") {
        for (const p of providers) p.usage.reset();
        return out(chalk.dim("  Socoteala pornește de acum."));
      }
      for (const p of providers) showCost(p.name, p.usage);
    },
  },

  music: {
    usage: "/music [n|stop]",
    description:
      "Cântecele din music/ (cele mai noi întâi); /music 1 îl cântă pe primul, /music stop oprește playerul",
    async run(session, [arg]) {
      if (arg === "stop")
        return out(chalk.dim(stop() ? "  Oprit." : "  Nu cântă nimic."));
      const songs = await listSongs(session.ws.root);
      if (!songs.length)
        return out(
          chalk.dim(
            `  Niciun cântec încă. Un 💬(format: "song") le scrie; modelul: ${session.composer?.model ?? "niciunul (fără OPENROUTER_API_KEY sau cu GENESIS_MUSIC=off)"}.`,
          ),
        );
      if (arg) {
        const n = Number(arg);
        const file = Number.isInteger(n) && n >= 1 ? songs[n - 1] : undefined;
        if (!file)
          return out(chalk.red(`Nu am cântecul ${arg} (1–${songs.length}).`));
        const player = play(file, (m) => out(chalk.yellow(`  ${m}`)));
        return out(
          chalk.dim(
            player
              ? `  🎧 ${session.ws.rel(file)} · cântă cu ${player[0]}`
              : "  GENESIS_PLAYER=off: setează un player ca să-l asculți.",
          ),
        );
      }
      songs
        .slice(0, 20)
        .forEach((file, i) =>
          out(
            `  ${chalk.cyan(String(i + 1).padStart(2))}  ${session.ws.rel(file)}`,
          ),
        );
    },
  },

  card: {
    usage:
      "/card <fișier.md|dosar>… [--to <dosar>] | /card merge <ciornă.kn|dosar>…",
    description:
      "Triază notițe vechi: ce e agent, concept sau protocol, ce e balast; din rândurile păstrate scrie ciorne .kn în drafts/ (pentru ce există deja: doar ce lipsește). O fișă „Subject Report” se disecă fără LLM, direct în agent (--to: unde se scriu). merge = pune completările în fișele existente",
    async run(session, args) {
      if (!args.length)
        return out(chalk.red("Folosire: /card <fișier.md|dosar>…"));
      if (args[0] === "merge") return mergeDrafts(session, args.slice(1));
      // --to <dosar>: unde se scriu agenții din fișele „Subject Report” (implicit drafts/)
      const to = args.indexOf("--to");
      const target =
        to >= 0 && args[to + 1]
          ? resolve(session.ws.root, args[to + 1]!)
          : join(session.ws.root, DRAFTS_DIR);
      if (to >= 0) args = [...args.slice(0, to), ...args.slice(to + 2)];
      // o cale cu spații vine în mai multe bucăți: întâi încerc totul ca o cale
      const whole = resolve(
        session.ws.root,
        args.join(" ").replace(/^["']|["']$/g, ""),
      );
      const paths = existsSync(whole)
        ? [whole]
        : args.map((a) => resolve(session.ws.root, a));
      const files: string[] = [];
      for (const path of paths) {
        if (!existsSync(path))
          return out(chalk.red(`Nu există ${session.ws.rel(path)}`));
        if (statSync(path).isDirectory())
          files.push(...(await markdownFiles(path)));
        else files.push(path);
      }
      if (!files.length) return out(chalk.yellow("  Niciun fișier .md."));
      // fișele „Subject Report”: disecate fără LLM, câte un agent
      const subjects: string[] = [];
      const reports: { file: string; report: SubjectReport }[] = [];
      for (const file of files) {
        const report = parseSubjectReport(await readFile(file, "utf8"));
        if (report) reports.push({ file, report });
      }
      const house = houseOf(session.ws);
      const common = commonTagsOf(reports.map((r) => r.report));
      for (const { file, report } of reports) {
        subjects.push(file);
        const from = relative(session.ws.root, file);
        const r = await writeSubject(
          session.ws,
          report,
          from,
          target,
          house,
          common,
        );
        out(
          r.existing
            ? chalk.dim(`  există: ${r.name} (@${r.id}, ${r.existing})`)
            : `  ${chalk.green("agent")} ${chalk.bold(session.ws.rel(r.file!))} ` +
                chalk.dim(`(${r.name}, @${r.id}; fără LLM)`),
        );
      }
      if (subjects.length) {
        files.splice(
          0,
          files.length,
          ...files.filter((f) => !subjects.includes(f)),
        );
        out(
          chalk.dim(
            `  ${subjects.length} fișe „Subject Report” disecate fără LLM. Verifică-le cu /explică și /dry${target.startsWith(join(session.ws.root, DRAFTS_DIR)) ? "; mută-le apoi lângă ceilalți agenți (sau rulează cu --to <dosar>)" : ""}.`,
          ),
        );
        if (!files.length) return;
      }
      out(
        chalk.dim(
          `  ${files.length} ${files.length === 1 ? "fișier" : "fișiere"}: trierea (un apel pe fișier), apoi o ciornă pe subiect…`,
        ),
      );
      const kinds = {
        agent: "agent",
        concept: "concept",
        protocol: "protocol",
      };
      const {
        files: triaged,
        drafts,
        mentioned,
        report,
      } = await triage(session.ws, files, session.llm, session.defaultModel, {
        progress: (e) => {
          if (e.step === "triage") {
            const r = e.result;
            const what = r.error
              ? chalk.red(`⚠ ${r.error}`)
              : r.items.length
                ? r.items.map((i) => `${i.name} (${kinds[i.kind]})`).join(", ")
                : chalk.dim("numai balast");
            out(
              chalk.dim(`  [${e.done}/${e.total}] `) +
                `${r.file} ` +
                chalk.dim(`${r.kept}/${r.total} rânduri → `) +
                what,
            );
          } else {
            const d = e.result;
            out(
              d.error
                ? chalk.red(`  ⚠ ${d.subject.name}: ${d.error}`)
                : !d.file
                  ? chalk.dim(`  nimic nou: ${d.existing} (@${d.id})`)
                  : `  ${chalk.green(d.existing ? "completare" : "ciornă")} ${chalk.bold(session.ws.rel(d.file))} ` +
                    chalk.dim(`(${kinds[d.subject.kind]}, @${d.id})`),
            );
          }
        },
      });
      if (mentioned.length)
        out(
          chalk.dim(
            `  Pomenite într-un singur rând, fără ciornă: ${mentioned.map((m) => m.name).join(", ")}`,
          ),
        );
      const total = triaged.reduce((n, f) => n + f.total, 0);
      const kept = triaged.reduce((n, f) => n + f.kept, 0);
      out(
        `\n${drafts.filter((d) => !d.error).length} ciorne din ${triaged.length} fișiere; ` +
          `păstrate ${kept} din ${total} rânduri.`,
        chalk.dim(`\n  Raportul: ${session.ws.rel(report)}`),
        chalk.dim(
          "\n  Completările: șterge ce nu vrei, apoi /card merge drafts.\n  Subiectele noi: agenții în agents/, conceptele într-un habitat + /index add. Verifică cu /dry.",
        ),
      );
    },
  },

  amintiri: {
    usage:
      "/amintiri [caută <text> | propune | accept <slug…|toate> | respinge <slug…|toate> | redenumește <vechi> <nou> | șterge <slug>]",
    description:
      "Memoria pe termen lung (habitatul cu memorie: true): ciornele propuse la salvarea sesiunii, căutarea după sens și întreținerea amintirilor",
    run: memoryCommand,
  },

  memorie: {
    usage: "/memorie …",
    description: "La fel ca /amintiri",
    run: (session, args) => memoryCommand(session, args),
  },

  programe: {
    usage: "/programe",
    description:
      "Tot ce rulează (are pași ➡️): mesele, ședința, protocoalele, fragmentele, agenții cu program propriu, și de unde e chemat fiecare (fișierele .kn citite din nou)",
    async run(session) {
      const ws = await loadWorkspace(session.ws.root);
      const lines = programs(ws);
      if (!lines.length) return out(chalk.dim("  (niciun program)"));
      for (const line of lines)
        out(line.startsWith(" ") ? chalk.dim(line) : line);
    },
  },

  explica: {
    usage: "/explică <nume|@id>",
    description:
      "Cum e alcătuit un agent, fără să ruleze nimic: ce are din fișă și ce din template, ce a înlocuit, ce ignoră moștenirea, la ce se trezește (cu ramurile) și ce face /run (fișierele .kn citite din nou)",
    async run(session, args) {
      const query = args.join(" ");
      if (!query) return out(chalk.red("Folosire: /explică <nume|@id>"));
      const ws = await loadWorkspace(session.ws.root);
      const lines = explain(ws, query);
      if (!lines) return out(chalk.red(`Nu găsesc «${query}»`));
      const [head, ...rest] = lines;
      out(chalk.bold(head!));
      for (const line of rest)
        out(
          /^\S/.test(line)
            ? chalk.bold(line)
            : line.includes("⚠")
              ? chalk.yellow(line)
              : line.replace(/( {3}(?:←|\().*)$/, (m) => chalk.dim(m)),
        );
      for (const p of ws.problems) out(chalk.yellow(`⚠ ${p}`));
    },
  },

  dry: {
    usage: "/dry <mesaj> | /dry run <@id>",
    description:
      "Simulează, fără LLM (doar trierea ≈ e reală): ce ramură rulează, ce prompt primește fiecare agent, ce stare s-ar schimba (fișierele .kn citite din nou; sesiunea nu se schimbă)",
    async run(session, args) {
      const [first, target] = args;
      if (!first)
        return out(chalk.red("Folosire: /dry <mesaj> sau /dry run <@id>"));
      const run = first === "run";
      if (run && !target) return out(chalk.red("Folosire: /dry run <@id>"));
      const text = args.join(" ");
      let who = "";
      const { result, problems } = await session.simulate(async (ws, rt) => {
        if (run) {
          const found = ws.findAgent(target!) ?? ws.findEntity(target!);
          if (!found) throw new Error(`Nu găsesc «${target}»`);
          who = target!;
          rt.reset({ keepSession: true });
          return rt.run(found);
        }
        // ca în consolă: „Kurt: …” (un jucător), „@agent …” sau „Nume, …”
        const spoken = ws.spokenBy(text);
        if (spoken) rt.setPlayer(spoken.player.id);
        const said = spoken?.text ?? text;
        const addressed = ws.addressed(said);
        const agent =
          addressed?.agent ??
          (session.agent && ws.agents.get(session.agent.key));
        if (!agent) throw new Error("niciun agent activ");
        who = agent.name;
        return rt.input(agent, addressed?.text ?? said);
      });
      out(
        chalk.magenta(
          `── Simulare: ${run ? `/run ${who}` : `→ ${who}`} (replicile nu apelează LLM-ul; sesiunea rămâne neschimbată)`,
        ),
      );
      for (const p of problems) out(chalk.yellow(`⚠ ${p}`));
      out(chalk.bold("\nDrumul prin arbore:"));
      out(chalk.dim(result.trace.join("\n") || "  (nimic)"));
      const changes = result.beats.filter((b) => b.kind !== "line");
      if (changes.length) {
        out(chalk.bold("\nCe s-ar schimba:"));
        for (const b of changes)
          out(
            b.kind === "state"
              ? `  📌 ${b.owner}: ${b.key} = ${String(b.value)}`
              : b.kind === "event"
                ? `  📡 ${b.event}`
                : "",
          );
      }
      out(chalk.bold("\nCine ar vorbi:"));
      if (!result.messages.length) out(chalk.dim("  (nimeni)"));
      for (const m of result.messages)
        out(
          `  ${m.from} → ${m.to}${m.type ? ` (${m.type})` : ""}: ${m.generated ? chalk.dim("[generat de LLM]") : m.text}`,
        );
      if (result.prompts.length) {
        out(chalk.bold(`\nPrompturile (${result.prompts.length}):`));
        showPrompts(result.prompts);
      }
    },
  },

  index: {
    usage: "/index [add <fișier.md|fișier.kn>…]",
    description:
      "Fișierele nelegate; add = leagă un .kn de index.kn sau indexează un .md în habitatul din dosarul lui (altfel în cel activ)",
    async run(session, [sub, ...paths]) {
      if (sub === "add") {
        if (!paths.length)
          return out(chalk.red("Folosire: /index add <fișier.md|fișier.kn>…"));
        for (const path of paths) {
          const file = resolve(session.ws.root, path);
          try {
            if (file.endsWith(".kn")) {
              const { entry, indexFile } = await linkKnFile(
                join(session.ws.root, INDEX_FILE),
                file,
              );
              out(
                chalk.green(`Legat în ${session.ws.rel(indexFile)}:`),
                printNode(entry, "    "),
              );
              continue;
            }
            // habitatul în al cărui dosar stă fișierul (cel mai adânc), altfel cel activ
            const habitat = habitatOf(session, file) ?? requireHabitat(session);
            if (!habitat) return;
            const { entry, indexFile } = await indexNote(
              habitat.file,
              habitat.id,
              file,
            );
            out(
              chalk.green(`Adăugat în ${session.ws.rel(indexFile)}:`),
              printNode(entry, "    "),
            );
          } catch (err) {
            out(chalk.red(`  ${path}: ${(err as Error).message}`));
          }
        }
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
          "  Un .kn se leagă cu /index add <fișier.kn> (intră în index.kn).\n" +
            "  Un .md cu frontmatter (concept/fragment, id, keys, summary) se adaugă cu /index add <fișier.md>, în habitatul din dosarul lui (altfel în cel activ).",
        ),
      );
    },
  },

  split: {
    usage: "/split <cale…> [--dry] [--strip] [--force] [--prefix GEN]",
    description:
      "Schelete .kn din notițe .md, fără LLM: un 📄 legat de fișier, un 🧠 pe fiecare secțiune",
    async run(session, args) {
      const paths = args.filter((a) => !a.startsWith("--"));
      if (!paths.length)
        return out(chalk.red(`Folosire: ${commands.split!.usage}`));
      const at = args.indexOf("--prefix");
      const prefix = at >= 0 ? args[at + 1] : undefined;
      const { lines } = await runSplit(
        paths.filter((p) => p !== prefix),
        session.ws.root,
        {
          ...(prefix && { prefix }),
          ...(args.includes("--dry") && { dry: true }),
          ...(args.includes("--force") && { force: true }),
          ...(args.includes("--strip") && { strip: true }),
        },
        session.ws,
      );
      for (const line of lines) out(line);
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

  types: {
    usage: "/types",
    description:
      "Scrie genesis.d.ts în workspace: tipurile pentru codul .ts (ce primesc fațetele, funcțiile, zarurile și operațiile din 🧱)",
    async run(session) {
      const file = await writeWorkspaceTypes(session.ws);
      if (!file)
        return out(
          chalk.red("Tipurile nu se pot genera din această instalare."),
        );
      out(
        `  ${chalk.green("✓")} ${session.ws.rel(file)} ${chalk.dim('· în .ts: import type { Facet } from "./genesis.d.ts"')}`,
      );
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

/** `/card merge`: completările (ciorne pentru subiecte existente) intră în fișe. */
async function mergeDrafts(session: Session, args: string[]): Promise<void> {
  if (!args.length)
    return out(chalk.red("Folosire: /card merge <ciornă.kn|dosar>…"));
  const files: string[] = [];
  for (const arg of args) {
    const path = resolve(session.ws.root, arg);
    if (!existsSync(path))
      return out(chalk.red(`Nu există ${session.ws.rel(path)}`));
    if (statSync(path).isDirectory())
      files.push(
        ...(await readdir(path, { recursive: true, withFileTypes: true }))
          .filter((e) => e.isFile() && e.name.endsWith(".kn"))
          .map((e) => join(e.parentPath, e.name))
          .sort(),
      );
    else files.push(path);
  }
  let merged = 0;
  for (const file of files) {
    try {
      const r = await mergeDraft(session.ws, file);
      merged++;
      out(
        `  ${chalk.green("✓")} ${session.ws.rel(file)} → ${chalk.bold(session.ws.rel(r.file))} ` +
          chalk.dim(
            `(${r.added} ${r.added === 1 ? "element" : "elemente"}, marcate „${MERGE_MARK}”)`,
          ),
      );
    } catch (err) {
      out(chalk.dim(`  · ${session.ws.rel(file)}: ${(err as Error).message}`));
    }
  }
  if (merged)
    for (const p of await session.reload()) out(chalk.yellow(`  ⚠ ${p}`));
  out(chalk.dim(`  ${merged} din ${files.length} ciorne puse în fișe.`));
}

/** Prompturile, așa cum pleacă la LLM (sau ar pleca, la /dry). */
function showPrompts(prompts: PromptRecord[]): void {
  for (const p of prompts) {
    out(
      chalk.cyan(
        `── 👤 ${p.agent} · ${p.model}${p.temperature === undefined ? "" : ` · t=${p.temperature}`}`,
      ),
    );
    for (const m of p.messages) out(chalk.dim(`[${m.role}]`), m.content, "");
  }
}

export function reportProblems(session: Session): void {
  for (const problem of session.ws.problems) out(chalk.yellow(`⚠ ${problem}`));
}

/**
 * `@SCENA(song: true, ton: "vesel") restul textului`: numele, argumentele (citite cu
 * parserul KN, ca într-un `.kn`) și textul. Întoarce un mesaj de eroare dacă argumentele
 * nu se pot citi.
 */
export function splitRunArgs(
  line: string,
): { name: string; args: Attribute[]; text: string } | string {
  const trimmed = line.trim();
  const open = /^(@?[^\s(]+)\(/.exec(trimmed);
  if (!open) {
    const [name = "", ...rest] = trimmed.split(/\s+/);
    return { name, args: [], text: rest.join(" ") };
  }
  // paranteza care o închide pe prima, sărind peste textele între ghilimele
  let depth = 0;
  let quoted = false;
  let end = -1;
  for (let i = open[1]!.length; i < trimmed.length; i++) {
    const c = trimmed[i];
    if (c === '"' && trimmed[i - 1] !== "\\") quoted = !quoted;
    if (quoted) continue;
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) {
      end = i;
      break;
    }
  }
  if (end < 0)
    return "Argumentele n-au paranteza de închidere: /run @SCENA(song: true)";
  const name = open[1]!;
  const ref = name.startsWith("@") ? name : `@${name}`;
  try {
    const program = parse(`➡️ ${ref}${trimmed.slice(name.length, end + 1)}`);
    const node = program.body[0];
    if (node?.kind !== "call") throw new Error("nu e un apel");
    return {
      name,
      args: node.args ?? [],
      text: trimmed.slice(end + 1).trim(),
    };
  } catch (err) {
    return `Nu pot citi argumentele: ${errorText(err)}`;
  }
}

/** `/cost`: un tabel pe scop și model, cu totalul. */
function showCost(name: string, usage: UsageMeter): void {
  const rows = usage
    .entries()
    .sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || b.calls - a.calls);
  const since = usage.since.toLocaleTimeString("ro-RO", {
    hour: "2-digit",
    minute: "2-digit",
  });
  out(chalk.bold(`  ${name}`) + chalk.dim(` · de la ${since}`));
  if (!rows.length) return out(chalk.dim("    niciun apel încă"));
  const n = (v: number) => v.toLocaleString("ro-RO");
  const money = (v: number | undefined) =>
    v === undefined
      ? "—"
      : v > 0 && v < 0.0001
        ? "<$0.0001"
        : `$${v.toFixed(4)}`;
  const table = [
    ["scop", "model", "apeluri", "tokeni trimiși", "primiți", "cost"],
    ...rows.map((r) => [
      r.purpose,
      r.model,
      n(r.calls),
      `${r.estimated ? "~" : ""}${n(r.prompt)}`,
      `${r.estimated ? "~" : ""}${n(r.completion)}`,
      money(r.cost),
    ]),
  ];
  let cost: number | undefined;
  for (const r of rows) if (r.cost !== undefined) cost = (cost ?? 0) + r.cost;
  const sum = (f: (r: (typeof rows)[number]) => number) =>
    rows.reduce((t, r) => t + f(r), 0);
  table.push([
    "total",
    "",
    n(sum((r) => r.calls)),
    n(sum((r) => r.prompt)),
    n(sum((r) => r.completion)),
    money(cost),
  ]);
  const widths = table[0]!.map((_, c) =>
    Math.max(...table.map((row) => row[c]!.length)),
  );
  // textul la stânga, cifrele la dreapta
  const line = (row: string[]) =>
    row
      .map((cell, c) =>
        c < 2 ? cell.padEnd(widths[c]!) : cell.padStart(widths[c]!),
      )
      .join("  ");
  table.forEach((row, i) => {
    const text = `    ${line(row)}`;
    out(
      i === 0
        ? chalk.dim(text)
        : i === table.length - 1
          ? chalk.bold(text)
          : text,
    );
  });
  const notes = [
    rows.some((r) => r.estimated) &&
      "~ = estimat (serverul n-a raportat tokenii)",
    rows.some((r) => r.cost === undefined) &&
      "— = serverul nu raportează costul (un model local e gratuit)",
  ].filter(Boolean);
  if (notes.length) out(chalk.dim(`    ${notes.join("; ")}`));
}

/** `/amintiri`: ce așteaptă, căutare, acceptare, respingere, redenumire, ștergere. */
async function memoryCommand(session: Session, args: string[]): Promise<void> {
  const memory = await openMemory(session.ws);
  if (!memory)
    return out(
      chalk.yellow(
        "Workspace-ul n-are memorie: un 📄(paper: …, memorie: true) cu amintiri 🧠 în grupuri 📄.",
      ),
    );
  const [sub = "", ...rest] = args;
  const which = (list: string[]) =>
    list.length === 1 && /^(toate|all)$/i.test(list[0]!) ? "all" : list;
  // „toate” fără ciorne nu e un nume greșit
  const nothing = (list: string[]) =>
    which(list) === "all"
      ? "  Nicio ciornă nu așteaptă."
      : "  Nicio ciornă cu numele ăsta.";
  const action = sub.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  switch (action) {
    case "": {
      const drafts = await listMemoryDrafts(session.ws);
      out(
        `${memory.items.size} amintiri în ${session.ws.rel(memory.file)}, în ${memory.groups.length} grupuri.`,
      );
      if (!drafts.length) return out(chalk.dim("  Nicio ciornă nu așteaptă."));
      out(chalk.bold("Ciornele care așteaptă:"));
      for (const d of drafts)
        out(
          `  ${chalk.bold(d.slug)} ${chalk.dim(d.update ? "(actualizare)" : "(nouă)")} ${d.title}`,
        );
      return out(
        chalk.dim(
          "  /amintiri accept <slug…|toate> · /amintiri respinge <slug…|toate>",
        ),
      );
    }
    case "cauta":
    case "search": {
      const text = rest.join(" ");
      if (!text) return out(chalk.red("Folosire: /amintiri caută <text>"));
      const found = await searchMemory(
        memory,
        text,
        session.matcher,
        session.matchModel ?? session.defaultModel,
      );
      if (!found.length) return out(chalk.dim("  Nicio amintire despre asta."));
      for (const f of found)
        out(
          `  ${f.match.score.toFixed(2)} ${chalk.bold(f.title)} ${chalk.dim(`@${f.id}${f.match.why ? ` — ${f.match.why}` : ""}`)}`,
        );
      return;
    }
    case "propune":
    case "propose": {
      const name = session.sessionName;
      if (!name)
        return out(
          chalk.yellow(
            "Sesiunea n-are încă nume: /session save, apoi /amintiri propune (sau ies cu /exit).",
          ),
        );
      return session.remember(name, true);
    }
    case "accept": {
      if (!rest.length)
        return out(chalk.red("Folosire: /amintiri accept <slug…|toate>"));
      const { accepted, failed } = await acceptMemoryDrafts(
        session.ws,
        which(rest),
      );
      for (const d of accepted)
        out(
          `  ${chalk.green(d.update ? "actualizată" : "adăugată")} ${chalk.bold(d.slug)} ${chalk.dim(`@${d.id}`)}`,
        );
      for (const f of failed) out(chalk.yellow(`  ⚠ ${f}`));
      if (!accepted.length && !failed.length) out(chalk.yellow(nothing(rest)));
      if (accepted.length) await session.reload();
      return;
    }
    case "respinge":
    case "reject": {
      if (!rest.length)
        return out(chalk.red("Folosire: /amintiri respinge <slug…|toate>"));
      const gone = await rejectMemoryDrafts(session.ws, which(rest));
      if (!gone.length) return out(chalk.yellow(nothing(rest)));
      return out(
        `  Respinse: ${gone.map((d) => d.slug).join(", ")}`,
        chalk.dim(
          "  (rămân în drafts/memorie/respinse/, ca să nu mai fie propuse)",
        ),
      );
    }
    case "redenumeste":
    case "rename": {
      if (rest.length !== 2)
        return out(chalk.red("Folosire: /amintiri redenumește <vechi> <nou>"));
      const r = await renameMemory(session.ws, rest[0]!, rest[1]!);
      out(
        `  @${r.from} → @${r.to}, în ${r.files.map((f) => session.ws.rel(f)).join(", ")}`,
      );
      await session.reload();
      return;
    }
    case "sterge":
    case "delete": {
      if (rest.length !== 1)
        return out(chalk.red("Folosire: /amintiri șterge <slug>"));
      const r = await deleteMemory(session.ws, rest[0]!);
      out(`  Ștearsă: @${r.id}`);
      if (r.unlinked.length)
        out(
          chalk.dim(
            `  Legăturile spre ea au ieșit din: ${r.unlinked.map((id) => `@${id}`).join(", ")}`,
          ),
        );
      await session.reload();
      return;
    }
    default:
      return out(chalk.red(`Nu știu /amintiri ${sub}. Vezi /help.`));
  }
}

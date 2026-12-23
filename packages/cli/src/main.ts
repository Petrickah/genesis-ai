#!/usr/bin/env node
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import chalk from "chalk";
import {
  applyMoves,
  GATHER_PLAN,
  parsePlan,
  planMoves,
  proposePlan,
  createProvider,
  inventory,
  inventoryReport,
  similarPairs,
  isWorkspace,
  loadWorkspace,
  writeWorkspaceTypes,
  readIgnore,
} from "@genesis/core";
import pkg from "../package.json" with { type: "json" };
import { check } from "./check.ts";
import { configFile, locate, readHome, writeHome } from "./home.ts";
import { Session, startRepl } from "./repl.ts";
import { runSplit } from "./split.ts";

const EXAMPLE = fileURLToPath(
  new URL("../../../docs/examples", import.meta.url),
);
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const LOGO = String.raw`
   ___                   _        _   ___
  / __|___ _ _  ___ _ __(_)___   /_\ |_ _|
 | (_ / -_) ' \/ -_|_-<| (_-<  / _ \ | |
  \___\___|_||_\___/__/|_/__/ /_/ \_\___|
`;

function banner(version: string): string {
  return [
    chalk.green(LOGO),
    chalk.dim(`  v${version} · Krakoa Nexus · scrie /help pentru comenzi`),
    "",
  ].join("\n");
}

const USAGE = `Folosire:
  genesis [-w <dosar>]     consola, în workspace-ul găsit (vezi mai jos)
  genesis init             face un workspace în dosarul curent, din exemple
  genesis home [dosar]     arată sau alege workspace-ul „acasă”
  genesis types [dosar]    scrie genesis.d.ts: tipurile pentru codul .ts al workspace-ului
                           (ce primesc fațetele, funcțiile, zarurile și operațiile din 🧱)
  genesis check [cale]     verifică programele, fără LLM (un fișier .kn sau un workspace);
                           --hints arată și sugestiile (aliasuri românești, fațete fără schemă,
                           Convenția Krakoan); --fix aplică reparațiile lor în fișiere
  genesis split <cale…>    din notițe .md (fișiere sau dosare) face schelete .kn alături,
                           fără LLM: un 📄 legat de fișier, un 🧠 pe fiecare secțiune;
                           --dry doar arată, --strip scoate frontmatter-ul mutat în KN,
                           --force rescrie un .kn existent, --prefix GEN alege prefixul id-urilor
  genesis inventory <dosar…>  tabelul notițelor .md, fără LLM: ce pare funcționalitate
                           (reguli, protocoale, personaje) și ce e conținut; dublurile și ce
                           exclude .genesisignore; scrie drafts/_inventar.md (--out alt fișier)
  genesis gather [sursă…]  adună notițele în habitate după drafts/_mutare.txt: cu surse,
                           propune planul; fără, arată ce s-ar muta; --go mută (nu scrie
                           niciodată peste un fișier; dosarele rămase goale se șterg)

Workspace-ul: -w <dosar>; altfel dosarul curent sau un părinte cu index.kn;
altfel GENESIS_HOME; altfel „acasă” (${configFile()}).`;

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      workspace: { type: "string", short: "w" },
      help: { type: "boolean", short: "h" },
      hints: { type: "boolean" },
      fix: { type: "boolean" },
      dry: { type: "boolean" },
      force: { type: "boolean" },
      strip: { type: "boolean" },
      prefix: { type: "string" },
      out: { type: "string" },
      go: { type: "boolean" },
    },
  });
  const cwd = process.cwd();
  const [command, arg] = positionals;

  if (values.help) return console.log(USAGE);

  if (command === "init") {
    if (isWorkspace(cwd)) {
      console.log(
        chalk.yellow("Dosarul curent este deja un workspace GenesisAI."),
      );
      return;
    }
    cpSync(EXAMPLE, cwd, { recursive: true });
    console.log(
      chalk.green(
        "Workspace creat din exemplele KN-DSL (index.kn). Rulează `genesis`.",
      ),
    );
    return;
  }

  if (command === "home") {
    if (!arg) {
      const home = readHome();
      return console.log(
        home
          ? `Acasă: ${home}`
          : chalk.dim(
              `Nu e ales niciun workspace „acasă” (genesis home <dosar>).`,
            ),
      );
    }
    const root = resolve(cwd, arg);
    if (!isWorkspace(root)) {
      console.log(chalk.red(`${root} nu e un workspace (lipsește index.kn).`));
      process.exitCode = 1;
      return;
    }
    console.log(
      `Acasă: ${writeHome(root)} ${chalk.dim(`(în ${configFile()})`)}`,
    );
    return;
  }

  if (command === "types") {
    const root = locate(arg ? resolve(cwd, arg) : cwd, values.workspace)?.root;
    if (!root) {
      console.log(
        chalk.red("Nu găsesc un workspace (index.kn) aici sau mai sus."),
      );
      process.exitCode = 2;
      return;
    }
    const ws = await loadWorkspace(root);
    const file = await writeWorkspaceTypes(ws);
    if (!file) {
      console.log(
        chalk.red("Tipurile nu se pot genera din această instalare."),
      );
      process.exitCode = 1;
      return;
    }
    console.log(
      `${chalk.green("✓")} ${file} ${chalk.dim(`(${ws.language.facets.size} fațete, ${ws.language.functions.size} funcții și zaruri, ${ws.language.ops.size} operații)`)}`,
    );
    console.log(
      chalk.dim('  În .ts: import type { Facet } from "./genesis.d.ts";'),
    );
    return;
  }

  if (command === "check") {
    const target = arg ?? locate(cwd, values.workspace)?.root ?? cwd;
    const result = await check(target, {
      hints: values.hints,
      fix: values.fix,
    });
    if (!result) {
      console.log(
        chalk.red(
          `${resolve(cwd, target)}: nu găsesc un workspace (index.kn) aici sau mai sus.`,
        ),
      );
      process.exitCode = 2;
      return;
    }
    if (result.fixed)
      console.log(
        result.fixed.edits
          ? chalk.green(
              `${result.fixed.edits} reparații în ${result.fixed.files} fișiere`,
            )
          : "nimic de reparat",
      );
    for (const line of result.lines) console.log(line);
    const summary = `${result.errors} erori, ${result.warnings} avertismente, ${result.hints} sugestii`;
    console.log(
      result.errors
        ? chalk.red(summary)
        : result.warnings
          ? chalk.yellow(summary)
          : chalk.green(`✓ ${summary}`),
    );
    if (result.errors) process.exitCode = 1;
    return;
  }

  if (command === "inventory") {
    const dirs = positionals.slice(1).map((p) => resolve(cwd, p));
    const missing = dirs.filter((d) => !existsSync(d));
    if (!dirs.length || missing.length) {
      if (missing.length)
        console.log(chalk.red(`Nu există: ${missing.join(", ")}`));
      else console.log(USAGE);
      process.exitCode = 1;
      return;
    }
    const root = locate(cwd, values.workspace)?.root ?? cwd;
    const notes = await inventory(dirs, {
      base: root,
      ignore: readIgnore(root),
    });
    const pairs = similarPairs(notes);
    const out = resolve(
      cwd,
      values.out ?? join(root, "drafts", "_inventar.md"),
    );
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(
      out,
      inventoryReport(
        notes,
        dirs.map((d) => relative(root, d) || d).join(", "),
        pairs,
      ),
    );
    const count = (p: string) => notes.filter((n) => n.proposal === p).length;
    console.log(
      `${notes.length} notițe: ${count("funcționalitate")} funcționalitate, ${count("conținut")} conținut, ${count("dublură")} dubluri, ${count("exclus")} excluse; ${pairs.length} perechi care seamănă.`,
    );
    console.log(chalk.green(`Inventarul: ${relative(cwd, out) || out}`));
    return;
  }

  if (command === "gather") {
    const root = locate(cwd, values.workspace)?.root ?? cwd;
    const plan = join(root, "drafts", GATHER_PLAN);
    const sources = positionals.slice(1).map((p) => resolve(cwd, p));
    if (sources.length) {
      const missing = sources.filter((s) => !existsSync(s));
      if (missing.length) {
        console.log(chalk.red(`Nu există: ${missing.join(", ")}`));
        process.exitCode = 1;
        return;
      }
      if (existsSync(plan) && !values.force) {
        console.log(
          chalk.yellow(
            `${relative(cwd, plan)} există deja: îl păstrez (--force îl rescrie).`,
          ),
        );
      } else {
        mkdirSync(dirname(plan), { recursive: true });
        writeFileSync(plan, await proposePlan(sources, root));
        console.log(chalk.green(`Planul propus: ${relative(cwd, plan)}`));
      }
    }
    if (!existsSync(plan)) {
      console.log(
        chalk.red(
          `Nu am plan (${relative(cwd, plan)}). Începe cu: genesis gather <sursă…>`,
        ),
      );
      process.exitCode = 1;
      return;
    }
    const { moves, missing } = await planMoves(
      parsePlan(readFileSync(plan, "utf8")),
      root,
      readIgnore(root),
    );
    for (const r of missing)
      console.log(
        chalk.yellow(`  rândul ${r.line}: ${r.from} nu există, îl sar`),
      );
    // pe reguli: câte fișiere, unde, câte conflicte
    const byRule = new Map<number, typeof moves>();
    for (const m of moves)
      byRule.set(m.rule.line, [...(byRule.get(m.rule.line) ?? []), m]);
    for (const list of byRule.values()) {
      const r = list[0]!.rule;
      const n = (s: string) => list.filter((m) => m.status === s).length;
      const extra = [
        n("identic") && `${n("identic")} identice`,
        n("conflict") && chalk.red(`${n("conflict")} conflicte`),
        n("exclus") && `${n("exclus")} excluse`,
      ].filter(Boolean);
      console.log(
        `  ${r.from} → ${r.to}: ${n("mută")} fișiere${extra.length ? ` (${extra.join(", ")})` : ""}`,
      );
    }
    const conflicts = moves.filter((m) => m.status === "conflict");
    for (const m of conflicts.slice(0, 20))
      console.log(
        chalk.red(
          `    conflict: ${relative(root, m.from)} → ${relative(root, m.to)} există, cu alt text`,
        ),
      );
    if (conflicts.length > 20)
      console.log(chalk.red(`    … și încă ${conflicts.length - 20}`));
    const count = (s: string) => moves.filter((m) => m.status === s).length;
    if (!values.go) {
      console.log(
        `\n${count("mută")} de mutat, ${count("identic")} identice (se șterg din sursă), ${conflicts.length} conflicte (rămân pe loc), ${count("exclus")} excluse. Nimic nu s-a mutat: rulează cu --go.`,
      );
      return;
    }
    const done = await applyMoves(moves, root);
    console.log(
      chalk.green(
        `\n${done} fișiere mutate sau curățate. ${conflicts.length ? `${conflicts.length} conflicte au rămas în sursă: unește-le cu code --diff.` : ""}`,
      ),
    );
    return;
  }

  if (command === "split") {
    const paths = positionals.slice(1);
    if (!paths.length) {
      console.log(USAGE);
      process.exitCode = 1;
      return;
    }
    // workspace-ul: id-uri ocupate, prefixul obișnuit, fișierele deja legate
    const found = locate(cwd, values.workspace);
    const ws = found ? await loadWorkspace(found.root) : undefined;
    const { lines } = await runSplit(
      paths,
      cwd,
      {
        ...(values.prefix && { prefix: values.prefix }),
        ...(values.dry && { dry: true }),
        ...(values.force && { force: true }),
        ...(values.strip && { strip: true }),
      },
      ws,
    );
    for (const line of lines) console.log(line);
    return;
  }

  if (command) {
    console.log(chalk.red(`Comandă necunoscută: ${command}\n`));
    console.log(USAGE);
    process.exitCode = 1;
    return;
  }

  const found = locate(cwd, values.workspace);
  const root = found?.root ?? cwd;

  // .env din workspace, apoi din rădăcina repo-ului (prima valoare găsită câștigă)
  for (const file of [join(root, ".env"), join(REPO_ROOT, ".env")]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }

  console.log(banner(pkg.version));

  if (!found || !isWorkspace(root)) {
    console.log(
      chalk.yellow(
        found
          ? `${root} (${found.from}) nu este un workspace GenesisAI: lipsește index.kn.`
          : `Nu găsesc un workspace GenesisAI aici sau mai sus.`,
      ),
    );
    console.log(
      `Rulează ${chalk.cyan("genesis init")} aici, alege unul cu ${chalk.cyan("genesis home <dosar>")} sau ${chalk.cyan("genesis -w <dosar>")}.`,
    );
    process.exitCode = 1;
    return;
  }
  if (root !== cwd)
    console.log(chalk.dim(`  Workspace: ${root} (${found.from})\n`));

  const session = await Session.open(
    root,
    createProvider(),
    process.env.GENESIS_MODEL ?? "openai/gpt-6-luna",
  );
  await startRepl(session);
}

main(process.argv.slice(2)).catch((err: unknown) => {
  // GENESIS_DEBUG=1 afișează și stack trace-ul
  const detail = process.env.GENESIS_DEBUG ? (err as Error).stack : undefined;
  console.error(
    chalk.red(err instanceof Error ? (detail ?? err.message) : String(err)),
  );
  process.exitCode = 1;
});

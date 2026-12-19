#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import chalk from "chalk";
import {
  createProvider,
  inventory,
  inventoryReport,
  similarPairs,
  isWorkspace,
  loadWorkspace,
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
  genesis check [cale]     verifică programele, fără LLM (un fișier .kn sau un workspace);
                           --hints arată și sugestiile (aliasuri românești ale cheilor)
  genesis split <cale…>    din notițe .md (fișiere sau dosare) face schelete .kn alături,
                           fără LLM: un 📄 legat de fișier, un 🧠 pe fiecare secțiune;
                           --dry doar arată, --strip scoate frontmatter-ul mutat în KN,
                           --force rescrie un .kn existent, --prefix GEN alege prefixul id-urilor
  genesis inventory <dosar…>  tabelul notițelor .md, fără LLM: ce pare funcționalitate
                           (reguli, protocoale, personaje) și ce e conținut; dublurile și ce
                           exclude .genesisignore; scrie drafts/_inventar.md (--out alt fișier)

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
      dry: { type: "boolean" },
      force: { type: "boolean" },
      strip: { type: "boolean" },
      prefix: { type: "string" },
      out: { type: "string" },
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

  if (command === "check") {
    const target = arg ?? locate(cwd, values.workspace)?.root ?? cwd;
    const result = await check(target, { hints: values.hints });
    if (!result) {
      console.log(
        chalk.red(
          `${resolve(cwd, target)}: nu găsesc un workspace (index.kn) aici sau mai sus.`,
        ),
      );
      process.exitCode = 2;
      return;
    }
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

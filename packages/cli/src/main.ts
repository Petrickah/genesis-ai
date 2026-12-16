#!/usr/bin/env node
import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import chalk from "chalk";
import { createProvider, isWorkspace } from "@genesis/core";
import pkg from "../package.json" with { type: "json" };
import { banner } from "./banner.ts";
import { startRepl } from "./repl.ts";
import { Session } from "./session.ts";

const EXAMPLE = fileURLToPath(
  new URL("../../../examples/krakoa", import.meta.url),
);
const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

async function main(argv: string[]): Promise<void> {
  const root = process.cwd();
  const [command] = argv;

  if (command === "init") {
    if (isWorkspace(root)) {
      console.log(
        chalk.yellow("Dosarul curent este deja un workspace GenesisAI."),
      );
      return;
    }
    cpSync(EXAMPLE, root, { recursive: true });
    console.log(
      chalk.green("Workspace creat (agents/, habitats/). Rulează `genesis`."),
    );
    return;
  }

  // .env din workspace, apoi din rădăcina repo-ului (prima valoare găsită câștigă)
  for (const file of [join(root, ".env"), join(REPO_ROOT, ".env")]) {
    if (existsSync(file)) process.loadEnvFile(file);
  }

  console.log(banner(pkg.version));

  if (!isWorkspace(root)) {
    console.log(
      chalk.yellow(`Dosarul ${root} nu este un workspace GenesisAI.`),
    );
    console.log(
      `Creează ${chalk.cyan("agents/")} și ${chalk.cyan("habitats/")}, sau rulează ${chalk.cyan("genesis init")}.`,
    );
    process.exitCode = 1;
    return;
  }

  const session = await Session.open(
    root,
    createProvider(),
    process.env.GENESIS_MODEL ?? "openai/gpt-4o-mini",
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

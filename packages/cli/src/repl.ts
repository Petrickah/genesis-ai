import { createInterface } from "node:readline";
import chalk from "chalk";
import { commands, reportProblems } from "./commands.ts";
import type { Session } from "./session.ts";

function prompt(session: Session): string {
  const where = [session.habitat?.name ?? "—", session.agent?.name ?? "—"].join(
    "/",
  );
  return `${chalk.green("genesis")}${chalk.dim(`[${where}]`)}${chalk.green("›")} `;
}

function completer(line: string): [string[], string] {
  if (!line.startsWith("/")) return [[], line];
  const hits = Object.keys(commands)
    .map((c) => `/${c}`)
    .filter((c) => c.startsWith(line));
  return [hits, line];
}

/** Bucla principală: comenzi `/...` sau text liber trimis agentului activ. */
export async function startRepl(session: Session): Promise<void> {
  reportProblems(session);
  const llmNote =
    session.llm.name === "mock"
      ? chalk.yellow(" (fără OPENROUTER_API_KEY — răspunsuri simulate)")
      : "";
  console.log(chalk.dim(`  LLM: ${session.llm.name}`) + llmNote + "\n");

  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    completer,
    historySize: 200,
  });
  let closed = false;
  rl.on("close", () => (closed = true));
  rl.on("SIGINT", () => rl.close());
  rl.setPrompt(prompt(session));
  rl.prompt();

  for await (const raw of rl) {
    const line = raw.trim();
    if (line) {
      const result = await handle(session, line);
      if (result === "exit") break;
    }
    if (closed) continue; // stdin s-a închis (ex: input din pipe) — procesăm restul liniilor
    rl.setPrompt(prompt(session));
    rl.prompt();
  }
  rl.close();
  console.log(chalk.dim("La revedere. Krakoa așteaptă."));
}

async function handle(session: Session, line: string): Promise<"exit" | void> {
  if (line.startsWith("/")) {
    const [name = "", ...args] = line.slice(1).split(/\s+/);
    const command = commands[name];
    if (!command)
      return void console.log(
        chalk.red(`Comandă necunoscută: /${name}. Vezi /help.`),
      );
    return command.run(session, args);
  }

  const agent = session.agent;
  if (!agent)
    return void console.log(
      chalk.yellow("Niciun agent activ. Adaugă un fișier .kn în agents/."),
    );

  try {
    const result = await agent.run(line, {
      habitat: session.habitat,
      llm: session.llm,
      defaultModel: session.defaultModel,
    });
    if (session.showTrace) console.log(chalk.dim(result.trace.join("\n")));
    if (result.output)
      console.log(`\n🧬 ${chalk.bold(agent.name)}\n${result.output}\n`);
    else
      console.log(
        chalk.dim(
          `(${agent.name} nu a produs niciun răspuns — ${result.status})`,
        ),
      );
  } catch (err) {
    console.log(
      chalk.red(`Eroare: ${err instanceof Error ? err.message : String(err)}`),
    );
  }
}

// Rulează consola GenesisAI pe workspace-ul local de dezvoltare (./workspace, ignorat de git).
// La prima rulare îl creează din docs/examples (exemplele din specificația KN-DSL).
import { spawn } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const workspace = `${root}workspace`;

if (!existsSync(workspace)) {
  cpSync(`${root}docs/examples`, workspace, { recursive: true });
  console.log("workspace/ creat din docs/examples");
}

const child = spawn(
  process.execPath,
  [`${root}packages/cli/src/main.ts`, ...process.argv.slice(2)],
  {
    cwd: workspace,
    stdio: "inherit",
  },
);
child.on("exit", (code) => process.exit(code ?? 0));

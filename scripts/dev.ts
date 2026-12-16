// Rulează consola GenesisAI pe workspace-ul local de dezvoltare (./workspace, ignorat de git).
// La prima rulare îl creează din examples/krakoa.
import { spawn } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const workspace = `${root}workspace`;

if (!existsSync(workspace)) {
  cpSync(`${root}examples/krakoa`, workspace, { recursive: true });
  console.log("workspace/ creat din examples/krakoa");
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

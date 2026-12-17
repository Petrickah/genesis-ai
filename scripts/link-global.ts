// Comanda `genesis` din orice dosar: o legătură în ~/.local/bin (sau în dosarul dat)
// către packages/cli/src/main.ts. Node rulează TypeScript-ul direct, fără build.
// pnpm 12 nu mai are `pnpm link --global` (`pnpm link` doar adaugă o dependență locală).
//   pnpm link:global [dosar]      pune legătura
//   pnpm link:global --remove     o scoate
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const target = fileURLToPath(
  new URL("../packages/cli/src/main.ts", import.meta.url),
);
const args = process.argv.slice(2);
const remove = args.includes("--remove");
const dir = resolve(
  args.find((a) => !a.startsWith("--")) ?? join(homedir(), ".local", "bin"),
);
const link = join(dir, "genesis");

const existing = (() => {
  try {
    return lstatSync(link);
  } catch {
    return undefined;
  }
})();

if (remove) {
  if (existing?.isSymbolicLink() && readlinkSync(link) === target) {
    rmSync(link);
    console.log(`Scos: ${link}`);
  } else console.log(`Nu e o legătură genesis aici: ${link}`);
  process.exit(0);
}

if (existing && !(existing.isSymbolicLink() && readlinkSync(link) === target)) {
  console.error(`${link} există deja și nu e legătura noastră: nu-l ating.`);
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
chmodSync(target, 0o755);
if (!existing) symlinkSync(target, link);
console.log(`genesis → ${target}\n  (în ${dir})`);
const onPath = (process.env.PATH ?? "").split(delimiter).map((p) => resolve(p));
if (!onPath.includes(dir))
  console.log(
    `⚠ ${dir} nu e în PATH: adaugă-l în ~/.zshrc (export PATH="${dir}:$PATH").`,
  );

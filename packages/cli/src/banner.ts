import chalk from "chalk";

const LOGO = String.raw`
   ___                   _        _   ___
  / __|___ _ _  ___ _ __(_)___   /_\ |_ _|
 | (_ / -_) ' \/ -_|_-<| (_-<  / _ \ | |
  \___\___|_||_\___/__/|_/__/ /_/ \_\___|
`;

export function banner(version: string): string {
  return [
    chalk.green(LOGO),
    chalk.dim(`  v${version} · Krakoa Nexus · scrie /help pentru comenzi`),
    "",
  ].join("\n");
}

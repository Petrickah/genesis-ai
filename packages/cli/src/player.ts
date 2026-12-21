// Cântecele din consolă: se salvează în `music/` (lângă `sessions/`) și pornesc cu un
// player. `GENESIS_PLAYER` îl schimbă: o comandă, cu `{file}` unde intră fișierul (altfel
// fișierul vine la sfârșit); `GENESIS_PLAYER=off` doar salvează.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { songText, type Song } from "@genesis/core";

export const MUSIC_DIR = "music";

/** Playerul implicit: în consolă pe macOS (`afplay`), aplicația implicită în rest. */
export function defaultPlayer(platform: NodeJS.Platform): string[] {
  if (platform === "darwin") return ["afplay"];
  if (platform === "win32") return ["cmd", "/c", "start", '""'];
  return ["xdg-open"];
}

/** Desparte o comandă în cuvinte; ghilimelele țin un cuvânt cu spații (`""` = gol). */
export function splitCommand(command: string): string[] {
  const words: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (let m = re.exec(command); m; m = re.exec(command))
    words.push(m[1] ?? m[2] ?? m[3]!);
  return words;
}

/**
 * Comanda care cântă `file`: din `GENESIS_PLAYER` sau cea implicită; `null` dacă
 * playerul e oprit (`off`).
 */
export function playerCommand(
  file: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string[] | null {
  const custom = env.GENESIS_PLAYER?.trim();
  if (custom && /^(off|0|false|nu)$/i.test(custom)) return null;
  const words = custom ? splitCommand(custom) : defaultPlayer(platform);
  // pe Windows argumentele pleacă așa cum sunt (`start ""` cere titlul gol): calea, între ghilimele
  const path = platform === "win32" ? `"${file}"` : file;
  return words.some((w) => w.includes("{file}"))
    ? words.map((w) => w.replaceAll("{file}", path))
    : [...words, path];
}

/** Un nume de fișier din titlu: „God Among Men” → `god-among-men`. */
export function slug(title: string): string {
  return (
    title
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "cantec"
  );
}

/**
 * Salvează cântecul: `music/<dată>-<titlu>.mp3` și, lângă el, versurile în `.md`.
 * Întoarce calea MP3-ului (sau `undefined`, dacă nu are audio).
 */
export async function saveSong(
  root: string,
  song: Song,
  now = new Date(),
): Promise<string | undefined> {
  const audio = song.performance?.audio;
  if (!audio) return undefined;
  const dir = join(root, MUSIC_DIR);
  await mkdir(dir, { recursive: true });
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  const title = song.performance?.title ?? song.title;
  const base = join(dir, `${stamp}-${slug(title)}`);
  await writeFile(`${base}.mp3`, audio);
  const sung = song.performance?.sections
    ? { ...song, title, sections: song.performance.sections }
    : song;
  await writeFile(
    `${base}.md`,
    [
      `# ${title}`,
      "",
      ...(song.style ? [`> ${song.style}`, ""] : []),
      `Cântat de ${song.performance!.model}.`,
      "",
      songText(sung).split("\n").slice(1).join("\n").trim(),
      "",
    ].join("\n"),
  );
  return `${base}.mp3`;
}

/** Cântecele salvate, cele mai noi întâi. */
export async function listSongs(root: string): Promise<string[]> {
  const dir = join(root, MUSIC_DIR);
  let names: string[];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".mp3"));
  } catch {
    return [];
  }
  const withTime = await Promise.all(
    names.map(async (n) => ({
      file: join(dir, n),
      time: (await stat(join(dir, n))).mtimeMs,
    })),
  );
  return withTime.sort((a, b) => b.time - a.time).map((f) => f.file);
}

/** Playerul care cântă acum (unul singur: un cântec nou îl oprește pe cel vechi). */
let current: ChildProcess | undefined;

/**
 * Pornește playerul pe `file`. Întoarce comanda folosită sau `null` dacă playerul e
 * oprit; o eroare (player lipsă) ajunge la `onError`.
 */
export function play(
  file: string,
  onError: (message: string) => void,
  env: NodeJS.ProcessEnv = process.env,
): string[] | null {
  const command = playerCommand(file, env);
  if (!command) return null;
  stop();
  const [bin, ...args] = command;
  const child = spawn(bin!, args, {
    stdio: "ignore",
    windowsVerbatimArguments: process.platform === "win32",
  });
  child.on("error", (err) =>
    onError(`playerul „${bin}” n-a pornit: ${err.message}`),
  );
  child.on("exit", () => {
    if (current === child) current = undefined;
  });
  current = child;
  return command;
}

/** Oprește playerul pornit de consolă (dacă mai cântă). */
export function stop(): boolean {
  if (!current || current.exitCode !== null) return false;
  current.kill();
  current = undefined;
  return true;
}

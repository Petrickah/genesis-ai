// Scena ca libret: momentele unei rulări (replici, schimbări de stare, evenimente),
// înregistrate de runtime. `🧬(op: "RECALL", target: @SCENE)` le pune în blocul de
// date al promptului, iar un `💬(format: "verses")` primește înapoi strofe în JSON,
// pe care consola le împletește cu replicile fixe (docs/kn-dsl.md §7, „Musical”).
import type { StateValue } from "./prompt.ts";

/** Un moment al scenei. `n` numerotează momentele de la 1, în ordinea în care au avut loc. */
export type Beat =
  | {
      n: number;
      kind: "line";
      from: string;
      to: string;
      type?: string;
      /** Tonul din `🎭`: „AFFECTION, awkward”. */
      tone?: string;
      text: string;
    }
  | { n: number; kind: "state"; owner: string; key: string; value: StateValue }
  | { n: number; kind: "event"; event: string };

/** Ce află LLM-ul despre scenă: titlul, momentele și identitatea personajelor. */
export interface SceneData {
  title: string;
  beats: Beat[];
  cast: { name: string; identity: string[] }[];
  /** Fațetele `🎵` ale personajelor: refrene, punți, motive muzicale. */
  music?: { by: string; part?: string; lines: string[] }[];
}

/** O strofă, cântată după momentul `after` (0 = înainte de primul). */
export interface Verse {
  after: number;
  lines: string[];
}

/** Instrucțiunea de format pentru un `💬(format: "verses")`. */
export const VERSES_FORMAT =
  'Format: răspunde doar cu JSON, o listă de strofe: [{"after": <n-ul replicii (kind: line) după care se cântă>, "lines": ["vers", ...]}]. Momentele sunt în Date.scene.beats.';

/**
 * Citește strofele din răspunsul LLM-ului (acceptă și un bloc ```json).
 * Întoarce `null` dacă răspunsul nu respectă formatul.
 */
export function parseVerses(text: string): Verse[] | null {
  const json = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1] ?? text;
  let data: unknown;
  try {
    data = JSON.parse(json.trim());
  } catch {
    return null;
  }
  if (!Array.isArray(data)) return null;
  const verses: Verse[] = [];
  for (const item of data) {
    if (typeof item !== "object" || item === null) return null;
    const { after, lines } = item as { after?: unknown; lines?: unknown };
    if (typeof after !== "number" || !Number.isInteger(after)) return null;
    const list =
      typeof lines === "string"
        ? lines.split("\n")
        : Array.isArray(lines) && lines.every((l) => typeof l === "string")
          ? (lines as string[])
          : null;
    if (!list) return null;
    verses.push({ after, lines: list.filter((l) => l.trim()) });
  }
  return verses.sort((a, b) => a.after - b.after);
}

/**
 * Strofele se cântă după replici, nu după didascalii (stări, evenimente): una pusă
 * după o didascalie trece la replica dinaintea ei (sau la început), iar strofele
 * ajunse în același loc se unesc.
 */
export function alignVerses(
  verses: Verse[] | null,
  beats: Beat[],
): Verse[] | undefined {
  if (!verses) return undefined;
  const lineBefore = (n: number) =>
    beats.filter((b) => b.kind === "line" && b.n <= n).at(-1)?.n ?? 0;
  const out: Verse[] = [];
  for (const v of verses) {
    const after = lineBefore(v.after);
    const same = out.find((o) => o.after === after);
    if (same) same.lines.push(...v.lines);
    else out.push({ after, lines: [...v.lines] });
  }
  return out;
}

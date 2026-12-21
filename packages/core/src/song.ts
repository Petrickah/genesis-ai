// Un cântec: `💬(format: "song")` cere agentului versurile (titlu, stil, secțiuni), iar
// un model de muzică (Lyria, prin OpenRouter; vezi `createComposer`) le cântă. Agentul
// scrie cu vocea lui; modelul de muzică doar interpretează. Fără model de muzică rămân
// versurile (docs/kn-dsl.md §7, „Cântecul”).

/** O parte a cântecului: strofă, refren, punte… cu versurile ei. */
export interface SongSection {
  /** „Verse”, „Chorus”, „Bridge”, „Intro”, „Outro”… */
  part: string;
  /** Ce se aude acolo (indicația modelului de muzică, nu se cântă). */
  note?: string;
  lines: string[];
}

/** Ce a cântat modelul de muzică. */
export interface Performance {
  /** Fișierul audio (MP3). */
  audio: Uint8Array;
  format: "mp3";
  model: string;
  /** Versurile așa cum le-a cântat modelul, dacă le-a trimis. */
  title?: string;
  style?: string;
  sections?: SongSection[];
  /** Durata, dacă modelul o spune. */
  seconds?: number;
}

export interface Song {
  title: string;
  /** Genul, instrumentele, vocea, tempo-ul: indicația pentru modelul de muzică. */
  style?: string;
  sections: SongSection[];
  performance?: Performance;
  /** De ce n-a putut fi cântat (versurile rămân). */
  error?: string;
}

/** Instrucțiunea de format pentru un `💬(format: "song")`. */
export const SONG_FORMAT =
  'Format: răspunde doar cu JSON: {"title": "titlul", "style": "genul, instrumentele, vocea și tempo-ul, în engleză", "sections": [{"part": "Verse" | "Chorus" | "Bridge" | "Intro" | "Outro", "lines": ["vers", ...]}]}. Versurile se cântă exact cum le scrii; refrenul se repetă ca secțiune separată ori de câte ori revine.';

/**
 * Citește cântecul din răspunsul agentului: JSON-ul din `SONG_FORMAT` (și dintr-un bloc
 * ```json) sau, altfel, versuri simple, cu părțile marcate `[Chorus]` / `## Chorus`.
 * Întoarce `null` pentru un text gol.
 */
export function parseSong(text: string, fallbackTitle: string): Song | null {
  const json = /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1] ?? text;
  try {
    const data = JSON.parse(json.trim()) as unknown;
    const song = songFromJson(data, fallbackTitle);
    if (song) return song;
  } catch {
    // nu e JSON: versuri simple
  }
  return lyricsSong(text, fallbackTitle);
}

function songFromJson(data: unknown, fallbackTitle: string): Song | null {
  if (typeof data !== "object" || data === null || Array.isArray(data))
    return null;
  const { title, style, sections } = data as Record<string, unknown>;
  if (!Array.isArray(sections)) return null;
  const parts: SongSection[] = [];
  for (const s of sections) {
    if (typeof s !== "object" || s === null) return null;
    const { part, lines } = s as Record<string, unknown>;
    const list =
      typeof lines === "string"
        ? lines.split("\n")
        : Array.isArray(lines)
          ? lines.filter((l): l is string => typeof l === "string")
          : [];
    parts.push({
      part: typeof part === "string" && part.trim() ? part.trim() : "Verse",
      lines: list.map((l) => l.trim()).filter(Boolean),
    });
  }
  if (!parts.some((p) => p.lines.length)) return null;
  return {
    title:
      typeof title === "string" && title.trim() ? title.trim() : fallbackTitle,
    ...(typeof style === "string" && style.trim() && { style: style.trim() }),
    sections: parts,
  };
}

/** Versuri simple: `[Chorus]`, `## Chorus` sau `Chorus:` pe un rând deschid o parte. */
function lyricsSong(text: string, fallbackTitle: string): Song | null {
  const sections: SongSection[] = [];
  let title = fallbackTitle;
  let current: SongSection | undefined;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^#\s+(.+)$/.exec(line);
    if (heading && !sections.length && !current) {
      title = heading[1]!.trim();
      continue;
    }
    const part =
      /^\[([^\]]+)\]$/.exec(line) ??
      /^##+\s*(.+)$/.exec(line) ??
      /^(intro|verse|strofa|strofă|chorus|refren|bridge|punte|outro)\s*\d*:$/i.exec(
        line,
      );
    if (part) {
      current = { part: part[1]!.trim(), lines: [] };
      sections.push(current);
      continue;
    }
    if (!current) {
      current = { part: "Verse", lines: [] };
      sections.push(current);
    }
    current.lines.push(line);
  }
  if (!sections.some((s) => s.lines.length)) return null;
  return { title, sections };
}

/** Promptul pentru modelul de muzică: stilul, titlul și versurile, pe părți. */
export function musicPrompt(song: Song): string {
  const lyrics = song.sections
    .map((s) => [`[${s.part}]`, ...s.lines].join("\n"))
    .join("\n\n");
  return [
    song.style ?? "An original song that fits the lyrics.",
    `Title: "${song.title}".`,
    "Sing exactly these lyrics, in this order, in their language:",
    "",
    lyrics,
  ].join("\n");
}

/**
 * Textul trimis de Lyria lângă audio: `# Titlu`, o descriere `> …` cu câmpuri
 * (`> duration_secs: 120`), apoi părțile `## Verse`, fiecare cu indicația `> …` și versurile.
 */
export function parsePerformedText(text: string): {
  title?: string;
  style?: string;
  sections: SongSection[];
  seconds?: number;
} {
  let title: string | undefined;
  const description: string[] = [];
  let seconds: number | undefined;
  const sections: SongSection[] = [];
  let current: SongSection | undefined;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1 && !current) {
      title = h1[1]!.trim();
      continue;
    }
    const h2 = /^##+\s*(.+)$/.exec(line);
    if (h2) {
      current = { part: h2[1]!.trim(), lines: [] };
      sections.push(current);
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      const body = quote[1]!.trim();
      const field = /^([a-z_]+):\s*(.+)$/.exec(body);
      if (field && !current) {
        if (field[1] === "duration_secs" && Number.isFinite(+field[2]!))
          seconds = +field[2]!;
        continue;
      }
      if (current)
        current.note = [current.note, body].filter(Boolean).join(" ");
      else description.push(body);
      continue;
    }
    if (current) current.lines.push(line);
  }
  return {
    ...(title && { title }),
    ...(description.length && { style: description.join(" ") }),
    sections,
    ...(seconds !== undefined && { seconds }),
  };
}

/** Versurile ca text (pentru jurnal și scenă): titlul, apoi părțile. */
export function songText(song: Song): string {
  return [
    song.title,
    ...song.sections
      .filter((s) => s.lines.length)
      .map((s) => [`[${s.part}]`, ...s.lines].join("\n")),
  ].join("\n\n");
}

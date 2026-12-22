// Secțiunile unui markdown (docs/kn-dsl.md §4, „Atributul file:”): `file: "x.md#Titlu"`
// leagă o intrare de bucata de sub un heading, nu de tot fișierul.

export interface Section {
  title: string;
  level: number;
  /** Rândul heading-ului (de la 1), în textul primit. */
  line: number;
  /** Unde începe heading-ul și unde se termină secțiunea (indici în text). */
  start: number;
  end: number;
}

/**
 * Cum se compară titlurile: fără spații în plus, fără majuscule, fără markdown
 * (`**`, `__`, `` ` ``) și fără numerotare („1.”, „IV.”), ca `intent: "Protecția Informației"`
 * să găsească „## 1. **PROTECȚIA INFORMAȚIEI**”.
 */
export function sectionKey(title: string): string {
  return title
    .replace(/\*\*|__|`/g, "")
    .replace(/^\s*(?:\d+|[IVXLC]+)[.)]\s+/u, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Heading-urile `#`…`######` dintr-un markdown, cu întinderea lor: o secțiune ține
 * până la următorul heading de același nivel sau mai sus. Blocurile de cod (```, ~~~)
 * nu au heading-uri.
 */
export function sectionsOf(md: string): Section[] {
  const heads: Omit<Section, "end">[] = [];
  let fence: string | undefined;
  let offset = 0;
  md.split("\n").forEach((raw, i) => {
    const line = raw.replace(/\r$/, "");
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (!fence) fence = f[1]![0]!;
      else if (f[1]![0] === fence) fence = undefined;
    } else if (!fence) {
      const h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      if (h && h[2])
        heads.push({
          title: h[2],
          level: h[1]!.length,
          line: i + 1,
          start: offset,
        });
    }
    offset += raw.length + 1;
  });
  return heads.map((h, i) => {
    const next = heads.slice(i + 1).find((o) => o.level <= h.level);
    return { ...h, end: next?.start ?? md.length };
  });
}

/**
 * Titlul fără subtitlu: „Cognitive Model — how it works” → „Cognitive Model”,
 * „Protecția Informației (Respect the sacred land)” → „Protecția Informației”.
 */
export function headOf(title: string): string {
  return title.split(/\s+[—–-]\s+|:\s+|\s+\(/u)[0]!;
}

/**
 * Secțiunea cu titlul dat (prima, dacă sunt mai multe). Dacă niciun heading nu are
 * exact titlul, se potrivește unul care începe cu el și continuă cu un subtitlu
 * („Cognitive Model — how it works, practically”, „Career: status”).
 */
export function findSection(md: string, title: string): Section | undefined {
  const key = sectionKey(title);
  const all = sectionsOf(md);
  return (
    all.find((s) => sectionKey(s.title) === key) ??
    all.find((s) => sectionKey(headOf(s.title)) === key)
  );
}

/** Textul fără bucățile date (secțiunile luate de alte intrări). */
export function withoutRanges(
  md: string,
  ranges: readonly { start: number; end: number }[],
): string {
  let out = "";
  let at = 0;
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    if (r.start > at) out += md.slice(at, r.start);
    at = Math.max(at, r.end);
  }
  return (out + md.slice(at)).replace(/\n{3,}/g, "\n\n").trim();
}

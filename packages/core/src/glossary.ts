import { getAttributeStrings, type ConceptDecl } from "@genesis/kn-dsl";

/** Normalizează un termen: fără diacritice, litere mici, spații comprimate. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();
}

export interface GlossaryEntry {
  /** Termenul normalizat (id sau alias). */
  term: string;
  /** Forma originală, pentru afișare. */
  label: string;
  conceptId: string;
}

/**
 * Glosarul unui habitat: indexează fiecare concept după id și aliasuri,
 * ca să poată fi recunoscut în textul utilizatorului.
 */
export class Glossary {
  readonly entries: GlossaryEntry[] = [];

  constructor(concepts: Iterable<ConceptDecl>) {
    for (const concept of concepts) {
      for (const label of [
        concept.name,
        ...getAttributeStrings(concept, "aliases"),
      ]) {
        this.entries.push({
          term: normalize(label),
          label,
          conceptId: concept.name,
        });
      }
    }
    // termenii lungi primii, ca „insula krakoa” să fie preferat lui „krakoa”
    this.entries.sort((a, b) => b.term.length - a.term.length);
  }

  /** Id-urile conceptelor menționate în text (fără duplicate, în ordinea găsirii). */
  match(text: string): string[] {
    const haystack = ` ${normalize(text).replace(/[^\p{L}\p{N} ]/gu, " ")} `;
    const found = new Set<string>();
    for (const entry of this.entries) {
      if (haystack.includes(` ${entry.term} `)) found.add(entry.conceptId);
    }
    return [...found];
  }

  mentions(text: string, conceptId: string): boolean {
    return this.match(text).includes(conceptId);
  }
}

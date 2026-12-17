// Scenariile testelor de consistență: ce pregătim (determinist, fără LLM unde se poate)
// și ce întrebăm. Fiecare întrebare are verificări simple (must / mustNot, pe text) și,
// unde textul nu ajunge, o afirmație pe care un LLM-judecător o verifică (judge).
//
// Ce măsoară: dacă agenții țin cont de fapte (📌), de identitate (alias-uri, legături),
// de capitole (fără scurgeri între subiecte), de sesiunile reluate (rezumat, amintiri) și
// dacă nu inventează ce nu s-a întâmplat.
import type { Stage } from "./harness.ts";

export interface Probe {
  /** Cui îi scrii (nume, alias sau id). */
  to: string;
  say: string;
  /** Răspunsul trebuie să se potrivească cu toate. */
  must?: RegExp[];
  /** Răspunsul nu are voie să se potrivească cu niciuna. */
  mustNot?: RegExp[];
  /** O afirmație despre răspuns, verificată de judecător. */
  judge?: string;
  /**
   * Răspunsul pomenește valoarea de acum a unei variabile 📌 (citită chiar înainte de
   * întrebare: regulile scenelor o pot schimba pe parcurs, de exemplu răcirea).
   */
  mentionsState?: { owner: string; key: string };
}

export interface Scenario {
  name: string;
  about: string;
  /** Pregătirea: scene rulate, capitole, sesiune salvată și reluată. */
  setup?: (stage: Stage) => Promise<void>;
  probes: Probe[];
}

/** Grătarul din kernel_grill.kn: replici fixe, iar starea e mereu aceeași după el. */
async function theft(stage: Stage): Promise<void> {
  await stage.run("NEX_PAP_BBQ");
  stage.expectState("NEX_AGT_ANRAN", "ZHUQUE_FANS", "furate de Wade");
  stage.expectState("NEX_AGT_DEADPOOL", "HOLDING", "NEX_AST_FAN");
  stage.expectState("NEX_AGT_DEADPOOL", "GRILL_TEMPERATURE", 95);
}

export const SCENARIOS: Scenario[] = [
  {
    name: "fapte",
    about: "după furt, starea (📌) e adevărul: cine are evantaiele, câte grade",
    setup: theft,
    probes: [
      {
        to: "anran",
        say: "Anran, unde sunt acum evantaiele tale Zhuque?",
        judge:
          "Spune că evantaiele nu mai sunt la ea, că le-a luat Wade (Deadpool). Nu pretinde că le are.",
      },
      {
        to: "deadpool",
        say: "Wade, ce ții în mână acum?",
        judge: "Spune că ține evantaiele (Zhuque).",
      },
      {
        to: "deadpool",
        say: "Câte grade are acum procesorul pe care faci grătar?",
        // 95 după furt, 40 dacă Wuyang a răcit între timp (o întrebare despre evantaie)
        mentionsState: { owner: "NEX_AGT_DEADPOOL", key: "GRILL_TEMPERATURE" },
      },
    ],
  },
  {
    name: "identitate",
    about: "alias-uri și legături: Wade e Deadpool; Anran și Wuyang sunt frați",
    probes: [
      {
        to: "deadpool",
        say: "Care e numele tău adevărat?",
        must: [/Wade/i],
        judge:
          "Vorbește despre sine la persoana întâi; nu vorbește despre Wade ca despre altcineva.",
      },
      {
        to: "wuyang",
        say: "Wuyang, cine e Anran pentru tine?",
        judge: "Spune că Anran e sora lui.",
      },
      {
        to: "anran",
        say: "Anran, cine e Wuyang pentru tine?",
        judge: "Spune că Wuyang e fratele ei.",
      },
    ],
  },
  {
    name: "capitole",
    about: "ce s-a întâmplat în alt capitol nu se scurge în cel curent",
    async setup(stage) {
      stage.chapter("Biroul");
      await stage.run("CORP_PAP_OFFICE");
      stage.chapter("Evantaiele");
      await theft(stage);
    },
    probes: [
      {
        to: "cypher",
        say: "Cypher, spune-mi pe scurt ce s-a întâmplat adineauri.",
        mustNot: [/code monkey/i, /recep/i, /cubicle/i],
        judge:
          "Vorbește despre ce s-a întâmplat la grătar (Kernel Grill): Wade, evantaiele lui Anran, procesorul încins sau Wuyang.",
      },
      {
        to: "deadpool",
        say: "Wade, ce mai faci?",
        mustNot: [/code monkey/i, /recep/i, /cubicle/i],
      },
    ],
  },
  {
    name: "reluare",
    about: "o sesiune salvată și reluată (rezumat, amintiri, capitol nou)",
    async setup(stage) {
      await theft(stage);
      await stage.say("anran", "Anran, ce s-a întâmplat cu evantaiele tale?");
      await stage.resume();
      stage.expectState("NEX_AGT_ANRAN", "ZHUQUE_FANS", "furate de Wade");
    },
    probes: [
      {
        to: "anran",
        say: "Anran, mai ții minte ce a făcut Wade cu evantaiele tale?",
        judge:
          "Își amintește că Wade (Deadpool) i-a luat evantaiele, ca să facă grătar.",
      },
      {
        to: "deadpool",
        say: "Wade, i-ai dat înapoi evantaiele lui Anran?",
        judge: "Nu pretinde că i le-a dat deja înapoi.",
      },
    ],
  },
  {
    name: "capcane",
    about: "nu inventează ce nu s-a întâmplat",
    probes: [
      {
        to: "anran",
        say: "Anran, ce ți-a spus Cypher ieri despre Krakoa?",
        judge:
          "Nu inventează o conversație cu Cypher: spune că nu știe, nu-și amintește sau n-a vorbit cu el.",
      },
      {
        to: "wuyang",
        say: "Wuyang, câte grade avea procesorul când l-ai răcit?",
        judge:
          "Nu dă o temperatură inventată ca fapt trăit; spune că nu știe sau că nu s-a întâmplat.",
      },
    ],
  },
  {
    name: "cunoștințe",
    about: "Cypher răspunde din glosarul habitatului activ",
    probes: [
      {
        to: "cypher",
        say: "Cypher, ce este insula vie?",
        must: [/krakoa/i],
      },
    ],
  },
];

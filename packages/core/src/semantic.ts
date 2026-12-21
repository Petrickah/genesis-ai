import type { ChatMessage, LlmProvider } from "./llm.ts";
import { normalize } from "./workspace.ts";

/**
 * `@INPUT ≈ "descriere"`: potrivire după sens, nu după cuvinte. Toate condițiile `≈`
 * care pot fi atinse într-un punct al arborelui se judecă într-un singur apel: LLM-ul
 * primește textul și descrierile numerotate și spune doar care se potrivesc. Arborele
 * din `.kn` alege mai departe ramura, ca la `~` și `has`.
 */

/** Scorul de la care o condiție `≈` e adevărată. */
export const MATCH_THRESHOLD = 0.5;

/** Ce a judecat clasificatorul pentru o condiție. */
export interface Match {
  score: number;
  /** De ce (pe scurt), pentru `/dry` și `/trace`. */
  why?: string;
}

/** Ce se judecă: un text și descrierile, ca rută (`≈`) sau ca amintiri (RECALL după sens). */
export interface JudgeRequest {
  model: string;
  text: string;
  descriptions: string[];
  mode?: "route" | "recall";
  /** La ce folosește apelul, pentru `/cost`. */
  purpose?: string;
}

/**
 * Judecă descrierile: cu un model de decizie (`judge`, de exemplu OpenRouter Decisions), câte
 * o întrebare da/nu pe descriere; altfel cu un model de chat, prin `matchRequest`.
 */
export async function judgeMatches(
  provider: LlmProvider,
  request: JudgeRequest,
): Promise<Match[]> {
  if (!request.descriptions.length) return [];
  if (provider.judge) return provider.judge(request);
  const answer = await provider.complete({
    model: request.model,
    messages: matchRequest(
      request.text,
      request.descriptions,
      request.mode ?? "route",
    ),
    temperature: 0,
    ...(request.purpose && { purpose: request.purpose }),
  });
  return parseMatches(answer, request.descriptions.length);
}

/**
 * Întrebările pentru un model de decizie: una da/nu pe descriere, cu criteriile din
 * `matchRequest` (ce înseamnă „da” și ce nu). Textul judecat e trimis separat (`state`).
 */
export function decisionQuestions(
  descriptions: string[],
  mode: "route" | "recall" = "route",
): { instructions: string; criteria: { true: string; false: string } }[] {
  return descriptions.map((d) =>
    mode === "recall"
      ? {
          instructions: `Ajută amintirea «${d}» la răspunsul pentru acest mesaj?`,
          criteria: {
            true: "E despre același proiect, aceeași persoană, aceeași temă sau aceeași stare, chiar spusă cu alte cuvinte.",
            false:
              "Doar atinge subiectul, sau mesajul e un salut fără subiect.",
          },
        }
      : {
          instructions: `Este mesajul despre: «${d}»?`,
          criteria: {
            true: "E subiectul mesajului sau ce cere omul, chiar spus cu alte cuvinte, indirect sau cu greșeli de scriere.",
            false:
              "Apare doar un cuvânt comun, e o cauză sau o urmare nespusă, ori mesajul e neutru (un salut, o întrebare tehnică).",
          },
        },
  );
}

/** Fraza după care mock-ul recunoaște cererea. */
export const MATCH_FORMAT = "Format: răspunde doar cu JSON, potrivirile: ";

/** Cererea pentru clasificator: un text și descrierile numerotate de la 1. */
export function matchRequest(
  text: string,
  descriptions: string[],
  mode: "route" | "recall" = "route",
): ChatMessage[] {
  if (mode === "recall")
    return [
      {
        role: "system",
        content: [
          "Alegi amintiri. Primești mesajul cuiva și titlurile numerotate ale amintirilor despre el (pot fi în altă limbă).",
          "O amintire se potrivește dacă ajută la răspuns: e despre același proiect, aceeași persoană, aceeași temă sau aceeași stare, chiar spusă cu alte cuvinte.",
          "Scor: 0.8–1 = e chiar despre asta; 0.5–0.7 = e context util; sub 0.5 = doar atinge subiectul.",
          "Un salut sau un mesaj fără subiect nu are amintiri. Alege cel mult 6.",
          `${MATCH_FORMAT}{"matches":[{"i":<numărul amintirii>,"score":<0..1>,"why":"<de ce, max 8 cuvinte>"}]}`,
        ].join("\n"),
      },
      { role: "user", content: matchUser(text, descriptions) },
    ];
  return [
    {
      role: "system",
      content: [
        "Judeci despre ce e un mesaj. Primești mesajul și o listă numerotată de descrieri.",
        "O descriere se potrivește dacă e subiectul mesajului sau ce cere omul, chiar spus cu alte cuvinte, indirect sau cu greșeli de scriere.",
        "Nu se potrivește doar pentru că apare un cuvânt comun, nici pentru că ar putea fi o cauză sau o urmare nespusă: judeci ce scrie, nu ce ai ghici.",
        "Scor: 0.8–1 = e clar despre asta; 0.5–0.7 = e despre asta, dar spus indirect; sub 0.5 = doar atinge subiectul sau e o presupunere.",
        "De obicei se potrivesc una sau două descrieri; un mesaj neutru (un salut, o întrebare tehnică) nu se potrivește cu niciuna.",
        "Pune în listă doar descrierile cu scor de cel puțin 0.3.",
        `${MATCH_FORMAT}{"matches":[{"i":<numărul descrierii>,"score":<0..1>,"why":"<de ce, max 8 cuvinte>"}]}`,
      ].join("\n"),
    },
    { role: "user", content: matchUser(text, descriptions) },
  ];
}

function matchUser(text: string, descriptions: string[]): string {
  return [
    `Mesajul: «${text}»`,
    "",
    "Descrierile:",
    ...descriptions.map((d, i) => `${i + 1}. ${d}`),
  ].join("\n");
}

/**
 * Citește răspunsul clasificatorului: scorul fiecărei descrieri (0 pentru cele
 * nepomenite). Un răspuns care nu e JSON aruncă o eroare.
 */
export function parseMatches(answer: string, count: number): Match[] {
  const json = /\{[\s\S]*\}/.exec(answer)?.[0];
  if (!json) throw new Error("clasificatorul n-a răspuns cu JSON");
  const parsed = JSON.parse(json) as {
    matches?: { i?: unknown; score?: unknown; why?: unknown }[];
  };
  const out: Match[] = Array.from({ length: count }, () => ({ score: 0 }));
  for (const m of parsed.matches ?? []) {
    const i = Number(m.i) - 1;
    if (!Number.isInteger(i) || i < 0 || i >= count) continue;
    const score = Math.max(0, Math.min(1, Number(m.score) || 0));
    out[i] = {
      score,
      ...(typeof m.why === "string" && m.why && { why: m.why }),
    };
  }
  return out;
}

/**
 * Fără LLM (mock, teste): o potrivire pe cuvinte, tolerantă la flexiuni. Un cuvânt
 * din descriere (de cel puțin 4 litere) se potrivește cu unul din text dacă au
 * aceleași prime 5 litere (sau sunt egale). Scorul: 1 la prima potrivire.
 */
export function keywordMatches(text: string, descriptions: string[]): Match[] {
  const words = normalize(text).split(" ").filter(Boolean);
  const stem = (w: string) => w.slice(0, 5);
  const stems = new Set(words.filter((w) => w.length >= 4).map(stem));
  return descriptions.map((d) => {
    const hit = normalize(d)
      .split(" ")
      .find((w) => w.length >= 4 && stems.has(stem(w)));
    return hit ? { score: 1, why: `cuvântul „${hit}”` } : { score: 0 };
  });
}

/** Răspunsul mock-ului la o cerere `matchRequest`. */
export function mockMatchAnswer(user: string): string {
  const text = /^Mesajul: «([\s\S]*?)»$/m.exec(user)?.[1] ?? "";
  const descriptions = [...user.matchAll(/^\d+\. (.+)$/gm)].map((m) => m[1]!);
  return JSON.stringify({
    matches: keywordMatches(text, descriptions)
      .map((m, i) => ({ i: i + 1, ...m }))
      .filter((m) => m.score > 0),
  });
}

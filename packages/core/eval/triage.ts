// Cât de bine nimerește clasificatorul pentru `≈`: `pnpm eval:triere [--runs 3] [--model ...]`.
// Cu un model local: GENESIS_TRIAGE_URL=http://localhost:11434/v1 pnpm eval:triere --model qwen2.5:7b
// Cu un model de decizie OpenRouter: pnpm eval:triere --decisions upstage/solar-decide
// Fiecare caz: un mesaj și descrierile care ar trebui să se potrivească (din aceeași listă).
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  createMatcher,
  createProvider,
  judgeMatches,
  MATCH_THRESHOLD,
} from "../src/index.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
if (existsSync(join(ROOT, ".env"))) process.loadEnvFile(join(ROOT, ".env"));

const { values } = parseArgs({
  options: {
    runs: { type: "string", default: "3" },
    model: { type: "string" },
    decisions: { type: "string" },
  },
});

/** Condițiile, ca într-un consiliu: fiecare descrie când intervine cineva. */
const DESCRIPTIONS = [
  "oboseală, epuizare, nevoia de pauză", // 1
  "stres, haos, prea multe lucruri deodată", // 2
  "un termen limită, livrarea unui proiect, blocaje", // 3
  "bani, salariu, costuri, dacă merită financiar", // 4
  "procrastinare, amânare, nu mă apuc de ceva", // 5
  "o decizie grea, un conflict, o criză", // 6
  "o sesiune de joc, meciuri pierdute, tilt", // 7
  "somn, ora de culcare, trezirea", // 8
];

// expect: ce trebuie să se potrivească; also: ce e acceptabil în plus (o nuanță reală)
const CASES: { say: string; expect: number[]; also?: number[] }[] = [
  {
    say: "nu mai pot, sunt terminat după săptămâna asta",
    expect: [1],
    also: [2],
  },
  {
    say: "am zece tab-uri deschise și toată lumea vrea ceva de la mine",
    expect: [2],
    also: [1],
  },
  {
    say: "vineri trebuie predat și încă n-am început testele",
    expect: [3],
    also: [2, 5],
  },
  {
    say: "oferta e cu 20% mai mult, dar e la două ore de mers",
    expect: [4],
    also: [6],
  },
  { say: "tot zic că mă apuc de CV de o lună", expect: [5] },
  { say: "nu știu dacă să-i spun șefului sau să tac", expect: [6] },
  { say: "al treilea meci pierdut la rând din cauza echipei", expect: [7] },
  { say: "e 2 noaptea și încă scrollez", expect: [8], also: [1, 5] },
  { say: "salut, ce mai faci?", expect: [] },
  { say: "explică-mi cum funcționează un parser Peggy", expect: [] },
  { say: "sunt praf, mi-e lene să mai deschid laptopul", expect: [1, 5] },
  { say: "am pierdut 2 runde, mai joc una?", expect: [7] },
];

const base = createProvider();
if (base.name === "mock" && !process.env.GENESIS_TRIAGE_URL?.trim()) {
  console.error(
    "Trierea are nevoie de un model real: OPENROUTER_API_KEY, GENESIS_LLM_URL sau GENESIS_TRIAGE_URL.",
  );
  process.exit(1);
}
const matcher = createMatcher(
  base,
  values.decisions
    ? { ...process.env, GENESIS_TRIAGE_DECISIONS: values.decisions }
    : process.env,
);
const model =
  values.model ??
  process.env.GENESIS_TRIAGE_MODEL ??
  process.env.GENESIS_MODEL ??
  "openai/gpt-6-luna";
const runs = Math.max(1, Number(values.runs) || 1);
console.log(
  `Triere ≈ · ${matcher.name}${matcher.judge ? "" : ` · ${model}`} · ${CASES.length} cazuri × ${runs} rulări\n`,
);

let correct = 0;
let total = 0;
const times: number[] = [];
for (const c of CASES) {
  const outcomes: string[] = [];
  let ok = 0;
  for (let r = 0; r < runs; r++) {
    const started = Date.now();
    let got: number[];
    try {
      got = (
        await judgeMatches(matcher, {
          model,
          text: c.say,
          descriptions: DESCRIPTIONS,
        })
      )
        .map((m, i) => (m.score >= MATCH_THRESHOLD ? i + 1 : 0))
        .filter(Boolean);
    } catch (err) {
      outcomes.push(`eroare: ${(err as Error).message}`);
      total++;
      continue;
    }
    times.push(Date.now() - started);
    const allowed = [...c.expect, ...(c.also ?? [])];
    const same =
      c.expect.every((i) => got.includes(i)) &&
      got.every((i) => allowed.includes(i));
    if (same) ok++;
    total++;
    outcomes.push(`[${got.join(",")}]`);
  }
  correct += ok;
  const mark = ok === runs ? "✓" : ok ? "~" : "✗";
  console.log(
    `${mark} ${ok}/${runs}  aștept [${c.expect.join(",")}]${c.also ? ` (+ poate [${c.also.join(",")}])` : ""}, am primit ${outcomes.join(" ")}  «${c.say}»`,
  );
}
const avg = times.length
  ? Math.round(times.reduce((a, b) => a + b, 0) / times.length)
  : 0;
const usage = matcher.usage?.entries() ?? [];
const cost = usage.reduce((a, u) => a + (u.cost ?? 0), 0);
const tokens = usage.reduce((a, u) => a + u.prompt + u.completion, 0);
const priced = usage.some((u) => u.cost !== undefined);
console.log(
  `\nCorecte: ${correct}/${total} (${Math.round((100 * correct) / Math.max(1, total))}%) · timp mediu pe apel: ${avg} ms` +
    (usage.length
      ? ` · ${tokens} tokeni${priced ? ` · cost $${cost.toFixed(6)}` : ""}`
      : ""),
);

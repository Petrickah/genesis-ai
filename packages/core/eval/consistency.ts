// Testele de consistență cu modelul real: `pnpm eval [--runs 3] [--only fapte,capcane]
// [--model ...] [--judge-model ...]`. Fiecare scenariu rulează de --runs ori (modelul nu e
// determinist: contează cât de des iese bine, nu o singură dată). Raportul ajunge în
// consolă și în eval-results/<data>.json, ca să compari rulările între ele.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { OpenRouterProvider } from "../src/index.ts";
import { runScenario, type ScenarioResult } from "./harness.ts";
import { SCENARIOS } from "./scenarios.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
if (existsSync(join(ROOT, ".env"))) process.loadEnvFile(join(ROOT, ".env"));

const { values } = parseArgs({
  options: {
    runs: { type: "string", default: "3" },
    only: { type: "string" },
    model: { type: "string" },
    "judge-model": { type: "string" },
  },
});
const key = process.env.OPENROUTER_API_KEY?.trim();
if (!key) {
  console.error(
    "Testele de consistență au nevoie de modelul real: OPENROUTER_API_KEY în .env.",
  );
  process.exit(1);
}
const model = values.model ?? process.env.GENESIS_MODEL ?? "openai/gpt-4o-mini";
const judgeModel = values["judge-model"] ?? model;
const runs = Math.max(1, Number(values.runs) || 1);
const only = values.only?.split(",").map((s) => s.trim());
const scenarios = SCENARIOS.filter((s) => !only || only.includes(s.name));
if (!scenarios.length) {
  console.error(
    `Niciun scenariu: ${only?.join(", ")}. Sunt: ${SCENARIOS.map((s) => s.name).join(", ")}.`,
  );
  process.exit(1);
}

const llm = new OpenRouterProvider(key);
const opts = {
  llm,
  model,
  judge: llm,
  judgeModel,
  source: join(ROOT, "docs/examples"),
};
console.log(
  `Consistență · ${model} (judecător: ${judgeModel}) · ${scenarios.length} scenarii × ${runs} rulări\n`,
);

// scenariile și rulările în paralel: fiecare are workspace-ul lui
const started = Date.now();
const results = await Promise.all(
  scenarios.map(async (scenario) => ({
    scenario,
    runs: await Promise.all(
      Array.from({ length: runs }, () =>
        runScenario(scenario, opts).catch((err: unknown): ScenarioResult => ({
          name: scenario.name,
          setupError: err instanceof Error ? err.message : String(err),
          probes: [],
        })),
      ),
    ),
  })),
);

let passed = 0;
let total = 0;
for (const { scenario, runs: done } of results) {
  console.log(`■ ${scenario.name} — ${scenario.about}`);
  for (const r of done.filter((r) => r.setupError))
    console.log(`  ⚠ pregătirea a eșuat: ${r.setupError}`);
  scenario.probes.forEach((probe, i) => {
    const answers = done.flatMap((r) => (r.probes[i] ? [r.probes[i]] : []));
    const ok = answers.filter((a) => a.pass).length;
    passed += ok;
    total += done.length;
    const mark = ok === done.length ? "✓" : ok === 0 ? "✗" : "~";
    console.log(`  ${mark} ${ok}/${done.length}  ${probe.to}: ${probe.say}`);
    // un răspuns picat, ca exemplu: ce a zis și de ce n-a trecut
    const failed = answers.find((a) => !a.pass);
    if (failed) {
      console.log(`      → ${oneLine(failed.answer, 220)}`);
      for (const n of failed.notes) console.log(`        ${oneLine(n, 200)}`);
    }
  });
  console.log();
}
const rate = total ? Math.round((passed / total) * 100) : 0;
console.log(
  `Total: ${passed}/${total} (${rate}%) · ${Math.round((Date.now() - started) / 1000)}s`,
);

const dir = join(ROOT, "eval-results");
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const file = join(dir, `${stamp}.json`);
writeFileSync(
  file,
  JSON.stringify(
    {
      date: new Date().toISOString(),
      model,
      judgeModel,
      runs,
      passed,
      total,
      scenarios: results.map(({ scenario, runs: done }) => ({
        name: scenario.name,
        runs: done,
      })),
    },
    null,
    2,
  ),
);
console.log(`Raport: ${file}`);

function oneLine(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

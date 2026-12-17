// Scenariile testelor de consistență, fără LLM: pregătirea trebuie să meargă (altfel
// `pnpm eval` ar măsura nimic), iar agenții întrebați trebuie să existe.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { check, runScenario } from "../eval/harness.ts";
import { SCENARIOS } from "../eval/scenarios.ts";
import { loadWorkspace, MockProvider } from "../src/index.ts";

const EXAMPLES = fileURLToPath(
  new URL("../../../docs/examples", import.meta.url),
);
const opts = {
  llm: new MockProvider(),
  model: "test",
  judge: {
    name: "judecător",
    complete: async () => '{"pass": true, "why": "ok"}',
  },
  judgeModel: "test",
  source: EXAMPLES,
};

describe("testele de consistență (fără LLM)", () => {
  it("agenții întrebați există", async () => {
    const ws = await loadWorkspace(EXAMPLES);
    for (const s of SCENARIOS)
      for (const p of s.probes)
        assert.ok(ws.findAgent(p.to), `${s.name}: nu găsesc «${p.to}»`);
  });

  for (const scenario of SCENARIOS)
    it(`pregătirea: ${scenario.name}`, async () => {
      const r = await runScenario(scenario, opts);
      assert.equal(r.setupError, undefined);
      assert.equal(r.probes.length, scenario.probes.length);
      assert.ok(r.probes.every((p) => p.answer.trim()));
    });

  it("verificările: must, mustNot și judecătorul", async () => {
    const probe = { to: "x", say: "?", must: [/95/], mustNot: [/birou/] };
    assert.deepEqual(await check(probe, "are 95 de grade", opts), {
      pass: true,
      notes: [],
    });
    const bad = await check(probe, "la birou e cald", opts);
    assert.equal(bad.pass, false);
    assert.deepEqual(bad.notes, ["lipsește /95/", "conține /birou/"]);
    const judged = await check(
      { to: "x", say: "?", judge: "ceva" },
      "răspuns",
      {
        judge: {
          name: "j",
          complete: async () => '```json\n{"pass": false, "why": "nu"}\n```',
        },
        judgeModel: "t",
      },
    );
    assert.deepEqual(judged, { pass: false, notes: ["judecător: nu"] });
    assert.equal((await check(probe, "  ", opts)).pass, false);
  });
});

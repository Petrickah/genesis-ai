import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  createMatcher,
  DecisionsProvider,
  judgeMatches,
  loadWorkspace,
  MockProvider,
  Runtime,
} from "../src/index.ts";

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: {
    model: string;
    state: string;
    questions: Record<
      string,
      { type: string; instructions: string; criteria?: unknown }
    >;
  };
}

/** Un `fetch` fals: răspunde cu P(da) după un cuvânt din întrebare, ține minte cererile. */
function fakeFetch(
  yes: (instructions: string, state: string) => number,
  sent: Sent[],
  statuses: number[] = [],
): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Sent["body"];
    sent.push({
      url,
      headers: init.headers as Record<string, string>,
      body,
    });
    const status = statuses.shift() ?? 200;
    if (status !== 200)
      return new Response(
        JSON.stringify({ error: { message: "prea repede" } }),
        {
          status,
          headers: { "retry-after": "0" },
        },
      );
    const answers = Object.fromEntries(
      Object.entries(body.questions).map(([k, q]) => [
        k,
        { type: "noul", noul: yes(q.instructions, body.state) },
      ]),
    );
    return new Response(
      JSON.stringify({
        model: `${body.model}-20261001`,
        answers,
        usage: { input_tokens: 120, output_tokens: 3, cost: 0.000006 },
      }),
      { status: 200 },
    );
  }) as typeof fetch;
}

describe("OpenRouter Decisions: un model de decizie pentru ≈", () => {
  it("o cerere: mesajul ca state, o întrebare noul pe descriere; scorul = P(da); costul în /cost", async () => {
    const sent: Sent[] = [];
    const judge = new DecisionsProvider({
      key: "k",
      model: "upstage/solar-decide",
      fetcher: fakeFetch((q) => (q.includes("porți") ? 0.91 : 0.04), sent),
    });
    const found = await judgeMatches(judge, {
      model: "ignorat",
      text: "cum se deschid porțile?",
      descriptions: ["porți și călătorii", "Gala de la Hellfire"],
    });
    assert.deepEqual(
      found.map((m) => m.score),
      [0.91, 0.04],
    );
    assert.equal(sent.length, 1);
    const [req] = sent;
    assert.equal(req!.url, "https://openrouter.ai/api/v1/decisions");
    assert.equal(req!.headers.Authorization, "Bearer k");
    assert.equal(req!.body.model, "upstage/solar-decide");
    assert.equal(req!.body.state, "cum se deschid porțile?");
    assert.deepEqual(Object.keys(req!.body.questions), ["d1", "d2"]);
    assert.equal(req!.body.questions.d1!.type, "noul");
    assert.match(req!.body.questions.d1!.instructions, /«porți și călătorii»/);
    const [row] = judge.usage.entries();
    assert.equal(row!.purpose, "triere");
    assert.equal(row!.model, "upstage/solar-decide-20261001");
    assert.equal(row!.prompt, 120);
    assert.equal(row!.cost, 0.000006);
  });

  it("la 429 reîncearcă; altă eroare se vede; nu scrie text", async () => {
    const sent: Sent[] = [];
    const judge = new DecisionsProvider({
      key: "k",
      model: "m",
      fetcher: fakeFetch(() => 0.7, sent, [429]),
    });
    const found = await judge.judge({
      model: "m",
      text: "x",
      descriptions: ["a"],
    });
    assert.equal(found[0]!.score, 0.7);
    assert.equal(sent.length, 2);
    const broken = new DecisionsProvider({
      key: "k",
      model: "m",
      fetcher: fakeFetch(() => 0, [], [400]),
    });
    await assert.rejects(
      broken.judge({ model: "m", text: "x", descriptions: ["a"] }),
      /decisions · m 400: prea repede/,
    );
    await assert.rejects(broken.complete(), /nu scrie text/);
  });

  it("GENESIS_TRIAGE_DECISIONS alege modelul de decizie; fără cheie, rămâne providerul agenților", () => {
    const base = new MockProvider();
    const chosen = createMatcher(base, {
      GENESIS_TRIAGE_DECISIONS: "upstage/solar-decide",
      OPENROUTER_API_KEY: "k",
    });
    assert.ok(chosen instanceof DecisionsProvider);
    assert.equal(chosen.name, "decisions · upstage/solar-decide");
    assert.equal(
      createMatcher(base, { GENESIS_TRIAGE_DECISIONS: "upstage/solar-decide" }),
      base,
    );
  });

  it("în runtime: ramurile ≈ se judecă printr-un singur apel de decizie", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-decisions-"));
    writeFileSync(
      join(dir, "index.kn"),
      `👤(agent: "Storm", id: @KRK_AGT_STORM) {
    🔀(on: "INPUT") {
        ⚓️(condition: @INPUT ≈ "porți și călătorii între insule") { 💬(to: @USER) { 📝[ "Despre porți." ] } }
        ⚓️(condition: @INPUT ≈ "Gala de la Hellfire") { 💬(to: @USER) { 📝[ "Despre Gală." ] } }
        ⚓️ { 💬(to: @USER) }
    }
}
`,
    );
    const ws = await loadWorkspace(dir);
    const sent: Sent[] = [];
    const rt = new Runtime(ws, {
      llm: new MockProvider(),
      defaultModel: "t",
      matcher: new DecisionsProvider({
        key: "k",
        model: "upstage/solar-decide",
        fetcher: fakeFetch((q) => (q.includes("Gala") ? 0.88 : 0.1), sent),
      }),
    });
    await rt.start();
    const r = await rt.input(ws.findAgent("Storm")!, "ce port la petrecere?");
    const trace = r.trace.join("\n");
    assert.equal(sent.length, 1);
    assert.equal(Object.keys(sent[0]!.body.questions).length, 2);
    assert.match(trace, /≈ triere \(decisions · upstage\/solar-decide\)/);
    assert.match(
      trace,
      /ramura 2\/3 \(@INPUT ≈ "Gala de la Hellfire"\) \[≈ 0\.88\]/,
    );
  });
});

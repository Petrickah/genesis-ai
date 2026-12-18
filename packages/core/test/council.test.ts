import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  loadWorkspace,
  MockProvider,
  Runtime,
  UsageMeter,
  type CompletionRequest,
  type LlmProvider,
} from "../src/index.ts";

/**
 * Un consiliu mic: Cypher deschide ședința (📡 COUNCIL, cel mult 2 participanți),
 * trei membri scriu bilete, Cypher le compilează, Wade închide cu o glumă.
 */
function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-council-"));
  mkdirSync(join(dir, "agents"));
  writeFileSync(
    join(dir, "index.kn"),
    `📄(paper: "W", id: @W) {
    📄(paper: "Cypher", file: "cypher.kn")
    📄(paper: "Agents", file: "agents/")
    📄(paper: "Consiliu", file: "consiliu.kn")
}
`,
  );
  writeFileSync(
    join(dir, "consiliu.kn"),
    `🛰️(listener: "Consiliul", id: @T_LST_COUNCIL) [ @T_AGT_STORM, @T_AGT_KATE, @T_AGT_SHAW ]
`,
  );
  writeFileSync(
    join(dir, "cypher.kn"),
    `➡️ 👤(agent: "Cypher", id: @T_AGT_CYPHER) {
    🔀(on: "INPUT") {
        ⚓️(condition: @INPUT ~ "ședință") {
            ➡️ 📡(event: "COUNCIL", listener: @T_LST_COUNCIL, max: 2)
            ➡️ 💬(type: "Reply", to: @USER) {
                📝[ "Compilează biletele din Date.notes." ]
            }
            ➡️ 📡(event: "COUNCIL_END")
        }
        ⚓️ {
            ➡️ 💬(type: "Reply", to: @USER) { 📂[ "altfel" ] }
        }
    }
}
`,
  );
  for (const [name, about] of [
    ["Storm", "stres, haos"],
    ["Kate", "termene, livrare"],
    ["Shaw", "bani, profit"],
  ] as const)
    writeFileSync(
      join(dir, `agents/${name.toLowerCase()}.kn`),
      `👤(agent: "${name}", id: @T_AGT_${name.toUpperCase()}) {
    ⚓️(event: "COUNCIL", condition: @INPUT ≈ "${about}") {
        ➡️ 💬(type: "Note", to: @T_AGT_CYPHER) {
            📝[ "Biletul tău, o frază." ]
        }
    }
}
`,
    );
  writeFileSync(
    join(dir, "agents/wade.kn"),
    `👤(agent: "Wade", id: @T_AGT_WADE) {
    ⚓️(event: "COUNCIL_END") {
        ➡️ 💬(type: "Reply", to: @USER) { 📂[ "gluma ședinței" ] }
    }
}
`,
  );
  return dir;
}

/**
 * Un LLM de test: trierea dă scoruri fixe, biletele răspund după o pauză (ca să se
 * vadă că se scriu în paralel), restul răspunde „sinteza”.
 */
function llm(scores: Record<string, number>, delay = 30) {
  const calls: CompletionRequest[] = [];
  let running = 0;
  let peak = 0;
  const provider: LlmProvider & { usage: UsageMeter } = {
    name: "test",
    usage: new UsageMeter(),
    async complete(req) {
      calls.push(req);
      const user = req.messages.at(-1)!.content;
      if (req.purpose === "triere") {
        const descriptions = [...user.matchAll(/^(\d+)\. (.+)$/gm)];
        return JSON.stringify({
          matches: descriptions.map((m) => ({
            i: Number(m[1]),
            score: scores[m[2]!] ?? 0,
          })),
        });
      }
      if (req.purpose === "bilet") {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, delay));
        running--;
        const who = /^Ești (.+)\.$/m.exec(req.messages[0]!.content)?.[1];
        return `bilet de la ${who}`;
      }
      return "sinteza";
    },
  };
  return { provider, calls, peak: () => peak };
}

describe("ședința Consiliului: bilete", () => {
  it("biletele se scriu în paralel, ajung la Cypher și apar după sinteza lui", async () => {
    const ws = await loadWorkspace(workspace());
    assert.deepEqual(ws.problems, []);
    const { provider, calls, peak } = llm({
      "stres, haos": 0.7,
      "termene, livrare": 0.9,
      "bani, profit": 0.6,
    });
    const rt = new Runtime(ws, { llm: provider, defaultModel: "t" });
    const r = await rt.input(
      ws.findAgent("cypher")!,
      "ședință: lansarea e vineri și sunt stresat",
    );
    // max: 2 → Kate (0.9) și Storm (0.7); Shaw (0.6) rămâne pe dinafară
    assert.deepEqual(
      r.messages.map(
        (m) =>
          `${m.from} → ${m.to}${m.type === "Note" ? " (bilet)" : ""}: ${m.text}`,
      ),
      [
        "Cypher → utilizator: sinteza",
        "Storm → Cypher (bilet): bilet de la Storm",
        "Kate → Cypher (bilet): bilet de la Kate",
        "Wade → utilizator: gluma ședinței",
      ],
    );
    assert.ok(r.trace.some((t) => t.includes("doar primii 2; nu intră: Shaw")));
    assert.equal(peak(), 2, "cele două bilete s-au scris în același timp");
    // Cypher primește biletele în Date.notes
    const synthesis = calls.find((c) => c.purpose === "agent")!;
    const system = synthesis.messages[0]!.content;
    assert.match(system, /Ai primit bilete de la alți agenți \(Date\.notes\)/);
    const data = JSON.parse(system.split("Date:\n")[1]!) as {
      notes: { from: string; text: string }[];
    };
    assert.deepEqual(data.notes, [
      { from: "Storm", text: "bilet de la Storm" },
      { from: "Kate", text: "bilet de la Kate" },
    ]);
    // o singură triere pentru toți membrii
    assert.equal(calls.filter((c) => c.purpose === "triere").length, 1);
  });

  it("un bilet pe care nu-l citește nimeni apare la final; unul eșuat nu oprește ședința", async () => {
    const dir = workspace();
    // Cypher nu mai răspunde după ședință: biletele rămân nelivrate până la final
    writeFileSync(
      join(dir, "cypher.kn"),
      `➡️ 👤(agent: "Cypher", id: @T_AGT_CYPHER) {
    🔀(on: "INPUT") {
        ⚓️ { ➡️ 📡(event: "COUNCIL", listener: @T_LST_COUNCIL) }
    }
}
`,
    );
    const ws = await loadWorkspace(dir);
    const { provider } = llm({ "stres, haos": 0.9, "bani, profit": 0.9 });
    const failing: LlmProvider = {
      name: "test",
      async complete(req) {
        if (
          req.purpose === "bilet" &&
          req.messages[0]!.content.includes("Ești Shaw.")
        )
          throw new Error("timeout");
        return provider.complete(req);
      },
    };
    const rt = new Runtime(ws, { llm: failing, defaultModel: "t" });
    const r = await rt.input(ws.findAgent("cypher")!, "criză de bani și stres");
    assert.deepEqual(
      r.messages.map((m) => `${m.from}: ${m.text}`),
      [
        "Storm: bilet de la Storm",
        "Shaw: (biletul n-a putut fi scris: timeout)",
      ],
    );
    assert.ok(
      r.trace.some((t) =>
        t.includes("⚠ biletul lui Shaw n-a putut fi scris: timeout"),
      ),
    );
  });
});

describe("/cost: socoteala", () => {
  it("adună apelurile pe scop și model, cu tokeni și cost", () => {
    const meter = new UsageMeter();
    meter.add({
      purpose: "agent",
      model: "m",
      prompt: 100,
      completion: 20,
      cost: 0.001,
    });
    meter.add({
      purpose: "agent",
      model: "m",
      prompt: 50,
      completion: 10,
      cost: 0.002,
    });
    meter.add({
      purpose: "triere",
      model: "mic",
      prompt: 30,
      completion: 5,
      estimated: true,
    });
    const [agent, triage] = meter.entries();
    assert.deepEqual(agent, {
      purpose: "agent",
      model: "m",
      calls: 2,
      prompt: 150,
      completion: 30,
      cost: 0.003,
    });
    assert.equal(triage!.estimated, true);
    assert.equal(triage!.cost, undefined);
    meter.reset();
    assert.deepEqual(meter.entries(), []);
  });

  it("mock-ul ține socoteala cu tokeni estimați; runtime-ul spune scopul", async () => {
    const ws = await loadWorkspace(workspace());
    const mock = new MockProvider();
    const rt = new Runtime(ws, { llm: mock, defaultModel: "t" });
    await rt.input(
      ws.findAgent("cypher")!,
      "ședință: am termene și bani puțini",
    );
    const purposes = mock.usage
      .entries()
      .map((r) => r.purpose)
      .sort();
    assert.deepEqual(purposes, ["agent", "bilet", "triere"]);
    assert.ok(mock.usage.entries().every((r) => r.estimated && r.cost === 0));
  });

  it("un server compatibil OpenAI: tokenii și costul din răspuns", async () => {
    const { OpenAICompatibleProvider } = await import("../src/index.ts");
    const original = globalThis.fetch;
    let body: Record<string, unknown> = {};
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "ok" } }],
          usage: { prompt_tokens: 12, completion_tokens: 3, cost: 0.00042 },
        }),
      );
    }) as typeof fetch;
    try {
      const p = new OpenAICompatibleProvider({
        url: "http://x/v1",
        extra: { usage: { include: true } },
      });
      await p.complete({
        model: "m",
        messages: [{ role: "user", content: "salut" }],
        purpose: "agent",
      });
      assert.deepEqual(body.usage, { include: true });
      assert.deepEqual(p.usage.entries(), [
        {
          purpose: "agent",
          model: "m",
          calls: 1,
          prompt: 12,
          completion: 3,
          cost: 0.00042,
        },
      ]);
    } finally {
      globalThis.fetch = original;
    }
  });
});

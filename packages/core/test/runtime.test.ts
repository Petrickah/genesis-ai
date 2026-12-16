import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { loadWorkspace, MockProvider } from "../src/index.ts";

const root = fileURLToPath(
  new URL("../../../examples/krakoa", import.meta.url),
);

describe("workspace", () => {
  it("încarcă agenți, habitate și glosar", async () => {
    const ws = await loadWorkspace(root);
    assert.deepEqual(ws.problems, []);
    assert.deepEqual([...ws.agents.keys()], ["Cypher"]);
    const mutants = ws.habitats.get("mutants");
    assert.ok(mutants);
    assert.equal(mutants.concepts.size, 3);
    assert.equal(mutants.papers.size, 1);
    assert.deepEqual(
      mutants.glossary.match("Ce e insula vie? Dar porțile krakoane?").sort(),
      ["krakoa", "portal"],
    );
  });
});

describe("behavior tree", () => {
  const run = async (input: string) => {
    const ws = await loadWorkspace(root);
    const agent = ws.agents.get("Cypher")!;
    return agent.run(input, {
      habitat: ws.habitats.get("mutants")!,
      llm: new MockProvider(),
      defaultModel: "test",
    });
  };

  it("alege ramura care recunoaște un concept din glosar", async () => {
    const result = await run("Ce este insula vie?");
    assert.equal(result.status, "success");
    assert.match(result.output, /Sarcina: Explică folosind conceptele/);
    assert.match(result.output, /Context:/);
    assert.ok(
      result.trace.some((t) => t.includes("❓ input has 💡krakoa → ✓")),
    );
  });

  it("ramura de traducere", async () => {
    const result = await run("tradu: hello world");
    assert.match(result.output, /Sarcina: Tradu în română/);
  });

  it("ramura implicită", async () => {
    const result = await run("salut");
    assert.match(result.output, /Sarcina: Răspunde la cererea utilizatorului/);
  });
});

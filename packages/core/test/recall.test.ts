import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  loadWorkspace,
  MockProvider,
  Runtime,
  type CompletionRequest,
} from "../src/index.ts";

function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-recall-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

/** O memorie mică: amintiri ca concepte, cu legături între ele. */
const MEMORIE = `📄(paper: "Memorie", id: @T_HAB_MEMORIE) {
    🧠(concept: "Cerebro upgrade plan", id: @T_MEM_CEREBRO) {
        🔗(tip: "Derivat din") [ @T_MEM_PORTI ]
        📝[ "Cerebro primește un nou nucleu de calcul." ]
    }
    🧠(concept: "Krakoa gate network", id: @T_MEM_PORTI) {
        📝[ "Porțile leagă insula de restul lumii." ]
    }
    🧠(concept: "Hellfire Gala guest list", id: @T_MEM_GALA) {
        📝[ "Lista invitaților e secretă." ]
    }
}
`;

function storm(step: string): string {
  return `👤(agent: "Storm", id: @T_AGT_STORM) {
    📝[ "Storm." ]
    🔀(on: "INPUT") {
        ⚓️ {
            ${step}
            ➡️ 💬(type: "Reply", to: @USER) { 📝[ "Spune." ] }
        }
    }
}
`;
}

async function run(step: string, input: string) {
  const ws = await loadWorkspace(
    workspace({
      "index.kn": `📄(paper: "W", id: @W) {
    📄(paper: "Agenți", file: "agents/")
    📄(paper: "Memorie", file: "memorie.kn")
}
`,
      "memorie.kn": MEMORIE,
      "agents/storm.kn": storm(step),
    }),
  );
  assert.deepEqual(ws.problems, []);
  const calls: CompletionRequest[] = [];
  const provider = new MockProvider();
  const complete = provider.complete.bind(provider);
  provider.complete = (req) => {
    calls.push(req);
    return complete(req);
  };
  const rt = new Runtime(ws, { llm: provider, defaultModel: "t" });
  const r = await rt.input(ws.findAgent("storm")!, input);
  return { r, calls };
}

describe("RECALL după sens", () => {
  it("aduce din habitat amintirea despre care e mesajul, cu legăturile ei", async () => {
    const { r, calls } = await run(
      `➡️ 🧬(op: "RECALL", căutare: @INPUT, din: @T_HAB_MEMORIE, sens: true)`,
      "ce mai face cerebro?",
    );
    assert.ok(
      r.trace.some((t) => t.includes("în context (după sens): @T_MEM_CEREBRO")),
      r.trace.join("\n"),
    );
    // clasificatorul primește titlurile, nu textul amintirilor
    const triage = calls.find((c) => c.purpose === "triere")!;
    assert.match(triage.messages[1]!.content, /Hellfire Gala guest list/);
    assert.doesNotMatch(triage.messages[1]!.content, /invitaților e secretă/);
    const system = calls.at(-1)!.messages[0]!.content;
    assert.match(system, /nou nucleu de calcul/);
    assert.match(system, /Legătură \(Derivat din\): Krakoa gate network\./);
    assert.doesNotMatch(system, /invitaților e secretă/);
  });

  it("fără nicio potrivire, pasul eșuează și oprește ramura", async () => {
    const { r } = await run(
      `➡️ 🧬(op: "RECALL", query: @INPUT, from: @T_HAB_MEMORIE, semantic: true)`,
      "salut",
    );
    assert.equal(r.messages.length, 0);
  });

  it("opțional: true lasă ramura să meargă mai departe", async () => {
    const { r } = await run(
      `➡️ 🧬(op: "RECALL", query: @INPUT, from: @T_HAB_MEMORIE, sens: true, opțional: true)`,
      "salut",
    );
    assert.ok(r.trace.some((t) => t.includes("(opțional, merg mai departe)")));
    assert.equal(r.messages.length, 1);
  });
});

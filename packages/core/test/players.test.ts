import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  explain,
  loadWorkspace,
  MockProvider,
  restoreSession,
  Runtime,
  sessionProgram,
  type CompletionRequest,
} from "../src/index.ts";

function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-players-"));
  for (const [file, text] of Object.entries(files))
    writeFileSync(join(dir, file), text);
  return dir;
}

class Recorder extends MockProvider {
  readonly requests: CompletionRequest[] = [];
  override async complete(request: CompletionRequest): Promise<string> {
    this.requests.push(request);
    return super.complete(request);
  }
}

/** Doi jucători (Kurt și Ororo) și un agent care le citește fișa. */
const INDEX = `📄(paper: "Krakoa", id: @KRK) {
    👤(player: "Kurt", id: @KRK_PLY_KURT) [ "Kurt Wagner" ] {
        📝[ "Teleportor, cu trei săbii." ]
        📌(set: "HP", value: 20)
    }
    👤(player: "Ororo", id: @KRK_PLY_ORORO) {
        📝[ "Controlează vremea." ]
        📌(set: "HP", value: 18)
    }
    👤(agent: "Cerebro", id: @KRK_AGT_CEREBRO) {
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "rană") {
                📌(target: @PLAYER, set: "HP", value: @PLAYER::@HP - 5)
                💬(to: @USER)
            }
            ⚓️ {
                🧬(op: "RECALL", target: @PLAYER)
                💬(to: @PLAYER)
            }
        }
    }
}
`;

async function setup(index = INDEX) {
  const ws = await loadWorkspace(workspace({ "index.kn": index }));
  const llm = new Recorder();
  const rt = new Runtime(ws, { llm, defaultModel: "t" });
  await rt.start();
  return { ws, rt, llm, agent: ws.findAgent("Cerebro")! };
}

describe("jucători: 👤(player:) și @PLAYER", () => {
  it("un jucător e o fișă, nu un agent; se găsește după nume, alias sau id", async () => {
    const { ws } = await setup();
    assert.deepEqual(ws.problems, []);
    assert.deepEqual([...ws.players.keys()], ["KRK_PLY_KURT", "KRK_PLY_ORORO"]);
    assert.equal(ws.agents.has("KRK_PLY_KURT"), false);
    assert.equal(ws.findPlayer("kurt wagner")?.id, "KRK_PLY_KURT");
    assert.equal(ws.findPlayer("@KRK_PLY_ORORO")?.name, "Ororo");
    assert.deepEqual(ws.spokenBy("Ororo: Cerebro, unde e poarta?"), {
      player: ws.players.get("KRK_PLY_ORORO"),
      text: "Cerebro, unde e poarta?",
    });
    assert.equal(ws.spokenBy("Notă: ceva"), undefined);
    assert.match(
      explain(ws, "@KRK_PLY_KURT")!.join("\n"),
      /E un jucător: un personaj jucat de un om/,
    );
  });

  it("@PLAYER e fișa celui care scrie: starea, jurnalul și promptul", async () => {
    const { rt, llm, agent } = await setup();
    assert.equal(rt.player, undefined, "doi jucători: niciunul ales singur");
    rt.setPlayer("KRK_PLY_KURT");
    await rt.input(agent, "am o rană");
    assert.equal(rt.stateOf("KRK_PLY_KURT").HP, 15);
    assert.equal(rt.stateOf("KRK_PLY_ORORO").HP, 18);
    assert.ok(rt.journal.some((j) => j.text.startsWith("Kurt → Cerebro: ")));

    rt.setPlayer("KRK_PLY_ORORO");
    await rt.input(agent, "salut");
    const last = llm.requests
      .at(-1)!
      .messages.map((m) => m.content)
      .join("\n");
    assert.match(
      last,
      /Acum îi răspunzi lui Ororo, jucătorul care ți-a scris\./,
    );
    assert.match(last, /Controlează vremea/);
    assert.doesNotMatch(last, /Teleportor/);
    // cu doi jucători, istoria conversației spune cine a scris
    assert.ok(agent.history.some((m) => m.content === "Ororo: salut"));
  });

  it("cu un singur jucător, el e cel care scrie; sesiunea îl păstrează", async () => {
    const single = INDEX.replace(
      / {4}👤\(player: "Ororo"[\s\S]*?\n {4}\}\n/,
      "",
    );
    const { ws, rt, agent } = await setup(single);
    assert.equal(rt.player, "KRK_PLY_KURT");
    await rt.input(agent, "o rană");
    const paper = sessionProgram(ws, rt, {}, "test", new Date(0)).body[0]!;
    const again = new Runtime(ws, {
      llm: new MockProvider(),
      defaultModel: "t",
    });
    again.setPlayer(undefined);
    assert.ok(paper.kind === "command");
    restoreSession(ws, again, paper);
    assert.equal(again.player, "KRK_PLY_KURT");
    assert.equal(again.stateOf("KRK_PLY_KURT").HP, 15);
  });

  it("RECALL pe un lanț care duce la o intrare o aduce întreagă (☢️ value: @X)", async () => {
    const { rt, llm, agent } = await setup(`📄(paper: "Krakoa", id: @KRK) {
    🧠(concept: "Poarta din Sahara", id: @KRK_CON_POARTA) { 📝[ "Duce spre Arakko." ] }
    👤(player: "Kurt", id: @KRK_PLY_KURT) {
        ☢️(critical: "Drum", id: @KRK_DRUM, value: @KRK_CON_POARTA)
    }
    👤(agent: "Cerebro", id: @KRK_AGT_CEREBRO) {
        🔀(on: "INPUT") {
            ⚓️ {
                🧬(op: "RECALL", target: @PLAYER::@KRK_DRUM::@VALUE)
                💬(to: @PLAYER)
            }
        }
    }
}
`);
    const r = await rt.input(agent, "unde merg?");
    assert.match(
      r.trace.join("\n"),
      /în context: @KRK_CON_POARTA \(din @PLAYER::@KRK_DRUM::@VALUE\)/,
    );
    const all = llm.requests
      .at(-1)!
      .messages.map((m) => m.content)
      .join("\n");
    assert.match(all, /Duce spre Arakko/);
  });

  it("un jucător are nevoie de id și nu poate fi și agent", async () => {
    const { ws } = await setup(`📄(paper: "X", id: @X) {
    👤(player: "Fără id")
    👤(player: "Dublu", agent: "Dublu", id: @X_DUBLU)
}
`);
    const text = ws.problems.join("\n");
    assert.match(text, /jucătorul «Fără id» are nevoie de id:/);
    assert.match(text, /👤 e deja «player»; «agent» e alt fel de 👤/);
  });

  it("🧩 fără stance: e avertisment (textul s-ar pierde)", async () => {
    const { ws } = await setup(`👤(agent: "Storm", id: @KRK_AGT_STORM) {
    🧩(rule: "Răspunde scurt.")
    🧩(stance: "Calmă")
}
`);
    const warnings = ws.issues.filter((p) => p.severity === "warning");
    assert.equal(warnings.length, 1);
    assert.match(
      warnings[0]!.message,
      /🧩 fără stance: .*«rule» se pierde.*⚖️/,
    );
  });
});

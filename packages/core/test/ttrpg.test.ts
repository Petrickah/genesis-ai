// O partidă scriptată din docs/ttrpg („Danger Room”): cu seed fix, aceleași aruncări,
// același HP și aceleași ramuri, de fiecare dată. LLM-ul (mock) doar povestește.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  loadWorkspace,
  MockProvider,
  Runtime,
  type CompletionRequest,
} from "../src/index.ts";

const ROOT = fileURLToPath(new URL("../../../docs/ttrpg", import.meta.url));
const MOVES = [
  "atac",
  "atac",
  "atac",
  "regenerare",
  "regenerare",
  "atac",
  "atac",
  "atac",
  "atac",
  "atac",
];

/** Un mock care ține minte ce a primit, ca să vedem faptele din prompt. */
class Recorder extends MockProvider {
  readonly requests: CompletionRequest[] = [];
  override async complete(request: CompletionRequest): Promise<string> {
    this.requests.push(request);
    return super.complete(request);
  }
}

async function play(seed: number) {
  const ws = await loadWorkspace(ROOT, { code: true });
  const llm = new Recorder();
  const rt = new Runtime(ws, { llm, defaultModel: "t", seed });
  await rt.start();
  const init = await rt.run(ws.entities.get("DR_LUPTA")!);
  const gm = ws.findAgent("Danger Room")!;
  const turns = [];
  for (const move of MOVES) {
    const r = await rt.input(gm, move);
    turns.push({
      move,
      hp: ["DR_PC_KURT", "DR_SANTINELA_1", "DR_SANTINELA_2"].map(
        (k) => rt.stateOf(k).HP,
      ),
      state: rt.stateOf("DR_LUPTA").STARE,
      trace: r.trace,
    });
  }
  return { ws, rt, llm, init, turns };
}

describe("exemplul TTRPG: Danger Room", () => {
  it("se încarcă fără probleme, cu codul din reguli.ts", async () => {
    const ws = await loadWorkspace(ROOT, { code: true });
    assert.deepEqual(ws.problems, []);
    assert.ok(ws.language.func("d20"));
    assert.ok(ws.language.func("modificator")?.file?.endsWith("reguli.ts"));
    assert.ok(ws.language.facet("🩺")?.file);
  });

  it("inițiativa: d20 + modificatorul DEX, pentru fiecare combatant", async () => {
    const { rt, init } = await play(5);
    const rolls = init.trace.filter((l) => l.includes("🎲 inițiativă"));
    assert.equal(rolls.length, 3);
    const kurt = Number(rt.stateOf("DR_PC_KURT").INITIATIVA);
    const face = Number(/1d20: (\d+)/.exec(rolls[0]!)![1]);
    assert.equal(kurt, face + 4); // DEX 18 → +4
  });

  it("aceeași partidă, cu același seed, dă exact aceleași aruncări și același HP", async () => {
    const a = await play(5);
    const b = await play(5);
    assert.deepEqual(
      a.turns.map((t) => t.trace),
      b.turns.map((t) => t.trace),
    );
    // HP-ul lui Kurt, al Santinelei Alfa și al Santinelei Beta după fiecare mutare
    assert.deepEqual(
      a.turns.map((t) => t.hp[0]),
      [20, 12, 9, 19, 19, 16, 16, 16, 16, 16],
    );
    assert.equal(a.turns.at(-1)!.state, "victorie");
    const other = await play(28);
    assert.notDeepEqual(
      other.turns.map((t) => t.hp),
      a.turns.map((t) => t.hp),
    );
  });

  it("regenerarea are cooldown: a doua oară, GM-ul spune că nu e gata", async () => {
    const { turns } = await play(5);
    const [first, second] = turns.filter((t) => t.move === "regenerare");
    assert.match(first!.trace.join("\n"), /🩺 Abilitate „REGENERARE” ✓/);
    assert.match(first!.trace.join("\n"), /READY_AT = 8/);
    assert.match(
      second!.trace.join("\n"),
      /ramura 3\/5 .*@TURN < @DR_PC_KURT::@REGENERARE::@READY_AT/,
    );
  });

  it("modelul Santinelă dă HP, CA și laserul; Beta își suprascrie HP-ul", async () => {
    const ws = await loadWorkspace(ROOT);
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.start();
    assert.equal(rt.stateOf("DR_SANTINELA_1").HP, 12);
    assert.equal(rt.stateOf("DR_SANTINELA_2").HP, 8);
    assert.equal(rt.stateOf("DR_SANTINELA_2").CA, 13);
    // modelul nu se găsește după nume și nu rulează
    assert.deepEqual(
      ws.mentioned("Santinelă").map((e) => e.id),
      [],
    );
  });

  it("GM-ul primește aruncările ca fapte; Cyclops intervine când Kurt are puțin HP", async () => {
    const { llm, turns } = await play(5);
    const gm = llm.requests.filter((r) =>
      r.messages.some(
        (m) => m.role === "system" && m.content.includes("Danger Room"),
      ),
    );
    const first = gm[0]!.messages.map((m) => m.content).join("\n");
    assert.match(first, /🎲 atac: 1d20: \d+/);
    assert.match(first, /nu le schimba|nu le contrazice|povestește/i);
    const cyclops = turns.filter((t) =>
      t.trace.some((l) => l.includes("Cyclops →")),
    );
    assert.equal(cyclops.length, 1);
    assert.ok(Number(cyclops[0]!.hp[0]) < 10);
  });
});

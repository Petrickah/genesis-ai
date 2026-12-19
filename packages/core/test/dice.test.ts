import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { expr as printExpr, parse } from "@genesis/kn-dsl";
import {
  checkNotation,
  loadWorkspace,
  MockProvider,
  restoreSession,
  Rng,
  roll,
  Runtime,
  sessionProgram,
} from "../src/index.ts";

function workspace(index: string): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-dice-"));
  writeFileSync(join(dir, "index.kn"), index);
  return dir;
}

async function runtime(index: string, seed = 42) {
  const ws = await loadWorkspace(workspace(index));
  const rt = new Runtime(ws, {
    llm: new MockProvider(),
    defaultModel: "t",
    seed,
  });
  return { ws, rt };
}

const value = (src: string) => {
  const cmd = parse(`📌(set: "X", value: ${src})`, "t.kn").body[0];
  assert.equal(cmd?.kind, "command");
  return cmd.attrs![1]!.value;
};

describe("expresii: aritmetică și funcții", () => {
  it("precedența: * înaintea lui +, comparația la urmă; se rescrie la fel", () => {
    assert.deepEqual(value("@TURN + 3 * 2"), {
      op: "+",
      left: { ref: ["TURN"] },
      right: { op: "*", left: 3, right: 2 },
    });
    assert.equal(printExpr(value("(@A - 1) - 2")), "@A - 1 - 2");
    assert.equal(printExpr(value("@A - (1 - 2)")), "@A - (1 - 2)");
    assert.equal(
      printExpr(value('roll("1d20") + max(@A, 3) >= 15')),
      'roll("1d20") + max(@A, 3) >= 15',
    );
    // minus lipit e parte din id: @A-1
    assert.deepEqual(value("@A-1"), { ref: ["A-1"] });
  });
});

describe("zarurile", () => {
  it("același seed, aceleași aruncări; notația generică", () => {
    const a = new Rng(7);
    const b = new Rng(7);
    for (const n of ["1d20+4", "2d20kh1", "4d6kh3", "1d10!", "6d6>=5", "4dF"])
      assert.equal(roll(a, n).total, roll(b, n).total);
    const pool = roll(new Rng(1), "6d6>=5");
    assert.equal(pool.total, pool.faces.filter((f) => f >= 5).length);
    const fate = roll(new Rng(1), "4dF");
    assert.ok(fate.faces.every((f) => f >= -1 && f <= 1));
    assert.match(checkNotation("2x6") ?? "", /nu înțeleg/);
    assert.match(checkNotation("1d1") ?? "", /fețe/);
  });

  it("regulile 🎯: un 10 mai aruncă și adaugă, un 1 scade; eticheta rămâne", () => {
    const rules = [
      { on: 10, then: "+1d10", label: "critic" },
      { on: 1, then: "-1d10", label: "eșec critic" },
    ];
    const rng = new Rng(3);
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const r = roll(rng, "1d10", rules);
      const [first, extra] = r.faces;
      if (first === 10) {
        assert.deepEqual(r.tags, ["critic"]);
        assert.equal(r.total, 10 + extra!);
      } else if (first === 1) {
        assert.deepEqual(r.tags, ["eșec critic"]);
        assert.equal(r.total, 1 - extra!);
      } else assert.equal(r.total, first);
      r.tags.forEach((t) => seen.add(t));
    }
    assert.deepEqual([...seen].sort(), ["critic", "eșec critic"]);
  });
});

/** Un sistem mic: zarurile jocului, o abilitate cu cooldown, un agent care le folosește. */
const JOC = `📄(paper: "Danger Room", id: @DR) {
    🧱(dice: "verificare", roll: "1d10") {
        📝[ "Aruncarea de bază." ]
        🎯(on: 10, then: "+1d10", label: "critic")
        🎯(on: 1, then: "-1d10", label: "eșec critic")
    }
    🧱(dice: "pool", roll: "Nd6>=5", param: "n")
    🧱(facet: "Abilitate", emoji: "🩺", name: "type") {
        📥(param: "type", required: true)
        📥(data: "text", label: "Instrucțiune")
        📌(set: "READY_AT", value: 0)
    }
    🔓(asset: "Wade Gear", id: @DR_GEAR) {
        🩺(type: "Utility") [ "Glume bune." ]
    }
    👤(agent: "Wade", id: @DR_WADE) {
        📌(set: "ATAC", value: 0)
        📌(set: "INAMICI", type: "list") [ "Santinela", "Drona" ]
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "atac") {
                📌(set: "ATAC", value: verificare("atac") + 4)
                💬(to: @USER)
            }
            ⚓️(condition: @INPUT ~ "pool") {
                📌(set: "SUCCESE", value: pool(5))
                💬(to: @USER) { 📂[ "gata" ] }
            }
            ⚓️(condition: @INPUT ~ "fiecare") {
                ➡️ @DR_FRG_LOVESTE(each: @SELF::@INAMICI)
            }
            ⚓️(condition: @INPUT ~ "glum" and @TURN >= @DR_GEAR::@UTILITY::@READY_AT) {
                📌(target: @DR_GEAR::@UTILITY, set: "READY_AT", value: @TURN + 2)
                💬(to: @USER) { 📂[ "Folosesc abilitatea." ] }
            }
            ⚓️ {
                💬(to: @USER) { 📂[ "Încă nu." ] }
            }
        }
    }
    📑(fragment: "Lovește", id: @DR_FRG_LOVESTE) {
        ➡️ 📌(set: "LOVITI", target: @DR_WADE, add: @ARGS::@ITEM)
    }
}
`;

describe("zaruri, tură și stare în program", () => {
  it("o încărcare curată", async () => {
    const { ws } = await runtime(JOC);
    assert.deepEqual(ws.problems, []);
  });

  it("verificare(): aruncă cu regulile, intră în trace, în @ROLL și în prompt", async () => {
    const { ws, rt } = await runtime(JOC);
    const r = await rt.input(ws.findAgent("wade")!, "atac");
    const atac = rt.stateOf("DR_WADE").ATAC as number;
    assert.equal(atac, rt.lastRoll!.total + 4);
    assert.ok(r.trace.some((t) => t.includes("🎲 atac: 1d10:")));
    const prompt = r.prompts[0]!.messages[0]!.content;
    assert.match(prompt, /Date\.mechanics/);
    assert.match(prompt, /"mechanics":\["🎲 atac: 1d10: /);
    assert.match(prompt, /Wade › ATAC: /);
    assert.ok(rt.journal.some((j) => j.text.startsWith("🎲 atac")));
    // același seed, aceeași aruncare
    const again = await runtime(JOC);
    await again.rt.input(again.ws.findAgent("wade")!, "atac");
    assert.equal(again.rt.stateOf("DR_WADE").ATAC, atac);
  });

  it("pool(5): parametrul intră în notație", async () => {
    const { ws, rt } = await runtime(JOC);
    await rt.input(ws.findAgent("wade")!, "pool");
    assert.equal(rt.lastRoll?.notation, "5d6>=5");
    assert.equal(rt.stateOf("DR_WADE").SUCCESE, rt.lastRoll?.total);
  });

  it("@TURN și starea unei fațete: abilitatea are cooldown", async () => {
    const { ws, rt } = await runtime(JOC);
    const wade = ws.findAgent("wade")!;
    const said: string[] = [];
    for (let i = 0; i < 4; i++)
      said.push((await rt.input(wade, "o glumă?")).messages[0]!.text);
    assert.deepEqual(said, [
      "Folosesc abilitatea.",
      "Încă nu.",
      "Folosesc abilitatea.",
      "Încă nu.",
    ]);
    assert.equal(rt.turn, 4);
    assert.equal(rt.stateOf("DR_GEAR::UTILITY").READY_AT, 5);
  });

  it("each: peste o listă din execuție, cu @ARGS::@ITEM", async () => {
    const { ws, rt } = await runtime(JOC);
    await rt.input(ws.findAgent("wade")!, "fiecare");
    assert.deepEqual(rt.stateOf("DR_WADE").LOVITI, ["Santinela", "Drona"]);
  });

  it("sesiunea salvată ține tura, zarurile și starea fațetelor", async () => {
    const { ws, rt } = await runtime(JOC);
    const wade = ws.findAgent("wade")!;
    await rt.input(wade, "o glumă?");
    await rt.input(wade, "atac");
    const paper = sessionProgram(ws, rt, {}, "test", new Date(0)).body[0];
    assert.equal(paper?.kind, "command");
    const next = new Runtime(ws, {
      llm: new MockProvider(),
      defaultModel: "t",
    });
    restoreSession(ws, next, paper);
    assert.equal(next.turn, 2);
    assert.equal(next.stateOf("DR_GEAR::UTILITY").READY_AT, 3);
    // aceeași poziție a zarurilor: următoarea aruncare e aceeași
    assert.equal(roll(next.rng, "1d100").total, roll(rt.rng, "1d100").total);
  });

  it("verificarea: funcții necunoscute, argumente, notație, scheme de zar greșite", async () => {
    const { ws } = await runtime(`📄(paper: "X", id: @X) {
    🧱(dice: "rau", roll: "2x6")
    🧱(dice: "regula", roll: "1d10") { 🎯(on: "mare", then: "+1d10") 🎯(on: 1, then: "boom") }
    🧱(dice: "roll", roll: "1d6")
    👤(agent: "A", id: @X_A) {
        📌(set: "A", value: aruncă(3))
        📌(set: "B", value: roll())
        📌(set: "C", value: roll("3q"))
        📌(set: "D", value: max(1, 2, 3) + count(@SELF::@L))
    }
}
`);
    const text = ws.problems.join("\n");
    assert.match(text, /roll: "2x6": nu înțeleg/);
    assert.match(text, /🎯 on: "mare"/);
    assert.match(text, /🎯 then: "boom"/);
    assert.match(text, /roll\(\) e o funcție a limbajului/);
    assert.match(text, /aruncă\(\) nu e o funcție/);
    assert.match(
      text,
      /roll\(notation, etichetă\?\) primește 1–2 argumente, nu 0/,
    );
    assert.match(text, /roll\("3q"\): nu înțeleg/);
    assert.doesNotMatch(text, /index\.kn:9:/);
  });
});

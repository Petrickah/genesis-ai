import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  explain,
  fieldsOf,
  heirsOf,
  loadWorkspace,
  memberOf,
  MockProvider,
  Runtime,
  sourcesOf,
} from "../src/index.ts";

function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-inherit-"));
  for (const [file, text] of Object.entries(files))
    writeFileSync(join(dir, file), text);
  return dir;
}

/** Danger Room: o santinelă-model, două santinele, un tip extins și o schemă moștenită. */
const INDEX = `📄(paper: "Danger Room", id: @DR) {
    🧱(struct: "Creatură", id: @DR_TYP_CREATURA) {
        📌(set: "HP", type: "number")
        📌(set: "CA", type: "number", value: 10)
    }
    🧱(struct: "Santinelă", id: @DR_TYP_SANTINELA) {
        🔗(type: "Inheritance") [ @DR_TYP_CREATURA ]
        📌(set: "LASER", type: "number", value: 6)
    }
    🧱(facet: "Abilitate", template: true, id: @DR_SCH_ABILITATE) {
        📥(param: "type", required: true)
        📥(param: "cooldown", type: "number")
    }
    🧱(facet: "Putere", emoji: "🩺", name: "type", id: @DR_SCH_PUTERE) {
        🔗(type: "Inheritance") [ @DR_SCH_ABILITATE ]
        📥(param: "cost", type: "number")
    }
    🔓(asset: "Santinelă de bază", id: @DR_T_SANTINELA, template: true, type: @DR_TYP_SANTINELA) {
        🔑[ "robot vânător" ]
        📝[ "Un robot vânător de mutanți." ]
        📌(set: "HP", value: 12)
        🩺(type: "Scan", cooldown: 2)
        🩺(type: "Laser", cost: 1)
    }
    🔓(asset: "Santinela Alfa", id: @DR_SANTINELA_1) {
        🔗(type: "Inheritance") [ @DR_T_SANTINELA ]
    }
    🔓(asset: "Santinela Beta", id: @DR_SANTINELA_2) {
        🔗(type: "Inheritance") [ @DR_T_SANTINELA ]
        📌(set: "HP", value: 20)
        🩺(type: "Laser", cost: 3)
    }
    🧠(concept: "Arena", id: @DR_ARENA, template: true) {
        📝[ "Un model de arenă." ]
    }
}
`;

describe("moștenire pentru orice entitate", () => {
  it("o entitate primește câmpurile, tipul și fațetele modelului; ce scrie ea are prioritate", async () => {
    const ws = await loadWorkspace(workspace({ "index.kn": INDEX }));
    assert.deepEqual(ws.problems, []);
    const alfa = ws.entities.get("DR_SANTINELA_1")!.cmd;
    const beta = ws.entities.get("DR_SANTINELA_2")!.cmd;
    const model = ws.entities.get("DR_T_SANTINELA")!.cmd;
    assert.deepEqual(sourcesOf(alfa, ws), [alfa, model]);
    assert.deepEqual(heirsOf(model, ws).length, 2);

    const hp = memberOf(ws, alfa, "HP")!;
    assert.equal(hp.value, 12);
    assert.equal(hp.inherited, "DR_T_SANTINELA");
    assert.equal(memberOf(ws, beta, "HP")!.value, 20);
    assert.equal(memberOf(ws, beta, "HP")!.inherited, undefined);
    // tipul vine și el din model: CA și LASER, cu valorile implicite
    assert.equal(memberOf(ws, alfa, "CA")!.value, 10);
    assert.equal(memberOf(ws, alfa, "LASER")!.value, 6);
    // fațetele: Scan vine din model; Laser-ul lui Beta îl înlocuiește pe cel al modelului
    assert.equal(memberOf(ws, alfa, "SCAN")!.inherited, "DR_T_SANTINELA");
    const laser = memberOf(ws, beta, "LASER")!;
    assert.equal(laser.kind, "field"); // câmpul tipului e găsit primul
    assert.ok(memberOf(ws, beta, "SCAN"), "Beta are și fațeta Scan, din model");

    // starea: fiecare santinelă își are HP-ul
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.start();
    assert.equal(rt.stateOf("DR_SANTINELA_1").HP, 12);
    assert.equal(rt.stateOf("DR_SANTINELA_2").HP, 20);
    assert.equal(rt.stateOf("DR_SANTINELA_1").LASER, 6);
  });

  it("un tip 🧱 extinde un tip, iar o schemă de fațetă moștenește parametrii unui model", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `${INDEX}
📄(paper: "Greșeli", id: @DR_GRESELI) {
    🔓(asset: "Fără HP", id: @DR_FARA_HP, type: @DR_TYP_SANTINELA)
    🔓(asset: "Cu putere", id: @DR_PUTERE) {
        🩺(type: "Zbor", cooldown: 2, cost: 1, culoare: "roșu")
    }
}
`,
      }),
    );
    const santinela = ws.entities.get("DR_TYP_SANTINELA")!.cmd;
    assert.deepEqual(
      fieldsOf(ws, santinela).map((f) => [f.name, f.from]),
      [
        ["HP", "DR_TYP_CREATURA"],
        ["CA", "DR_TYP_CREATURA"],
        ["LASER", "DR_TYP_SANTINELA"],
      ],
    );
    const text = ws.problems.join("\n");
    // câmpul cerut din tipul de bază lipsește la un obiect fără model
    assert.match(text, /lipsește câmpul «HP», cerut de Santinelă/);
    // modelul de schemă nu e o fațetă: 🩺 o declară „Putere”, cu type/cooldown moștenite
    assert.match(text, /nu știe atributul «culoare»/);
    assert.doesNotMatch(text, /«cooldown»|«cost»/);
    assert.equal(
      ws.problems.filter((p) => p.includes("Santinela Alfa")).length,
      0,
    );
  });

  it("un model nu rulează și nu apare în căutări", async () => {
    const ws = await loadWorkspace(workspace({ "index.kn": INDEX }));
    assert.deepEqual(
      ws.mentioned("un robot vânător în arena").map((e) => e.id),
      [],
    );
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.start();
    const run = await rt.run(ws.entities.get("DR_T_SANTINELA")!);
    assert.match(run.trace.join("\n"), /e un model \(template\), nu rulează/);
  });

  it("/explică arată modelul, moștenitorii și sursa membrilor", async () => {
    const ws = await loadWorkspace(workspace({ "index.kn": INDEX }));
    const alfa = explain(ws, "@DR_SANTINELA_1")!.join("\n");
    assert.match(alfa, /Moștenește din: Santinelă de bază/);
    assert.match(alfa, /::@HP .*= 12 .*← din Santinelă de bază/);
    const model = explain(ws, "@DR_T_SANTINELA")!.join("\n");
    assert.match(model, /E un model \(template\)/);
    assert.match(model, /Îl moștenesc: Santinela Alfa, Santinela Beta/);
  });

  it("un cerc de moștenire e eroare", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `📄(paper: "Cerc", id: @C) {
    🧠(concept: "A", id: @C_A) { 🔗(type: "Inheritance") [ @C_B ] }
    🧠(concept: "B", id: @C_B) { 🔗(type: "Inheritance") [ @C_A ] }
}
`,
      }),
    );
    assert.match(ws.problems.join("\n"), /moștenirea face un cerc/);
  });
});

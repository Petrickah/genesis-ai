import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parse, print, type Command } from "@genesis/kn-dsl";
import {
  explain,
  loadWorkspace,
  memberOf,
  membersOf,
  MockProvider,
  restoreSession,
  Runtime,
  sessionProgram,
  type CompletionRequest,
} from "../src/index.ts";

function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-members-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

/** Porțile Krakoa: un tip 🧱, două obiecte, un asset cu fațete și un agent care le citește. */
const KRAKOA = `📄(paper: "Krakoa", id: @KRK) {
    🧱(struct: "Poartă", id: @KRK_TYP_POARTA) {
        📌(set: "STATUS", value: "ÎNCHISĂ")
        📌(set: "DESTINATIE", type: "text")
        📌(set: "VIZITATORI", type: "list")
    }
    🧠(concept: "Poarta din Sahara", id: @KRK_POARTA_SAHARA, type: @KRK_TYP_POARTA) {
        📌(set: "DESTINATIE", value: "Arakko")
        📝[ "O poartă spre Arakko." ]
    }
    🔓(asset: "Cerebro", id: @KRK_AST_CEREBRO) {
        🩺(type: "Utility", status: "READY") [ "Găsește mutanți oriunde." ]
        💉(ability: "SCAN_MUTANTS") [ "Caută semnătura genei X." ]
    }
    👤(agent: "Storm", id: @KRK_AGT_STORM) {
        📝[ "Storm." ]
        📌(set: "ECHIPAMENT", value: @KRK_AST_CEREBRO)
        📌(set: "POARTA", value: @KRK_POARTA_SAHARA)
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "scan") {
                📌(set: "STARE_CEREBRO", value: @SELF::@ECHIPAMENT::@UTILITY::@STATUS)
                📌(set: "SPRE", value: @SELF::@POARTA::@DESTINATIE)
                📌(set: "ABILITATE", value: @KRK_AST_CEREBRO::@SCAN_MUTANTS)
                📌(set: "NUME", value: @KRK_AST_CEREBRO::@ASSET)
            }
            ⚓️(condition: @INPUT ~ "câmp") {
                🧬(op: "RECALL", target: @KRK_AST_CEREBRO::@UTILITY)
                💬 { 📝[ "Spune." ] }
            }
            ⚓️(condition: @INPUT ~ "tot") {
                🧬(op: "RECALL", target: @KRK_AST_CEREBRO)
                💬 { 📝[ "Spune." ] }
            }
            ⚓️(condition: @INPUT ~ "vizită") {
                📌(set: "VIZITATORI", target: @KRK_POARTA_SAHARA, add: "Kurt")
                📌(set: "VIZITATORI", target: @KRK_POARTA_SAHARA, add: "Ororo")
                📌(set: "VIZITATORI", target: @KRK_POARTA_SAHARA, remove: "kurt")
                📌(set: "A_TRECUT", value: @KRK_POARTA_SAHARA::@VIZITATORI has "Ororo")
            }
            ⚓️(condition: @INPUT ~ "golește") {
                📌(set: "VIZITATORI", target: @KRK_POARTA_SAHARA, clear: true)
            }
        }
    }
}
`;

async function setup(extra: Record<string, string> = {}) {
  const ws = await loadWorkspace(workspace({ "index.kn": KRAKOA, ...extra }));
  const calls: CompletionRequest[] = [];
  const provider = new MockProvider();
  const complete = provider.complete.bind(provider);
  provider.complete = (req) => {
    calls.push(req);
    return complete(req);
  };
  const rt = new Runtime(ws, { llm: provider, defaultModel: "t" });
  const storm = ws.findAgent("storm")!;
  return { ws, rt, storm, calls };
}

describe("membri: @X::@A::@B", () => {
  it("membrii unei entități: câmpuri din tip, atribute, fațete numite, text", async () => {
    const { ws } = await setup();
    assert.deepEqual(ws.problems, []);
    const poarta = ws.entities.get("KRK_POARTA_SAHARA")!.cmd;
    const names = membersOf(ws, poarta).map((m) => `${m.kind}:${m.name}`);
    assert.deepEqual(names, [
      "field:DESTINATIE",
      "field:STATUS",
      "field:VIZITATORI",
      "attr:CONCEPT",
      "attr:TYPE",
      "text:TEXT",
    ]);
    const cerebro = ws.entities.get("KRK_AST_CEREBRO")!.cmd;
    assert.equal(memberOf(ws, cerebro, "utility")?.kind, "facet");
    assert.equal(memberOf(ws, cerebro, "SCAN_MUTANTS")?.kind, "facet");
  });

  it("runtime: lanț prin variabile, fațete și câmpuri moștenite din tip", async () => {
    const { rt, storm } = await setup();
    await rt.input(storm, "scan");
    const state = rt.stateOf(storm.key);
    assert.equal(state.STARE_CEREBRO, "READY");
    assert.equal(state.SPRE, "Arakko");
    assert.equal(state.ABILITATE, "Caută semnătura genei X.");
    assert.equal(state.NUME, "Cerebro");
    // obiectul primește valorile implicite din tip, iar ale lui le suprascriu
    assert.deepEqual(rt.stateOf("KRK_POARTA_SAHARA"), {
      STATUS: "ÎNCHISĂ",
      DESTINATIE: "Arakko",
      VIZITATORI: [],
    });
    // tipul însuși nu are stare
    assert.deepEqual(rt.stateOf("KRK_TYP_POARTA"), {});
  });

  it("liste: add, remove, has, clear; salvarea sesiunii le păstrează", async () => {
    const { ws, rt, storm } = await setup();
    await rt.input(storm, "vizită");
    assert.deepEqual(rt.stateOf("KRK_POARTA_SAHARA").VIZITATORI, ["Ororo"]);
    assert.equal(rt.stateOf(storm.key).A_TRECUT, true);

    const program = sessionProgram(ws, rt, {}, "Test", new Date(0));
    const text = print(program);
    assert.match(
      text,
      /📌\(set: "VIZITATORI", target: @KRK_POARTA_SAHARA, type: "list"\) \[ "Ororo" \]/,
    );
    const rt2 = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    restoreSession(ws, rt2, parse(text).body[0] as Command);
    assert.deepEqual(rt2.stateOf("KRK_POARTA_SAHARA").VIZITATORI, ["Ororo"]);

    await rt.input(storm, "golește");
    assert.deepEqual(rt.stateOf("KRK_POARTA_SAHARA").VIZITATORI, []);
  });

  it("RECALL pe un câmp aduce doar câmpul; pe toată intrarea, și fațetele", async () => {
    const one = await setup();
    await one.rt.input(one.storm, "câmp");
    const system = one.calls.at(-1)!.messages[0]!.content;
    assert.match(system, /Cerebro › UTILITY/);
    assert.match(system, /status: READY/);
    assert.doesNotMatch(system, /SCAN_MUTANTS/);

    const all = await setup();
    await all.rt.input(all.storm, "tot");
    const whole = all.calls.at(-1)!.messages[0]!.content;
    assert.match(whole, /status: READY/);
    assert.match(whole, /ability: SCAN_MUTANTS/);
  });

  it("/explică arată câmpurile obiectului și de unde vin", async () => {
    const { ws } = await setup();
    const lines = explain(ws, "@KRK_POARTA_SAHARA")!.join("\n");
    assert.match(lines, /obiect Poartă/);
    assert.match(lines, /::@STATUS = "ÎNCHISĂ" {3}← din Poartă/);
    assert.match(lines, /::@DESTINATIE = "Arakko"/);
  });
});

describe("tipuri 🧱 și variabile cu tip: verificări la încărcare", () => {
  it("câmp cerut lipsă, câmp străin, tip greșit, membru inexistent", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `📄(paper: "Krakoa", id: @KRK) {
    🧱(struct: "Poartă", id: @KRK_TYP_POARTA) {
        📌(set: "DESTINATIE", type: "text")
        📌(set: "DESCHISA", type: "bool", value: false)
    }
    🧠(concept: "Poarta din Genosha", id: @KRK_POARTA_GENOSHA, type: @KRK_TYP_POARTA) {
        📌(set: "DESCHISA", value: "da")
        📌(set: "CULOARE", value: "verde")
    }
    🧠(concept: "Nu e tip", id: @KRK_NU, type: @KRK_POARTA_GENOSHA)
    📌(set: "N", type: "number", value: "zece")
    📌(set: "X", type: "matrice")
    ➡️ 📌(set: "Y", value: @KRK_POARTA_GENOSHA::@CULOAREA)
}
`,
      }),
    );
    const messages = ws.problems.map((p) => p.replace(/^index\.kn:\d+: /, ""));
    assert.deepEqual(
      messages.sort(),
      [
        "@KRK_POARTA_GENOSHA::@CULOAREA: «CULOAREA» nu e în Poarta din Genosha (are: DESCHISA, CULOARE, DESTINATIE, CONCEPT, TYPE)",
        "lipsește câmpul «DESTINATIE», cerut de Poartă",
        'type: "matrice" nu e un tip de variabilă (text, number, bool, ref, list)',
        "type: @KRK_POARTA_GENOSHA nu e un tip 🧱",
        "«CULOARE» nu e un câmp al lui Poartă (câmpuri: DESTINATIE, DESCHISA)",
        "«DESCHISA» e de tipul bool în Poartă, dar primește text",
        "«N» e de tipul number, dar primește text",
      ].sort(),
    );
  });
});

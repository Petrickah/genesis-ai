// Un protocol (🧠 cu pași) cu parametri 📥: se cheamă ca un program, din tabel prin fragment.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadWorkspace, MockProvider, Runtime } from "../src/index.ts";

const WORLD = `📄(paper: "Krakoa", id: @KRK) {
    📑(fragment: "Krakoan Speech", id: @KRK_FRG_SPEECH) {
        📥(param: "key")
        📥(param: "semnal")
        📥(param: "replica")
        ⚓️(condition: @INPUT ~ @ARGS::@SEMNAL) {
            ➡️ @ARGS::@KEY(reply: @ARGS::@REPLICA)
        }
    }
    🧠(concept: "Porțile", id: @KRK_CON_PORTI) {
        📝[ "Porțile leagă Krakoa de lume." ]
        📥(param: "reply")
        ➡️ 🧬(op: "RECALL", target: @KRK_CON_PORTI)
        ➡️ 💬(type: "Reply", to: @USER) { 📝[ @ARGS::@REPLY ] }
    }
    🧠(concept: "Limbile", id: @KRK_CON_LIMBI) {
        📝[ "Krakoana e limba insulei." ]
        📥(param: "reply")
        ➡️ 💬(type: "Reply", to: @USER) { 📝[ @ARGS::@REPLY ] }
    }
    🗂️(table: "Wisdom", id: @KRK_TAB_WISDOM, hide: "semnal") {
        🔹(key: @KRK_CON_PORTI, semnal: "poart", replica: "Explică porțile, pe scurt.")
        🔹(key: @KRK_CON_LIMBI, semnal: "limb", replica: "Răspunde și în krakoană.")
    }
    👤(agent: "Cypher", id: @KRK_AGT_CYPHER) {
        🔀(on: "INPUT") {
            ⚓️ {
                ➡️ 🔀 { @KRK_FRG_SPEECH(each: @KRK_TAB_WISDOM) }
            }
        }
    }
}
`;

async function load(source = WORLD) {
  const dir = mkdtempSync(join(tmpdir(), "genesis-protocol-"));
  writeFileSync(join(dir, "index.kn"), source);
  return loadWorkspace(dir);
}

describe("protocoale cu parametri", () => {
  it("se încarcă fără erori: un protocol 🧠 primește argumente ca un program", async () => {
    const ws = await load();
    assert.deepEqual(ws.problems, []);
  });

  it("tabelul alege protocolul, replica ajunge în @ARGS::@REPLY, vocea e a lui Cypher", async () => {
    const ws = await load();
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.start();
    const r = await rt.input(ws.findAgent("Cypher")!, "Ce limbi se vorbesc?");
    assert.equal(r.prompts.length, 1);
    assert.equal(r.prompts[0]!.agent, "Cypher");
    const system = r.prompts[0]!.messages[0]!.content;
    assert.match(system, /Instrucțiune: Răspunde și în krakoană\./);
    assert.doesNotMatch(system, /porțile, pe scurt/);
  });

  it("un protocol fără 📥 care primește argumente: eroare la încărcare", async () => {
    const ws = await load(
      WORLD.replace(
        `📝[ "Krakoana e limba insulei." ]
        📥(param: "reply")`,
        `📝[ "Krakoana e limba insulei." ]`,
      ),
    );
    assert.ok(
      ws.problems.some((p) => /@KRK_CON_LIMBI nu are parametri 📥/.test(p)),
      ws.problems.join("\n"),
    );
  });

  it("un concept fără pași rămâne cunoaștere: nu primește argumente", async () => {
    const ws = await load(
      WORLD.replace(
        `🗂️(table: "Wisdom"`,
        `🧠(concept: "Doar text", id: @KRK_CON_TEXT) { 📝[ "x" ] }
    📑(fragment: "Chemare", id: @KRK_FRG_CHEMARE) { ➡️ @KRK_CON_TEXT(reply: "y") }
    🗂️(table: "Wisdom"`,
      ),
    );
    assert.ok(
      ws.problems.some((p) => /@KRK_CON_TEXT nu primește argumente/.test(p)),
      ws.problems.join("\n"),
    );
  });
});

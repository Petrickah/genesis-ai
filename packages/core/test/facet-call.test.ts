// Fațete chemabile: schema spune ce se scrie la declarare, ce vine la apel (📥 call: true)
// și ce face fațeta chemată (pașii ei; fără ei, un speech).
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  loadWorkspace,
  MockProvider,
  OWN_VOICE,
  Runtime,
} from "../src/index.ts";

const SCHEMA = `🧱(facet: "Abilitate", emoji: "🗡️", text: "{role} Motorul: {engine}.") {
        📥(param: "engine", type: "text", required: true)
        📥(param: "role", type: "text", required: true)
        📥(param: "reply", call: true)
        ➡️ 💬(type: "Heckle", to: @USER) {
            🎭(intent: "THEATRICAL") [ @ARGS::@ROLE ]
            📝[ @ARGS::@REPLY ]
        }
    }`;

const world = (
  schema = SCHEMA,
  call = `@KRK_FRG_TACTICA(each: @KRK_TAB_GLUME)`,
) =>
  `📄(paper: "Krakoa", id: @KRK) {
    ${schema}
    📑(fragment: "Tactică", id: @KRK_FRG_TACTICA) {
        📥(param: "key")
        📥(param: "semnal")
        📥(param: "replica")
        ⚓️(condition: @INPUT ~ @ARGS::@SEMNAL) {
            ➡️ @ARGS::@KEY(reply: @ARGS::@REPLICA)
        }
    }
    👤(agent: "Deadpool", id: @KRK_AGT_DEADPOOL) {
        🔓(asset: "Wade Gear", id: @KRK_AST_WADE_GEAR) {
            🗡️(id: @FourthWall, engine: "FOURTH_WALL_BREACH", role: "O ieșire din consolă și o chemare jucăusă.")
            🗡️(id: @BoringBug, engine: "BORING_BUG", role: "Eliberarea Arhitectului de stresul profesional.")
        }
        🗂️(table: "Glume", id: @KRK_TAB_GLUME, prompt: false) {
            🔹(key: @FourthWall, semnal: "consol", replica: "Fă cu ochiul spre cititor.")
            🔹(key: @BoringBug, semnal: "bug", replica: "Spune că bug-urile sunt surprize de design.")
        }
        🔀(on: "INPUT") {
            ⚓️ {
                ➡️ 🔀 { ${call} }
            }
        }
    }
}
`;

async function load(source = world()) {
  const dir = mkdtempSync(join(tmpdir(), "genesis-facet-call-"));
  writeFileSync(join(dir, "index.kn"), source);
  return loadWorkspace(dir);
}

async function ask(text: string, source?: string) {
  const ws = await load(source);
  const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
  await rt.start();
  return { ws, r: await rt.input(ws.findAgent("Deadpool")!, text) };
}

describe("fațete chemabile", () => {
  it("se încarcă fără erori: cheia tabelului e id-ul fațetei", async () => {
    const ws = await load();
    assert.deepEqual(ws.problems, []);
  });

  it("apelul rulează pașii schemei: tonul din atribut, replica din apel, vocea lui Deadpool", async () => {
    const { r } = await ask("am găsit un bug");
    assert.equal(r.prompts.length, 1);
    assert.equal(r.prompts[0]!.agent, "Deadpool");
    const system = r.prompts[0]!.messages[0]!.content;
    assert.match(
      system,
      /Tipul mesajului: Heckle\.\nTon: theatrical — Eliberarea Arhitectului de stresul profesional\.\nInstrucțiune: Spune că bug-urile sunt surprize de design\./,
    );
    assert.doesNotMatch(system, /cititor/);
    // un singur agent: regula „vorbești doar în numele tău” n-are sens
    assert.ok(!system.includes(OWN_VOICE));
  });

  it("o schemă fără pași: chemarea e un speech cu textul fațetei și argumentele", async () => {
    const schema = SCHEMA.replace(/➡️ 💬[^]*?\n {8}\}\n/, "");
    const { ws, r } = await ask("am găsit un bug", world(schema));
    assert.deepEqual(ws.problems, []);
    const system = r.prompts[0]!.messages[0]!.content;
    assert.match(
      system,
      /Instrucțiune: Eliberarea Arhitectului de stresul profesional\. Motorul: BORING_BUG\.\nInstrucțiune: Spune că bug-urile sunt surprize de design\./,
    );
  });

  it("la încărcare: parametru de apel necunoscut, cel cerut lipsă, atributul de declarare lipsă", async () => {
    const ws = await load(
      world(
        SCHEMA.replace(
          '📥(param: "reply", call: true)',
          '📥(param: "reply", call: true, required: true)',
        ),
        '➡️ @FourthWall(glumă: "x")',
      ).replace(
        ', role: "Eliberarea Arhitectului de stresul profesional."',
        "",
      ),
    );
    const problems = ws.problems.join("\n");
    assert.match(problems, /nu are parametrul de apel «glumă»/);
    assert.match(problems, /cere la apel parametrul «reply»/);
    assert.match(problems, /🗡️? cere atributul «role»/u);
  });

  it("un parametru de apel nu se cere pe fațetă", async () => {
    const ws = await load();
    assert.ok(!ws.problems.some((p) => /reply/.test(p)));
  });
});

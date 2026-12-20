import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  buildPrompt,
  loadWorkspace,
  memberOf,
  MockProvider,
  Runtime,
} from "../src/index.ts";

function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-schemas-"));
  for (const [file, text] of Object.entries(files))
    writeFileSync(join(dir, file), text);
  return dir;
}

/** O fațetă nouă (⚔️) și una existentă cu reguli (🩺), plus o operație proprie. */
const SCHEMA = `📄(paper: "Reguli", id: @KRK_REGULI) {
    🧱(facet: "Abilitate", emoji: "🩺", name: "type", symbol: "vital") {
        📝[ "O abilitate a unui personaj sau a unui echipament." ]
        📥(param: "type", type: "text", required: true, doc: "Felul abilității.") {
            🔹(key: "Utility", doc: "folositoare în afara luptei")
            🔹(key: "Combat", doc: "de luptă")
        }
        📥(param: "status", doc: "Dacă se poate folosi acum.") {
            🔹(key: "READY", doc: "gata de folosit")
            🔹(key: "COOLDOWN", doc: "folosită recent")
        }
        📥(data: "text", label: "Instrucțiune", doc: "ce faci când o folosești")
    }
    🧱(facet: "Atac", emoji: "⚔️", name: "attack", strict: true) {
        📥(param: "attack", type: "text", required: true)
        📥(param: "bonus", type: "number")
        📥(param: "kind") { 🔹(key: "melee") 🔹(key: "ranged") }
    }
    🧱(op: "SIGN_TREATY") {
        📝[ "Semnează un tratat." ]
        📥(param: "with", type: "ref", required: true)
    }
}
`;

describe("scheme 🧱 din workspace", () => {
  it("o fațetă cu schemă: atributele, valorile și lista se verifică", async () => {
    const dir = workspace({
      "index.kn": `${SCHEMA}
📄(paper: "Krakoa", id: @KRK) {
    🔓(asset: "Cerebro", id: @KRK_AST_CEREBRO) {
        🩺(type: "Utility", status: "READY") [ "Găsește mutanți." ]
        🩺(type: "Telepatie", culoare: "albastru")
        ⚔️(attack: "Pumn", bonus: "mare", kind: "aerian")
        ⚔️(bonus: 2) [ "x" ]
        🧬(op: "SIGN_TREATY", ziua: "azi")
    }
}
`,
    });
    const ws = await loadWorkspace(dir);
    const messages = ws.issues.map((p) => `${p.severity} ${p.message}`);
    const has = (re: RegExp) =>
      assert.ok(
        messages.some((m) => re.test(m)),
        `lipsește ${re}:\n${messages.join("\n")}`,
      );
    has(/^error 🩺 nu știe atributul «culoare»/);
    has(/^warning 🩺 type: "Telepatie" nu e în schemă \(Utility, Combat\)/);
    has(/^error «bonus» e number în schema lui ⚔️, dar primește text/);
    has(/^error ⚔️ kind: "aerian" nu e în schemă/); // strict: eroare
    has(/^error ⚔ cere atributul «attack»/);
    has(/^error ⚔️ nu primește date \[ \]/);
    has(/^error 🧬 nu știe atributul «ziua»/);
    has(/^error 🧬 cere atributul «with»/);
    // prima 🩺 e corectă: nicio problemă pe rândul ei
    assert.ok(!ws.issues.some((p) => p.line === 26));
  });

  it("schema însăși: emoji de nucleu, fel lipsă, name: nedeclarat, 📥 fără nume", async () => {
    const dir = workspace({
      "index.kn": `📄(paper: "Reguli", id: @R) {
    🧱(facet: "Mesaj", emoji: "💬")
    🧱(id: @R_GOL)
    🧱(facet: "Vital", emoji: "🩺", name: "nume") { 📥(type: "text") }
    🧱(facet: "Altul", emoji: "🩺")
}
`,
    });
    const ws = await loadWorkspace(dir);
    const text = ws.problems.join("\n");
    assert.match(text, /💬 e o comandă a limbajului/);
    assert.match(text, /🧱 cere felul schemei/);
    assert.match(text, /name: "nume" nu e un atribut declarat/);
    assert.match(text, /📥 cere param:/);
    assert.match(text, /🩺 are deja o schemă: «Vital»/);
  });

  it("name: dă numele fațetei pentru ::@, iar atributele ei sunt membri", async () => {
    const dir = workspace({
      "index.kn": `${SCHEMA}
🔓(asset: "Wade Gear", id: @KRK_AST_GEAR) {
    🩺(status: "READY", type: "Utility") [ "Glume bune." ]
}
`,
    });
    const ws = await loadWorkspace(dir);
    const gear = ws.entities.get("KRK_AST_GEAR")!.cmd;
    const utility = memberOf(ws, gear, "UTILITY");
    assert.equal(utility?.kind, "facet");
    assert.ok(memberOf(ws, utility!.cmd!, "STATUS"));
    assert.ok(memberOf(ws, utility!.cmd!, "TEXT"));
  });

  it("în prompt: fațeta cu sensul ei, plus legenda", async () => {
    const dir = workspace({
      "index.kn": `${SCHEMA}
👤(agent: "Wade", id: @KRK_AGT_WADE) {
    🩺(type: "Utility", status: "READY") [ "Combaterea plictiselii prin glume bune." ]
}
`,
    });
    const ws = await loadWorkspace(dir);
    assert.deepEqual(ws.problems, []);
    const prompt = buildPrompt({
      ws,
      agent: ws.findAgent("wade")!,
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "user" },
      context: [],
      state: {},
    });
    assert.match(
      prompt,
      /Abilitate „Utility” \(folositoare în afara luptei; status: READY — gata de folosit\)\. Instrucțiune: Combaterea plictiselii prin glume bune\./,
    );
    assert.match(
      prompt,
      /Ce înseamnă fațetele[^\n]*\n- Abilitate: O abilitate a unui personaj sau a unui echipament\. type: Felul abilității; status: Dacă se poate folosi acum; Instrucțiune: ce faci când o folosești\./,
    );
  });

  it("RECALL pe o fațetă cu schemă aduce doar fațeta, cu sens", async () => {
    const dir = workspace({
      "index.kn": `${SCHEMA}
🔓(asset: "Wade Gear", id: @KRK_AST_GEAR) {
    🩺(type: "Utility", status: "READY") [ "Glume bune." ]
    🩺(type: "Combat", status: "COOLDOWN") [ "Katane." ]
}
👤(agent: "Wade", id: @KRK_AGT_WADE) {
    🔀(on: "INPUT") {
        ⚓️ {
            🧬(op: "RECALL", target: @KRK_AST_GEAR::@UTILITY)
            💬(to: @USER)
        }
    }
}
`,
    });
    const ws = await loadWorkspace(dir);
    assert.deepEqual(ws.problems, []);
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    const r = await rt.input(ws.findAgent("wade")!, "salut");
    const prompt = r.prompts.at(-1)!.messages[0]!.content;
    assert.match(prompt, /Abilitate „Utility” \(folositoare în afara luptei/);
    assert.doesNotMatch(prompt, /Katane/);
  });

  it("limbajul workspace-ului: \\simbol, șablon de completare, operații", async () => {
    const dir = workspace({ "index.kn": SCHEMA });
    const ws = await loadWorkspace(dir);
    const vital = ws.language.symbols.find((s) => s.words.includes("vital"));
    assert.equal(vital?.symbol, "🩺");
    const atac = ws.language.snippets.find((s) => s.words.includes("atac"));
    assert.equal(atac?.body, '⚔️(attack: "${1}")');
    assert.ok(ws.language.allOps().some((o) => o.name === "SIGN_TREATY"));
    assert.equal(ws.language.emojiSpec("⚔️")?.name, "Atac");
  });
});

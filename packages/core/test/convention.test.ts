// Convenția Krakoan: numele primul, apoi id; felurile unei comenzi se exclud; ➡️ de prisos;
// moștenirea după nume. Sugestiile au reparații, iar `applyEdits` le aplică.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  applyEdits,
  buildPrompt,
  declarationsOf,
  loadWorkspace,
  type Problem,
} from "../src/index.ts";

async function load(text: string) {
  const dir = mkdtempSync(join(tmpdir(), "genesis-convention-"));
  writeFileSync(join(dir, "index.kn"), text);
  const ws = await loadWorkspace(dir);
  /** Textul după reparațiile problemelor care se potrivesc cu `re`. */
  const fixed = (re: RegExp) =>
    applyEdits(
      text,
      ws.issues.filter((p) => re.test(p.message) && p.edit).map((p) => p.edit!),
    ).text;
  const find = (re: RegExp): Problem[] =>
    ws.issues.filter((p) => re.test(p.message));
  return { ws, fixed, find };
}

describe("Convenția Krakoan", () => {
  it("numele stă primul: sugestie, iar reparația păstrează separatorii", async () => {
    const { find, fixed } = await load(`📄(paper: "Krakoa", id: @KRK) {
    🧠(id: @KRK_CON_CEREBRO,
       concept: "Cerebro",
       tags: "telepatie") {
        📝[ "Găsește mutanți." ]
    }
    👤(agent: "Storm", id: @KRK_AGT_STORM) {
        ⚓️(event: "X") { 📌(target: @KRK_AGT_STORM, set: "HP", value: 3) }
    }
}
`);
    const hints = find(/e numele comenzii și stă primul/);
    assert.equal(hints.length, 2);
    assert.ok(hints.every((h) => h.severity === "hint"));
    const out = fixed(/stă primul/);
    assert.match(
      out,
      /🧠\(concept: "Cerebro",\n {7}id: @KRK_CON_CEREBRO,\n {7}tags: "telepatie"\)/,
    );
    assert.match(out, /📌\(set: "HP", target: @KRK_AGT_STORM, value: 3\)/);
  });

  it("id-ul stă imediat după nume; fără id nu se cere nimic", async () => {
    const { find, fixed } = await load(`📄(paper: "Krakoa", id: @KRK) {
    🧠(concept: "Cerebro", tags: "x", id: @KRK_CON_CEREBRO)
    🧠(concept: "Arakko", tags: "y")
    🧠(concept: "Sahara", id: @KRK_CON_SAHARA, tags: "z")
}
`);
    assert.equal(find(/id-ul stă imediat după nume/).length, 1);
    assert.match(
      fixed(/id-ul stă/),
      /🧠\(concept: "Cerebro", id: @KRK_CON_CEREBRO, tags: "x"\)/,
    );
  });

  it("➡️ de prisos în corpul unei ⚓️ sau al unui 🔁; apelurile își păstrează ➡️", async () => {
    const { find, fixed } = await load(`📄(paper: "Krakoa", id: @KRK) {
    📑(fragment: "Salut", id: @KRK_FRG_SALUT) { 💬 { 📂[ "Salut." ] } }
    👤(agent: "Storm", id: @KRK_AGT_STORM) {
        ⚓️(event: "X") {
            ➡️ 📌(set: "N", value: 1)
            ➡️ @KRK_FRG_SALUT
        }
        ⚓️(event: "Y") {
            🔁(max: 2) { ➡️ 💬 { 📂[ "x" ] } }
        }
    }
}
`);
    assert.equal(find(/e pas și fără ➡️/).length, 2);
    const out = fixed(/pas și fără ➡️/);
    assert.match(out, /\n {12}📌\(set: "N", value: 1\)/);
    assert.match(out, /➡️ @KRK_FRG_SALUT/);
    assert.match(out, /🔁\(max: 2\) \{ 💬/);
  });

  it("moștenirea după nume: alt nume adună, același nume înlocuiește", async () => {
    const { ws, find } = await load(`📄(paper: "Krakoa", id: @KRK) {
    👤(template: "Krakoan", id: @KRK_TPL) {
        🧩(stance: "Calm") [ "Liniștit." ]
        🧩(stance: "Loial") [ "Față de Krakoa." ]
        🔑[ "mutant" ]
    }
    👤(agent: "Storm", id: @KRK_AGT_STORM) {
        🔗(type: "Inheritance") [ @KRK_TPL ]
        🧩(stance: "Calm") [ "Ca uraganul din ochi." ]
        🧩(stance: "Regală") [ "Regina vremii." ]
        🔑[ "vreme" ]
    }
    👤(agent: "Kurt", id: @KRK_AGT_KURT) {
        🔗(type: "Inheritance") [ @KRK_TPL ]
        🔑(keys: "Kurt") [ "teleportare" ]
    }
}
`);
    const stances = (name: string) =>
      declarationsOf(ws.findAgent(name)!.cmd, ws)
        .filter((c) => c.emoji === "🧩")
        .map((c) => `${String(c.attrs![0]!.value)}: ${String(c.data![0])}`);
    assert.deepEqual(stances("Storm"), [
      "Loial: Față de Krakoa.",
      "Calm: Ca uraganul din ochi.",
      "Regală: Regina vremii.",
    ]);
    const keys = (name: string) =>
      declarationsOf(ws.findAgent(name)!.cmd, ws)
        .filter((c) => c.emoji === "🔑")
        .flatMap((c) => c.data!.map(String));
    assert.deepEqual(keys("Storm"), ["vreme"]);
    assert.deepEqual(keys("Kurt"), ["mutant", "teleportare"]);
    // doar 🔑 fără nume e o surpriză; 🧩 cu același nume scris e voit
    const hints = find(/înlocuiește .* moștenit/);
    assert.equal(hints.length, 1);
    assert.match(
      hints[0]!.message,
      /🔑 înlocuiește 🔑 moștenit din «Krakoan» \(același nume implicit «keys»\); ca să se adune, dă-i alt nume: 🔑\(keys: "…"\)/,
    );
    const prompt = buildPrompt({
      ws,
      agent: ws.findAgent("Storm")!,
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "user" },
      context: [],
      state: {},
    });
    assert.match(prompt, /Atitudine: Calm — Ca uraganul din ochi\./);
    assert.match(prompt, /Atitudine: Regală/);
    assert.doesNotMatch(prompt, /Liniștit/);
  });

  it("felurile unui 👤 se exclud; un atribut fără sens pentru fel e avertisment", async () => {
    const { find } = await load(`📄(paper: "Krakoa", id: @KRK) {
    👤(agent: "Storm", id: @KRK_AGT_STORM)
    👤(agent: "Kurt", actor: @KRK_AGT_STORM, id: @KRK_AGT_KURT)
    📑(fragment: "Scena", id: @KRK_FRG_SCENA) {
        👤(actor: @KRK_AGT_STORM, model: "x")
    }
    🧱(struct: "Poartă", id: @KRK_TYP_POARTA, emoji: "🚪")
}
`);
    const two = find(/e deja «agent»; «actor» e alt fel de 👤/);
    assert.equal(two.length, 1);
    assert.equal(two[0]!.severity, "error");
    const model = find(/«model» nu are efect pe un 👤 «actor»/);
    assert.equal(model.length, 1);
    assert.equal(model[0]!.severity, "warning");
    assert.equal(find(/«emoji» nu are efect pe un 🧱 «struct»/).length, 1);
  });

  it("la 👤, template: true e eroare; reparația îl face model cu nume", async () => {
    const { find, fixed } = await load(`📄(paper: "Krakoa", id: @KRK) {
    👤(agent: "Krakoan", id: @KRK_TPL, template: true)
}
`);
    const err = find(/la 👤, template e un fel, nu un marcaj/);
    assert.equal(err.length, 1);
    assert.equal(err[0]!.severity, "error");
    assert.match(
      fixed(/template e un fel/),
      /👤\(template: "Krakoan", id: @KRK_TPL\)/,
    );
  });

  it("applyEdits: de la sfârșit spre început, fără suprapuneri", () => {
    const r = applyEdits("abcdef", [
      { start: 0, end: 1, newText: "A" },
      { start: 4, end: 6, newText: "EF" },
      { start: 3, end: 5, newText: "X" },
    ]);
    assert.equal(r.text, "AbcdEF");
    assert.equal(r.applied, 2);
  });
});

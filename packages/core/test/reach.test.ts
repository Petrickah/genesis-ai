import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { explain, loadWorkspace } from "../src/index.ts";

function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-reach-"));
  for (const [file, text] of Object.entries(files))
    writeFileSync(join(dir, file), text);
  return dir;
}

const INDEX = `📄(paper: "Krakoa", id: @KRK) {
    🧱(facet: "Paza", emoji: "🛡️") {
        📥(param: "level", type: "text", required: true)
        📥(data: "ref", doc: "cine păzește")
    }
    🧠(concept: "Porțile", id: @KRK_CON_PORTI) {
        📝[ "Porțile leagă Krakoa de lume." ]
        🛡️(level: "omega") [ @KRK_AGT_XAVIER ]
        🔑[ "portal" ]
    }
    🧠(concept: "Arakko", id: @KRK_CON_ARAKKO) { 📝[ "Insula soră." ] }
    🧠(concept: "Selene", id: @KRK_CON_SELENE) { 📝[ "Nimeni nu o cheamă." ] }
}
➡️ 📄(paper: "Pornire", id: @KRK_PAP_PORNIRE) {
    ➡️ 🧬(op: "RECALL", target: @KRK_CON_ARAKKO)
}
👤(agent: "Xavier", id: @KRK_AGT_XAVIER) {
    🔀(on: "INPUT") { ⚓️ {
        🧬(op: "RECALL", query: @INPUT, from: @KRK)
        💬(to: @USER)
    } }
}
`;

describe("ce ajunge la agent: transparența datelor", () => {
  it("fațeta cu schemă se numește după schemă; ce primește agentul; cine o aduce", async () => {
    const ws = await loadWorkspace(workspace({ "index.kn": INDEX }));
    const porti = (explain(ws, "@KRK_CON_PORTI") ?? []).join("\n");
    assert.match(porti, /::@PAZA = 🛡️ level: "omega"/);
    assert.match(
      porti,
      /Ce primește un agent când o aduce \(\d+ din 4000 caractere\):\n {2}│ Porțile leagă Krakoa de lume\. \(Paza/,
    );
    assert.match(
      porti,
      /Xavier: RECALL după cuvinte din @KRK, când mesajul pomenește „Porțile” sau 🔑 portal/,
    );
    const arakko = (explain(ws, "@KRK_CON_ARAKKO") ?? []).join("\n");
    assert.match(
      arakko,
      /Pornire: RECALL @KRK_CON_ARAKKO .* un program, nu un agent, și nu urmează niciun 💬: ce aduce se pierde/,
    );
    const selene = (explain(ws, "@KRK_CON_SELENE") ?? []).join("\n");
    // e în @KRK, deci căutarea lui Xavier o poate găsi; altfel ar fi „nimeni”
    assert.match(selene, /Xavier: RECALL după cuvinte/);
  });

  it("check: RECALL care nu ajunge la nimeni, legătură ruptă în datele unei fațete", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": INDEX.replace(
          "[ @KRK_AGT_XAVIER ]",
          "[ @KRK_AGT_MAGNETO ]",
        ),
      }),
    );
    const all = ws.problems.join("\n");
    assert.match(all, /🛡 @KRK_AGT_MAGNETO nu există \(legătură ruptă\)/);
    assert.match(
      ws.issues.map((p) => p.message).join("\n"),
      /RECALL într-un program, fără niciun 💬 după el/,
    );
    // RECALL-ul din agent, urmat de 💬, nu e semnalat
    assert.equal(
      ws.issues.filter((p) => /fără niciun 💬/.test(p.message)).length,
      1,
    );
  });

  it("nimeni: o intrare pe care niciun agent nu o aduce", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `🧠(concept: "Hox", id: @KRK_CON_HOX) { 📝[ "Exploziile Hox." ] }\n`,
      }),
    );
    assert.match(
      (explain(ws, "@KRK_CON_HOX") ?? []).join("\n"),
      /Cine o poate aduce:\n {2}nimeni: niciun agent nu o aduce/,
    );
  });
});

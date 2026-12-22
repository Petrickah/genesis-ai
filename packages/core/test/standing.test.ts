// RECALL în fișă: o intrare mereu în contextul agentului (și al celor care moștenesc
// modelul), cu scopul ei (label). Plus fațetele-metadată (schemă cu prompt: false).
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { explain, loadWorkspace, MockProvider, Runtime } from "../src/index.ts";

function workspace(agent: string): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-standing-"));
  writeFileSync(
    join(dir, "index.kn"),
    `📄(paper: "Krakoa", id: @KRK) {
    🧱(facet: "Timp", emoji: "⏳", prompt: false) [ "Când s-a scris." ] {
        📥(param: "zi", type: "text")
    }
    🗂️(table: "Fundamental Laws", id: @KRK_TAB_LEGI) {
        ⏳(zi: "2026-12-22")
        🔹(key: @Poarta, value: "Nimeni nu trece fără acord.")
    }
    🧠(concept: "Porțile", id: @KRK_CON_PORTI) {
        📝[ "Porțile leagă Krakoa de lume." ]
        ⏳(zi: "2026-12-22")
    }
    👤(template: "Krakoan", id: @KRK_TPL_KRAKOAN) {
        🧬(op: "RECALL", target: @KRK_TAB_LEGI, label: "Policy")
    }
${agent}
}
`,
  );
  return dir;
}

const STORM = `    👤(agent: "Storm", id: @KRK_AGT_STORM) {
        🔗(type: "Inheritance") [ @KRK_TPL_KRAKOAN ]
        🔗(type: "Concepte") [ @KRK_CON_PORTI ]
        🧬(op: "RECALL", target: @KRK_CON_PORTI)
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "lege") {
                🧬(op: "RECALL", target: @KRK_TAB_LEGI)
                💬(type: "Reply", to: @USER)
            }
            ⚓️ {
                💬(type: "Reply", to: @USER)
            }
        }
    }`;

async function system(input: string, agent = STORM) {
  const ws = await loadWorkspace(workspace(agent));
  const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
  await rt.start();
  const r = await rt.input(ws.findAgent("Storm")!, input);
  return { ws, system: r.prompts[0]!.messages[0]!.content };
}

describe("RECALL în fișă: mereu în context", () => {
  it("fără avertismente: în fișă, RECALL-ul nu e un pas pierdut", async () => {
    const ws = await loadWorkspace(workspace(STORM));
    assert.deepEqual(ws.problems, []);
  });

  it("din model, cu scopul în titlu; și al agentului, alături", async () => {
    const { system: s } = await system("salut");
    assert.match(
      s,
      /\n## Policy: Fundamental Laws\nPoarta: Nimeni nu trece fără acord\.\n/,
    );
    assert.match(s, /\n## Porțile\nPorțile leagă Krakoa de lume\./);
  });

  it("un RECALL pe ramură spre aceeași intrare n-o repetă", async () => {
    const { system: s } = await system("ce lege aveți?");
    assert.equal(s.match(/Fundamental Laws/g)?.length, 1);
  });

  it("de două ori aceeași intrare în fișă: o dată, cu label-ul dat", async () => {
    const { system: s } = await system(
      "salut",
      STORM.replace(
        '🧬(op: "RECALL", target: @KRK_CON_PORTI)',
        '🧬(op: "RECALL", target: @KRK_CON_PORTI)\n        🧬(op: "RECALL", target: @KRK_CON_PORTI, label: "Geografie")',
      ),
    );
    assert.equal(s.match(/Porțile leagă/g)?.length, 1);
    assert.match(s, /## Geografie: Porțile\n/);
  });

  it("al agentului îl înlocuiește pe al modelului (aceeași țintă)", async () => {
    const { system: s } = await system(
      "salut",
      STORM.replace(
        '🔗(type: "Concepte")',
        '🧬(op: "RECALL", target: @KRK_TAB_LEGI, label: "Lege")\n        🔗(type: "Concepte")',
      ),
    );
    assert.equal(s.match(/Fundamental Laws/g)?.length, 1);
    assert.match(s, /## Lege: Fundamental Laws/);
  });

  it("label pe un RECALL de pe ramură", async () => {
    const { system: s } = await system(
      "salut",
      STORM.replace(
        `⚓️ {
                💬`,
        `⚓️ {
                🧬(op: "RECALL", target: @KRK_CON_PORTI, label: "Geografie")
                💬`,
      ).replace('        🧬(op: "RECALL", target: @KRK_CON_PORTI)\n', ""),
    );
    assert.match(s, /\n## Geografie: Porțile\n/);
  });

  it("/explică: 🔗 dă doar numele; RECALL-urile din fișă sunt separat", async () => {
    const ws = await loadWorkspace(workspace(STORM));
    const text = explain(ws, "Storm")!.join("\n");
    assert.match(text, /🔗 Concepte → @KRK_CON_PORTI {3}\(doar numele\)/);
    assert.match(
      text,
      /Mereu în context \(RECALL în fișă\):\n {2}Policy: Fundamental Laws \(@KRK_TAB_LEGI\) {3}← din Krakoan/,
    );
  });
});

describe("o fațetă-metadată: 🧱(facet:, prompt: false)", () => {
  it("nu intră în text și nici în legendă", async () => {
    const { system: s } = await system("salut");
    assert.doesNotMatch(s, /Timp|2026-12-22|Ce înseamnă fațetele/);
  });
});

describe("fațetele fără schemă", () => {
  it("o sugestie pe emoji, la primul loc, cu numărul de folosiri", async () => {
    const ws = await loadWorkspace(
      workspace(
        STORM.replace(
          '🔗(type: "Concepte")',
          '🌀(power: "Weather") [ "Vremea." ]\n        🌀(power: "Rain")\n        🔗(type: "Concepte")',
        ),
      ),
    );
    const hints = ws.issues
      .filter((i) => i.severity === "hint")
      .map((i) => i.message);
    assert.deepEqual(hints, [
      '🌀 nu are schemă (2 folosiri): în prompt apare în forma generică, iar atributele nu se verifică; o definești cu 🧱(facet: "…", emoji: "🌀")',
    ]);
    assert.deepEqual(ws.problems, []);
  });
});

describe("o declarație din fișă legată de fișier", () => {
  it("rândul din .kn e instrucțiunea; secțiunea din .md intră în cunoștințe", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-attached-"));
    writeFileSync(
      join(dir, "Legi.md"),
      "# Legi\n\n## 1. **POARTA (RESPECT THE GATE)**\n\nNimeni nu trece fără acord; porțile țin minte cine a trecut.\n\n## 2. **ALTCEVA**\n\nAlt text.\n",
    );
    writeFileSync(
      join(dir, "index.kn"),
      `📄(paper: "Krakoa", id: @KRK) {
    📄(paper: "Legi", id: @KRK_PAP_LEGI, file: "Legi.md") {
        ⚖️(id: @KRK_LEG_POARTA, intent: "Poarta", value: "Respect the gate", file: "#") [ "Nimeni nu trece fără acord." ]
        📄(paper: "Anexe", id: @KRK_PAP_ANEXE, file: "Legi.md#Altceva")
    }
    👤(agent: "Storm", id: @KRK_AGT_STORM) {
        🔗(type: "Inheritance") [ @KRK_PAP_LEGI ]
    }
}
`,
    );
    const ws = await loadWorkspace(dir);
    assert.deepEqual(ws.problems, []);
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.start();
    const r = await rt.input(ws.findAgent("Storm")!, "salut");
    const s = r.prompts[0]!.messages[0]!.content;
    assert.match(
      s,
      /\nPrincipiu „Poarta” \(„Respect the gate”\): Nimeni nu trece fără acord\.\n/,
    );
    assert.match(
      s,
      /\n## Principiu: Poarta\nNimeni nu trece fără acord; porțile țin minte cine a trecut\.(\n|$)/,
    );
    assert.doesNotMatch(s, /\*\*POARTA/);
    // un 📄 moștenit e un container: rândul lui și calea fișierului nu intră, secțiunea da
    assert.doesNotMatch(s, /📄|Legi\.md/);
    assert.match(s, /\n## Anexe\n[^]*Alt text\./);
  });
});

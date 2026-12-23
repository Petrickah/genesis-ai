import assert from "node:assert/strict";
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  buildPrompt,
  explain,
  loadWorkspace,
  programs,
  MockProvider,
  Runtime,
} from "../src/index.ts";

const EXAMPLES = fileURLToPath(
  new URL("../../../docs/examples", import.meta.url),
);

/** Exemplele, plus o masă la Hellfire Gala: un template cu legături și un pas ➡️. */
async function workspace() {
  const dir = mkdtempSync(join(tmpdir(), "genesis-explain-"));
  cpSync(EXAMPLES, dir, { recursive: true });
  writeFileSync(
    join(dir, "scenes", "gala.kn"),
    `➡️ 📄(paper: "Hellfire Gala", id: @KRK_PAP_GALA) {
    🧠(concept: "Masa Hellfire", id: @KRK_CON_GALA_TABLE) {
        📝[ "Unde se negociază la gală." ]
    }
    👤(template: "Oaspete la gală", id: @KRK_TPL_GUEST) {
        🔗(type: "Masa") [ @KRK_CON_GALA_TABLE ]
        🧩(stance: "Rece") [ "Diplomat" ]
        ➡️ 🔀 {
            ⚓️ {
                ➡️ 🧬(op: "RECALL", target: @KRK_CON_GALA_TABLE)
            }
        }
    }
    ➡️ 👤(agent: "Selene", id: @KRK_AGT_SELENE) {
        🔗(type: "Inheritance") [ @KRK_TPL_GUEST ]
        🔗(type: "Rivală") [ @KRK_CON_GALA_TABLE ]
        🧩(stance: "Rece") [ "Calculată" ]
        ⚓️(event: "GALA") {
            💬 { 📝[ "Ridică un toast." ] }
        }
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "gală") {
                ➡️ 💬(type: "Reply", to: @USER) { 📝[ "Vorbește despre gală." ] }
            }
        }
    }
    ➡️ 📡(event: "GALA")
}
`,
  );
  return loadWorkspace(dir);
}

describe("moștenirea și /explică", () => {
  it("legăturile 🔗 din template se adună cu ale agentului", async () => {
    const ws = await workspace();
    const prompt = buildPrompt({
      ws,
      agent: ws.findAgent("Selene")!,
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "user" },
      context: [],
      state: {},
    });
    assert.match(prompt, /Legătură \(Masa\): Masa Hellfire\./);
    assert.match(prompt, /Legătură \(Rivală\): Masa Hellfire\./);
    // 🧩 proprie, cu același nume, o înlocuiește pe cea din template
    assert.match(prompt, /Atitudine: Rece — Calculată/);
    assert.doesNotMatch(prompt, /Diplomat/);
  });

  it("/explică arată sursa fiecărei declarații, ce e ignorat și ce face /run", async () => {
    const ws = await workspace();
    const text = explain(ws, "Selene")!.join("\n");
    assert.match(
      text,
      /🔗 Masa → @KRK_CON_GALA_TABLE {3}\(doar numele\) {3}← din Oaspete la gală/,
    );
    assert.match(text, /🔗 Rivală → @KRK_CON_GALA_TABLE {3}\(doar numele\)\n/);
    assert.match(text, /🧩 stance: "Rece" \[Diplomat\].*→ înlocuit de rândul/);
    assert.match(text, /pașii ➡️ nu se moștenesc\):\n {2}➡️ 🔀 \{ 1 rând \}/);
    assert.match(text, /🔀 on: INPUT .*\n {4}1\. @INPUT ~ "gală" → 💬 Reply/);
    assert.match(text, /La \/run @KRK_AGT_SELENE:\n {2}niciun pas ➡️/);

    const paper = explain(ws, "@KRK_PAP_GALA")!.join("\n");
    assert.match(paper, /➡️ 👤 agent: "Selene".*n-are pași ➡️: nu face nimic/);

    const template = explain(ws, "@KRK_TPL_GUEST")!.join("\n");
    assert.match(template, /E un model \(template\): nu rulează singur/);
    assert.match(template, /Îl moștenesc: Selene/);
  });

  it("un program pornit cu text: cine reacționează la eveniment vede textul", async () => {
    const ws = await workspace();
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    const r = await rt.run(ws.entities.get("KRK_PAP_GALA")!, "Cine plătește?");
    const user = r.prompts[0]!.messages.at(-1)!.content;
    assert.match(
      user,
      /Eveniment: GALA; mesajul utilizatorului: „Cine plătește\?”/,
    );
  });

  it("/programe și „Folosit din”: cine cheamă un program; un ➡️ spre un concept îl aduce în context", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-programs-"));
    cpSync(EXAMPLES, dir, { recursive: true });
    writeFileSync(
      join(dir, "scenes", "gala.kn"),
      `➡️ 📄(paper: "Hellfire Gala", id: @KRK_PAP_GALA) {
    🧠(concept: "Masa Hellfire", id: @KRK_CON_GALA_TABLE) {
        📝[ "Unde se negociază la gală." ]
    }
    👤(agent: "Selene", id: @KRK_AGT_SELENE) {
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "gală") {
                ➡️ @KRK_PAP_GALA
            }
            ⚓️(condition: @INPUT ~ "masa") {
                ➡️ @KRK_CON_GALA_TABLE
            }
        }
    }
    ➡️ 📡(event: "GALA")
}
`,
    );
    const ws = await loadWorkspace(dir);
    assert.ok(
      !ws.problems.some((p) => /@KRK_CON_GALA_TABLE/.test(p)),
      ws.problems.join("\n"),
    );
    assert.match(
      explain(ws, "@KRK_AGT_SELENE")!.join("\n"),
      /➡️ @KRK_CON_GALA_TABLE → în context \(cunoștințe\)/,
    );
    const list = programs(ws).join("\n");
    assert.match(
      list,
      /📄 Hellfire Gala · @KRK_PAP_GALA .*\n {4}chemat din: Selene/,
    );
    const text = explain(ws, "@KRK_PAP_GALA")!.join("\n");
    assert.match(
      text,
      /Folosit din:\n {2}➡️ din Selene {3}\(scenes\/gala\.kn:\d+\)/,
    );
  });
});

describe("/explică: rândurile lungi", () => {
  it("un rând tăiat își închide șirul și parantezele", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-short-"));
    const long = "porțile Krakoa, Cerebro, Hellfire Gala, Arakko, ".repeat(4);
    writeFileSync(
      join(dir, "index.kn"),
      `👤(agent: "Storm", id: @T_AGT_STORM) {
    📝[ "${long}" ]
    🔀(on: "INPUT") {
        ⚓️(condition: @INPUT ≈ "${long}") {
            💬 { 📝[ "x" ] }
        }
    }
}
`,
    );
    const ws = await loadWorkspace(dir);
    const cut = explain(ws, "@T_AGT_STORM")!.filter((l) => l.includes("…"));
    assert.ok(cut.length >= 2, cut.join("\n"));
    for (const line of cut) {
      assert.equal((line.match(/"/g) ?? []).length % 2, 0, line);
      assert.equal(
        (line.match(/\[/g) ?? []).length,
        (line.match(/\]/g) ?? []).length,
        line,
      );
    }
  });
});

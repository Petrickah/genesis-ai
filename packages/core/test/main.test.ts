// main: true: habitatul și agentul cu care pornește consola.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadWorkspace, MockProvider, Runtime } from "../src/index.ts";

function workspace(index: string, krakoa: string): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-main-"));
  mkdirSync(join(dir, "h"));
  writeFileSync(join(dir, "index.kn"), index);
  writeFileSync(
    join(dir, "common.kn"),
    `📄(paper: "Common", id: @T_COMMON) {
    👤(agent: "Storm", id: @T_AGT_STORM)
}
`,
  );
  writeFileSync(join(dir, "h", "krakoa.kn"), krakoa);
  return dir;
}

const INDEX = (main: string) => `📄(paper: "W", id: @W) {
    📄(paper: "Common", file: "common.kn")
    📄(paper: "Krakoa", file: "h/krakoa.kn"${main})
}
`;

describe("main: true", () => {
  it("pe linia care importă habitatul sau pe habitat; principal e alias", async () => {
    for (const [index, head] of [
      [INDEX(", main: true"), ""],
      [INDEX(""), ", principal: true"],
    ] as const) {
      const ws = await loadWorkspace(
        workspace(
          index,
          `📄(paper: "Krakoa", id: @T_KRAKOA${head}) {
    👤(agent: "Kurt", id: @T_AGT_KURT)
    👤(agent: "Cypher", id: @T_AGT_CYPHER, principal: true)
}
`,
        ),
      );
      assert.deepEqual(ws.problems, []);
      assert.deepEqual(
        ws.mainHabitats().map((h) => h.entity.id),
        ["T_KRAKOA"],
      );
      assert.deepEqual(
        ws.mainAgents().map((a) => a.key),
        ["T_AGT_CYPHER"],
      );
    }
  });

  it("fără main: nimic marcat (consola ia primul găsit)", async () => {
    const ws = await loadWorkspace(
      workspace(
        INDEX(""),
        `📄(paper: "Krakoa", id: @T_KRAKOA) {\n    👤(agent: "Kurt", id: @T_AGT_KURT)\n}\n`,
      ),
    );
    assert.deepEqual(ws.mainHabitats(), []);
    assert.deepEqual(ws.mainAgents(), []);
  });

  it("doi principali sau main pe altceva: avertismente", async () => {
    const ws = await loadWorkspace(
      workspace(
        INDEX(", main: true"),
        `📄(paper: "Krakoa", id: @T_KRAKOA) {
    👤(agent: "Kurt", id: @T_AGT_KURT, main: true)
    👤(agent: "Cypher", id: @T_AGT_CYPHER, main: true)
    👤(actor: @T_AGT_STORM, main: true)
    📄(paper: "Secțiune", id: @T_SECTIUNE, main: true)
}
`,
      ),
    );
    const text = ws.problems.join("\n");
    assert.match(
      text,
      /mai mulți agenți principali \(main: true\): Kurt, Cypher/,
    );
    assert.match(text, /main: true merge doar pe un agent/);
    assert.match(text, /main: true pe „Secțiune”, care nu e nici habitat/);
  });
});

describe("main: true pe un program ➡️ 📄", () => {
  const PROGRAM = (
    main: string,
    reply: string,
  ) => `📄(paper: "Krakoa", id: @T_KRAKOA) {
    ➡️ 📄(paper: "Cypher Protocol", id: @T_PAP_CYPHER${main}) {
        📌(set: "PORNIT", value: true)
        ➡️ 👤(agent: "Cypher", id: @T_AGT_CYPHER) {
            ➡️ 🔀 {
                ⚓️(condition: @T_PAP_CYPHER::@PORNIT) {
                    ${reply}
                }
            }
        }
    }
}
`;

  it("rulează la pornire, cu text fix", async () => {
    const ws = await loadWorkspace(
      workspace(
        INDEX(""),
        PROGRAM(
          ", main: true",
          '💬(type: "Reply", to: @USER) { 📂[ "Bun venit în Krakoa!" ] }',
        ),
      ),
    );
    assert.deepEqual(ws.problems, []);
    assert.deepEqual(
      ws.mainPrograms().map((p) => p.id),
      ["T_PAP_CYPHER"],
    );
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    const r = await rt.start();
    assert.deepEqual(
      r.messages.map((m) => m.text),
      ["Bun venit în Krakoa!"],
    );
  });

  it("un 💬 fără text fix cheamă LLM-ul: e alegerea programului, iar check o arată", async () => {
    const ws = await loadWorkspace(
      workspace(
        INDEX(""),
        PROGRAM(", main: true", '💬(type: "Reply", to: @USER)'),
      ),
    );
    assert.deepEqual(
      ws.issues.filter((i) => i.severity === "hint").map((i) => i.message),
      [
        "programul de pornire „Cypher Protocol” cheamă LLM-ul aici (un 💬 fără text fix 📂): la fiecare pornire a consolei, un apel plătit",
      ],
    );
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    const r = await rt.start();
    assert.equal(r.prompts.length, 1);
  });

  it("cu text fix, nicio sugestie; regulile de INPUT nu contează", async () => {
    const ws = await loadWorkspace(
      workspace(
        INDEX(""),
        PROGRAM(
          ", main: true",
          '💬(type: "Reply", to: @USER) { 📂[ "Bun venit în Krakoa!" ] }',
        ).replace(
          "➡️ 🔀 {",
          `🔀(on: "INPUT") { ⚓️ { 💬(type: "Reply", to: @USER) } }
            ➡️ 🔀 {`,
        ),
      ),
    );
    assert.deepEqual(
      ws.issues.filter((i) => i.severity === "hint"),
      [],
    );
  });

  it("fără main: true, un program dintr-un fișier importat nu pornește singur", async () => {
    const ws = await loadWorkspace(
      workspace(
        INDEX(""),
        PROGRAM(
          "",
          '💬(type: "Reply", to: @USER) { 📂[ "Bun venit în Krakoa!" ] }',
        ),
      ),
    );
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    assert.deepEqual((await rt.start()).messages, []);
  });
});

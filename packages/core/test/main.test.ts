// main: true: habitatul și agentul cu care pornește consola.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadWorkspace } from "../src/index.ts";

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
    assert.match(text, /main: true pe „Secțiune”, care nu e un habitat/);
  });
});

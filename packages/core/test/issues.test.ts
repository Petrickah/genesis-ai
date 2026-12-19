import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadWorkspace } from "../src/index.ts";

/** Un workspace mic, cu fișierele date (calea relativă → text). */
function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-issues-"));
  for (const [file, text] of Object.entries(files))
    writeFileSync(join(dir, file), text);
  return dir;
}

describe("problemele de la încărcare, cu loc", () => {
  it("o eroare de sintaxă are fișier, linie, coloană și offset", async () => {
    const dir = workspace({
      "index.kn":
        '📄(paper: "Cerebro", id: @CEREBRO) {\n    🧠(concept: "Porți" id: @PORTI)\n}\n',
    });
    const ws = await loadWorkspace(dir);
    const [p] = ws.issues;
    assert.equal(p?.severity, "error");
    assert.equal(p?.file, "index.kn");
    assert.equal(p?.line, 2);
    assert.ok(p?.col && p.col > 20);
    assert.equal(typeof p?.start, "number");
    assert.match(ws.problems[0]!, /^index\.kn:2:\d+: /);
  });

  it("legătură ruptă, atribut necunoscut, atribut lipsă, alias: fiecare cu tipul lui", async () => {
    const dir = workspace({
      "index.kn": [
        '📄(paper: "Krakoa", id: @KRK) {',
        '    👤(agent: "Storm", id: @STORM) {',
        '        🔀(on: "INPUT") {',
        '            ⚓️(condiție: @INPUT ~ "porți") {',
        '                💬(to: @NIMENI, culoare: "albastru") { 📝[ "x" ] }',
        "            }",
        "        }",
        "    }",
        "    🛰️(id: @CANAL) [ @STORM ]",
        "}",
        "",
      ].join("\n"),
    });
    const ws = await loadWorkspace(dir);
    const find = (re: RegExp) => ws.issues.find((i) => re.test(i.message));

    const broken = find(/@NIMENI nu există/);
    assert.equal(broken?.severity, "error");
    assert.equal(broken?.line, 5);
    assert.equal(broken?.token, "@NIMENI");

    const unknown = find(/nu știe atributul «culoare»/);
    assert.equal(unknown?.severity, "warning");
    assert.equal(unknown?.line, 5);
    assert.ok(unknown?.col);

    const missing = find(/cere atributul «listener»/);
    assert.equal(missing?.severity, "warning");
    assert.equal(missing?.line, 9);

    const alias = find(/«condiție» e aliasul lui «condition»/);
    assert.equal(alias?.severity, "hint");
    assert.deepEqual(alias?.fix, { from: "condiție", to: "condition" });
    // sugestiile nu apar în consolă
    assert.ok(!ws.problems.some((p) => p.includes("aliasul")));
  });

  it("o operație cunoscută are atributele ei; una din ops/ sau narativă e deschisă", async () => {
    const dir = workspace({
      "index.kn": [
        '📄(paper: "Krakoa", id: @KRK) {',
        '    ➡️ 🧬(op: "RECALL", target: @KRK, culoare: "roșu")',
        '    ➡️ 🧬(op: "DESCHIDE_POARTA", culoare: "roșu")',
        '    ➡️ 🧬(op: "WRITE", în: @HABITAT)',
        "}",
        "",
      ].join("\n"),
    });
    const ws = await loadWorkspace(dir);
    const unknown = ws.issues.filter((i) =>
      /nu știe atributul/.test(i.message),
    );
    assert.deepEqual(
      unknown.map((i) => i.line),
      [2],
    );
    assert.ok(ws.issues.some((i) => i.fix?.from === "în" && i.fix.to === "in"));
  });

  it("overlay: conținutul nesalvat din editor câștigă în fața discului", async () => {
    const dir = workspace({
      "index.kn": '📄(paper: "Krakoa", id: @KRK)\n',
    });
    const ws = await loadWorkspace(dir, {
      overlay: new Map([
        [join(dir, "index.kn"), '📄(paper: "Krakoa" id: @KRK)\n'],
      ]),
    });
    assert.equal(ws.issues[0]?.severity, "error");
  });
});

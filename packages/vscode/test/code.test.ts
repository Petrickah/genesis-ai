import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadWorkspace } from "@genesis/core";
import {
  codeDefinition,
  diagnostics,
  readFromDisk,
  semanticTokens,
  signatureHelp,
} from "../src/language.ts";

const REGULI = `// reguli
export function modificator(ctx, scor) {
  return Math.floor((scor - 10) / 2);
}

export const abilitate = {
  run(ctx, facet) {
    return "success";
  },
};
`;

const INDEX = `📄(paper: "Danger Room", id: @DR) {
    🧱(function: "modificator", file: "reguli.ts") { 📥(param: "scor", type: "number") }
    🧱(dice: "test", roll: "1d20")
    🧱(facet: "Abilitate", emoji: "🩺", name: "type", file: "reguli.ts") {
        📥(param: "type", required: true)
    }
    🧱(facet: "Atac", emoji: "⚔️") { 📥(param: "bonus", type: "number", required: true) }
    🧱(struct: "Personaj", id: @DR_TYP_PJ) { 📌(set: "HP", type: "number") }
    🔓(asset: "Kurt", id: @DR_KURT, type: @DR_TYP_PJ) {
        📌(set: "FOR", value: modificator(14) + test())
        🩺(cooldown: 2)
        ⚔️ [ "x" ]
    }
}
`;

async function setup() {
  const root = mkdtempSync(join(tmpdir(), "genesis-lsp-code-"));
  writeFileSync(join(root, "index.kn"), INDEX);
  writeFileSync(join(root, "reguli.ts"), REGULI);
  return { root, ws: await loadWorkspace(root) };
}

const lineOf = (text: string, needle: string) =>
  text.split("\n").findIndex((l) => l.includes(needle));

describe("editorul: codul din workspace", () => {
  it("signature help pentru funcții și zaruri", async () => {
    const { ws } = await setup();
    const text = '📌(set: "X", value: modificator(';
    const sig = signatureHelp(ws, text, { line: 0, character: text.length });
    assert.equal(sig?.label, "modificator(scor)");
    assert.equal(sig?.active, 0);
    const roll = 'roll("1d20", ';
    const s2 = signatureHelp(ws, roll, { line: 0, character: roll.length });
    assert.equal(s2?.label, "roll(notation, etichetă?)");
    assert.equal(s2?.active, 1);
  });

  it("go to definition: din apel și din emoji în exportul din .ts", async () => {
    const { root, ws } = await setup();
    const row = lineOf(INDEX, "modificator(14)");
    const col = INDEX.split("\n")[row]!.indexOf("modificator(14)") + 3;
    const loc = codeDefinition(
      ws,
      INDEX,
      { line: row, character: col },
      readFromDisk,
    );
    assert.deepEqual(loc, { file: join(root, "reguli.ts"), line: 2, col: 1 });
    const facetRow = lineOf(INDEX, "🩺(cooldown");
    const at = INDEX.split("\n")[facetRow]!.indexOf("🩺");
    const facet = codeDefinition(
      ws,
      INDEX,
      { line: facetRow, character: at + 1 },
      readFromDisk,
    );
    assert.equal(facet?.line, 6);
  });

  it("semantic tokens: fațetele cu schemă, funcțiile și zarurile din workspace", async () => {
    const { ws } = await setup();
    const tokens = semanticTokens(ws, INDEX);
    const at = (row: number) =>
      tokens.filter((t) => t.line === row).map((t) => t.type);
    assert.deepEqual(at(lineOf(INDEX, "modificator(14)")), [
      "function",
      "macro",
    ]);
    assert.deepEqual(at(lineOf(INDEX, "🩺(cooldown")), ["function"]);
    assert.deepEqual(at(lineOf(INDEX, "⚔️ [")), ["type"]);
  });

  it("quick fix: atributul și câmpul cerut se adaugă", async () => {
    const { root, ws } = await setup();
    const d = diagnostics(ws, readFromDisk).filter((x) => x.insert);
    const titles = d.map((x) => x.insert!.title).sort();
    assert.deepEqual(titles, [
      "Adaugă atributul «bonus»",
      "Adaugă atributul «type»",
      "Adaugă câmpul «HP»",
    ]);
    const apply = (title: string) => {
      const fix = d.find((x) => x.insert!.title === title)!.insert!;
      const rows = INDEX.split("\n");
      const row = rows[fix.range.start.line]!;
      rows[fix.range.start.line] =
        row.slice(0, fix.range.start.character) +
        fix.newText +
        row.slice(fix.range.end.character);
      return rows.join("\n");
    };
    assert.match(
      apply("Adaugă atributul «type»"),
      /🩺\(type: "", cooldown: 2\)/,
    );
    assert.match(apply("Adaugă atributul «bonus»"), /⚔️\(bonus: 0\) \[ "x" \]/);
    assert.match(
      apply("Adaugă câmpul «HP»"),
      /type: @DR_TYP_PJ\) \{\n {8}📌\(set: "HP", value: 0\)/,
    );
    void root;
  });
});

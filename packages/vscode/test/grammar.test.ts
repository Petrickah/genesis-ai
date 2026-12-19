import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import oniguruma from "vscode-oniguruma";
import textmate from "vscode-textmate";

const require = createRequire(import.meta.url);
const wasm = readFileSync(
  require.resolve("vscode-oniguruma/release/onig.wasm"),
);
const grammarFile = new URL("../syntaxes/kn.tmLanguage.json", import.meta.url);

async function tokenizer() {
  await oniguruma.loadWASM(
    wasm.buffer.slice(
      wasm.byteOffset,
      wasm.byteOffset + wasm.byteLength,
    ) as ArrayBuffer,
  );
  const registry = new textmate.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (patterns: string[]) =>
        new oniguruma.OnigScanner(patterns),
      createOnigString: (s: string) => new oniguruma.OnigString(s),
    }),
    loadGrammar: async () =>
      textmate.parseRawGrammar(
        readFileSync(grammarFile, "utf8"),
        grammarFile.pathname,
      ),
  });
  const grammar = (await registry.loadGrammar("source.kn"))!;
  /** Tokenul și scopul lui cel mai specific, pentru fiecare bucată a rândului. */
  return (line: string): [string, string][] =>
    grammar
      .tokenizeLine(line, textmate.INITIAL)
      .tokens.map(
        (t) =>
          [line.slice(t.startIndex, t.endIndex), t.scopes.at(-1)!] as [
            string,
            string,
          ],
      )
      .filter(([text]) => text.trim());
}

describe("gramatica TextMate (culorile)", () => {
  it("emoji, chei cu diacritice, referințe, regex, operatori, comentarii", async () => {
    const tokens = await tokenizer();
    const line = tokens(
      '    ➡️ ⚓️(condiție: @INPUT ~ "porț(i|ile)" and @KRK::@STATUS ≈ "o decizie") # ramura',
    );
    const scope = (text: string) => line.find(([t]) => t === text)?.[1];
    assert.equal(scope("➡️"), "keyword.control.step.kn");
    assert.equal(scope("⚓️"), "keyword.control.command.kn");
    assert.equal(scope("condiție"), "variable.parameter.attribute.kn");
    assert.equal(scope("INPUT"), "variable.language.kn");
    assert.equal(scope("~"), "keyword.operator.match.kn");
    assert.equal(scope("porț(i|ile)"), "string.regexp.kn");
    assert.equal(scope("and"), "keyword.operator.word.kn");
    assert.equal(scope("KRK"), "entity.name.type.ref.kn");
    assert.equal(scope("::"), "punctuation.separator.member.kn");
    assert.equal(scope("≈"), "keyword.operator.comparison.kn");
    assert.equal(scope("# ramura"), "comment.line.number-sign.kn");
  });

  it("funcțiile și aritmetica", async () => {
    const tokens = await tokenizer();
    const line = tokens(
      '    📌(set: "ATAC", value: verificare("atac") + @SELF::@BONUS * 2)',
    );
    const scope = (text: string) => line.find(([t]) => t === text)?.[1];
    assert.equal(scope("verificare"), "entity.name.function.kn");
    assert.equal(scope("+"), "keyword.operator.arithmetic.kn");
    assert.equal(scope("*"), "keyword.operator.arithmetic.kn");
    assert.equal(scope("atac"), "string.quoted.double.kn");
  });

  it("în: și structurile (🧱 🗂️ 🔹), fațetele și constantele", async () => {
    const tokens = await tokenizer();
    const write = tokens('🧬(op: "WRITE", în: @HABITAT, direct: true)');
    assert.deepEqual(
      write
        .filter(([, s]) => s === "variable.parameter.attribute.kn")
        .map(([t]) => t),
      ["op", "în", "direct"],
    );
    assert.ok(
      write.some(
        ([t, s]) => t === "true" && s === "constant.language.boolean.kn",
      ),
    );
    const struct = tokens('🧱(struct: "Poartă", id: @KRK_TYP_POARTA)');
    assert.equal(struct[0]![1], "storage.type.structure.kn");
    const table = tokens('🗂️(table: "Ture") { 🔹(key: @X, pas: 3) }');
    assert.equal(table[0]![1], "storage.type.structure.kn");
    assert.ok(table.some(([t, s]) => t === "3" && s === "constant.numeric.kn"));
    const facet = tokens('🩺(type: "Utility", status: "READY") [ "text" ]');
    assert.equal(facet[0]![1], "entity.name.tag.facet.kn");
  });
});

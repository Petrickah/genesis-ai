import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  attrsFor,
  canonicalKey,
  EMOJIS,
  emojiSpec,
  KEYS,
  keysTable,
  OPS,
  opSpec,
  SNIPPETS,
} from "../src/index.ts";

describe("registrul limbajului", () => {
  it("fiecare alias duce la cheia lui; aliasurile nu se repetă", () => {
    const seen = new Map<string, string>();
    for (const [name, key] of Object.entries(KEYS)) {
      assert.equal(canonicalKey(name), name, `${name} e chiar numele canonic`);
      for (const alias of key.aliases) {
        assert.equal(canonicalKey(alias), name, `${alias} → ${name}`);
        assert.ok(!seen.has(alias), `${alias} apare și la ${seen.get(alias)}`);
        seen.set(alias, name);
      }
    }
    // cu diacritice și majuscule, tot alias
    assert.equal(canonicalKey("Condiție"), "condition");
    assert.equal(canonicalKey("grup"), "group");
    assert.equal(canonicalKey("în"), "in");
  });

  it("atributele comenzilor și ale operațiilor folosesc nume canonice", () => {
    for (const spec of [...EMOJIS, ...OPS])
      for (const attr of spec.attrs)
        assert.equal(canonicalKey(attr.name), attr.name, `${attr.name}`);
  });

  it("emoji-ul se găsește și cu variation selector; 🧬 primește atributele operației", () => {
    assert.equal(emojiSpec("⚓️")?.name, "anchor");
    assert.equal(opSpec("write")?.name, "WRITE");
    const names = attrsFor("🧬", "WRITE").map((a) => a.name);
    assert.ok(
      names.includes("op") && names.includes("in") && names.includes("id"),
    );
  });

  it("fiecare șablon de completare are cuvinte și corp", () => {
    for (const s of SNIPPETS) {
      assert.ok(s.words.length && s.body, s.label);
      for (const w of s.words) assert.match(w, /^[a-z_]+$/, `${s.label}: ${w}`);
    }
  });

  it("tabelul din docs/kn-dsl.md e la zi (node scripts/keys-table.ts)", () => {
    const doc = readFileSync(
      new URL("../../../docs/kn-dsl.md", import.meta.url),
      "utf8",
    );
    const table = /<!-- keys:start[^>]*-->\n([\s\S]*?)\n<!-- keys:end -->/.exec(
      doc,
    )?.[1];
    assert.equal(table, keysTable());
  });
});

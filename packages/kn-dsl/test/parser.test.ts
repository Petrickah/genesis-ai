import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  getAttributeStrings,
  KnSyntaxError,
  parse,
  printProgram,
  tokenize,
} from "../src/index.ts";

const example = (path: string) =>
  readFileSync(
    new URL(`../../../examples/krakoa/${path}`, import.meta.url),
    "utf8",
  );

describe("lexer", () => {
  it("recunoaște emoji, referințe, atribute și text", () => {
    const tokens = tokenize(
      '🧬 agent X { @uses 💡krakoa ➡️ """\n  a\n  b\n""" }',
    );
    assert.deepEqual(
      tokens.map((t) => t.kind),
      [
        "emoji",
        "ident",
        "ident",
        "lbrace",
        "attr",
        "ref",
        "emoji",
        "text",
        "rbrace",
        "eof",
      ],
    );
    assert.equal(tokens[5]!.value, "krakoa");
    assert.equal(tokens[6]!.value, "➡"); // variation selector eliminat
    assert.equal(tokens[7]!.value, "a\nb"); // text dedentat
  });

  it("raportează linia și coloana", () => {
    const tokens = tokenize("# comentariu\n  💡 concept");
    assert.deepEqual(tokens[0]!.span, { line: 2, col: 3 });
    assert.deepEqual(tokens[1]!.span, { line: 2, col: 5 });
  });
});

describe("parser", () => {
  it("parsează agentul exemplu ca behavior tree", () => {
    const program = parse(example("agents/cypher.kn"), "cypher.kn");
    const [agent] = program.declarations;
    assert.equal(agent?.kind, "agent");
    if (agent?.kind !== "agent") return;

    assert.equal(agent.name, "Cypher");
    assert.deepEqual(getAttributeStrings(agent, "model"), [
      "openai/gpt-4o-mini",
    ]);
    assert.match(agent.persona, /^Ești Cypher/);

    const root = agent.behavior;
    assert.equal(root?.kind, "select");
    if (root?.kind !== "select") return;
    assert.equal(root.children.length, 3);
    assert.deepEqual(
      root.children.map((c) => c.kind),
      ["sequence", "sequence", "action"],
    );
  });

  it("parsează concepte și papers", () => {
    const concepts = parse(
      example("habitats/mutants/concepts.kn"),
    ).declarations;
    assert.deepEqual(
      concepts.map((d) => d.name),
      ["krakoa", "portal", "protocoale"],
    );
    assert.deepEqual(getAttributeStrings(concepts[0]!, "aliases"), [
      "insula vie",
      "insula krakoa",
    ]);

    const [paper] = parse(example("habitats/mutants/papers.kn")).declarations;
    assert.equal(paper?.kind, "paper");
    assert.deepEqual(getAttributeStrings(paper!, "concepts"), [
      "krakoa",
      "portal",
      "protocoale",
    ]);
  });

  it("acceptă cuvinte cheie fără emoji și emoji fără cuvânt cheie", () => {
    const a = parse('agent A { select { when input ~ "x" do say "da" } }');
    const b = parse('🧬 A { 🔀 { ❓ input ~ "x" ⚡ say "da" } }');
    const strip = (v: unknown) =>
      JSON.stringify(v, (k, val) => (k === "span" ? undefined : val));
    assert.equal(strip(a), strip(b));
  });

  it("mai multe noduri la nivel de agent devin un sequence implicit", () => {
    const [agent] = parse('🧬 agent A { ⚡ say "a" ⚡ say "b" }').declarations;
    assert.equal(agent?.kind === "agent" && agent.behavior?.kind, "sequence");
  });

  it("aruncă KnSyntaxError cu poziție", () => {
    const source = '🧬 agent A {\n  🔀 select {\n    ❓ input ? "x"\n  }\n}';
    assert.throws(
      () => parse(source, "bad.kn"),
      (err: unknown) => {
        assert.ok(err instanceof KnSyntaxError);
        assert.deepEqual(err.span, { line: 3, col: 13 });
        assert.match(err.format(), /^bad\.kn:3:13: Caracter neașteptat/);
        return true;
      },
    );
  });

  it("printProgram afișează arborele", () => {
    const out = printProgram(parse(example("agents/cypher.kn")));
    assert.match(out, /🧬 agent Cypher/);
    assert.match(out, /❓ input has 💡krakoa/);
  });
});

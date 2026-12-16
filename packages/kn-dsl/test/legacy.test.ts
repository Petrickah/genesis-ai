// Testele pentru KN-DSL v0.1 (legacy). Se șterg odată cu src/legacy/.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  getAttributeStrings,
  KnSyntaxError,
  parse,
  printProgram,
} from "../src/legacy/index.ts";

const example = (path: string) =>
  readFileSync(
    new URL(`../../../examples/krakoa/${path}`, import.meta.url),
    "utf8",
  );

describe("sintaxă de bază", () => {
  it("recunoaște emoji (cu/fără variation selector), referințe și text", () => {
    const [agent] = parse(
      '🧬 agent X {\n  @uses 💡krakoa, 📄era-krakoa\n  ➡️ { ⚡ say """\n    a\n    b\n  """ }\n}',
    ).declarations;
    assert.equal(agent?.kind, "agent");
    if (agent?.kind !== "agent") return;
    assert.deepEqual(
      agent.attributes[0]!.values.map(
        (v) => v.kind === "ref" && `${v.refKind}:${v.id}`,
      ),
      ["concept:krakoa", "paper:era-krakoa"],
    );
    const seq = agent.behavior;
    assert.equal(seq?.kind, "sequence");
    const say = seq?.kind === "sequence" ? seq.children[0] : undefined;
    assert.equal(
      say?.kind === "action" &&
        say.args[0]?.kind === "string" &&
        say.args[0].value,
      "a\nb",
    ); // text dedentat
  });

  it("calculează linia și coloana în code point-uri", () => {
    const [concept] = parse(
      "# comentariu\n  💡 concept k { @x 1 }",
    ).declarations;
    assert.deepEqual(concept!.span, { line: 2, col: 3 });
    assert.deepEqual(concept!.attributes[0]!.span, { line: 2, col: 17 });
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
        assert.match(
          err.format(),
          /^bad\.kn:3:13: Așteptam operator \(~, = sau has\), dar am găsit «\?»/,
        );
        return true;
      },
    );
  });

  it("raportează declarații neînchise și blocuri goale", () => {
    assert.throws(
      () => parse('💡 concept k {\n  @tags "a"'),
      /Așteptam .*«}».*, dar am găsit sfârșitul fișierului/,
    );
    assert.throws(
      () => parse("🧬 agent A { 🔀 { } }"),
      /Un bloc de comportament nu poate fi gol/,
    );
  });

  it("printProgram afișează arborele", () => {
    const out = printProgram(parse(example("agents/cypher.kn")));
    assert.match(out, /🧬 agent Cypher/);
    assert.match(out, /❓ input has 💡krakoa/);
  });
});

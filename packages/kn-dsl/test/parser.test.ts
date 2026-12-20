import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  canonicalKey,
  getAttr,
  getId,
  KnSyntaxError,
  outline,
  parse,
  print,
  printNode,
  stripSpans,
  type Command,
  type Node,
} from "../src/index.ts";

const EXAMPLES = fileURLToPath(
  new URL("../../../docs/examples", import.meta.url),
);

function knFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return knFiles(path);
    return name.endsWith(".kn") ? [path] : [];
  });
}

const first = (source: string) => parse(source).body[0] as Command;

/** parse → print → parse dă același AST, iar print e stabil. */
function assertRoundTrip(source: string): string {
  const program = parse(source);
  const printed = print(program);
  assert.deepEqual(stripSpans(parse(printed)), stripSpans(program));
  assert.equal(print(parse(printed)), printed);
  return printed;
}

describe("exemplele din docs/examples", () => {
  const files = knFiles(EXAMPLES);

  it("există exemple", () => assert.ok(files.length >= 5));

  for (const file of files) {
    const name = file.slice(EXAMPLES.length + 1);
    it(`${name}: se parsează și e deja în forma canonică`, () => {
      const source = readFileSync(file, "utf8");
      assert.equal(assertRoundTrip(source), source);
    });
  }
});

describe("forma unei comenzi", () => {
  it("emoji, pas, atribute, date și corp", () => {
    const cmd = first(
      '➡️ 👤(Agent: "Magneto", ID: @KRK_AGT_MAGN) [ "a", 1, true, @X::@Y ] { 🔑[ @K ] }',
    );
    assert.equal(cmd.kind, "command");
    assert.equal(cmd.step, true);
    assert.equal(cmd.emoji, "👤");
    assert.deepEqual(
      cmd.attrs?.map((a) => a.key),
      ["agent", "id"],
    ); // chei normalizate
    assert.equal(getId(cmd), "KRK_AGT_MAGN");
    assert.deepEqual(cmd.data, ["a", 1, true, { ref: ["X", "Y"] }]);
    assert.equal((cmd.body?.[0] as Command).emoji, "🔑");
  });

  it("variation selector-ul nu contează: ⚓️ și ⚓ sunt aceeași comandă", () => {
    assert.equal(first("⚓️").emoji, first("⚓").emoji);
    assert.equal(print(parse("⚓")), "⚓️\n"); // la afișare îl primește
  });

  it("părțile lipsă rămân lipsă, cele goale rămân goale", () => {
    const bare = first("🧩");
    assert.equal(bare.attrs, undefined);
    assert.equal(bare.data, undefined);
    assert.equal(bare.body, undefined);
    assert.equal(
      print(parse("🧩() [] {}")),
      "🧩()[] {}\n".replace("()[]", "() []"),
    );
  });

  it("➡️ @ID e un apel de fragment", () => {
    const [call] = parse("➡️ @NEX_FRG_GRILL").body as Node[];
    assert.deepEqual(stripSpans(call), {
      kind: "call",
      step: true,
      target: { ref: ["NEX_FRG_GRILL"] },
    });
  });

  it("un apel are argumente; fără ➡️, e un șablon desfăcut pe loc", () => {
    const [step, include] = parse(
      '➡️ @F(unghi: "rece", n: 2)\n@F(fiecare: @TAB)',
    ).body as Node[];
    assert.deepEqual(stripSpans(step), {
      kind: "call",
      step: true,
      target: { ref: ["F"] },
      args: [
        { key: "unghi", value: "rece" },
        { key: "n", value: 2 },
      ],
    });
    assert.deepEqual(stripSpans(include), {
      kind: "call",
      step: false,
      target: { ref: ["F"] },
      args: [{ key: "fiecare", value: { ref: ["TAB"] } }],
    });
    assertRoundTrip('➡️ @F(unghi: "rece", n: 2)\n@F(fiecare: @TAB)\n@G()');
    // o referință goală, fără ➡️ și fără ( ), nu e o comandă
    assert.throws(() => parse("@F"), KnSyntaxError);
  });

  it("cheile se citesc în oricare limbă, cu sau fără diacritice", () => {
    const cmd = first('⚓️(eveniment: "X", condiție: @A == 1)');
    assert.equal(getAttr(cmd, "event"), "X");
    assert.deepEqual(getAttr(cmd, "condition"), {
      op: "==",
      left: { ref: ["A"] },
      right: 1,
    });
    assert.equal(canonicalKey("Conditie"), "condition");
    assert.equal(canonicalKey("de-la"), "from");
    assert.equal(canonicalKey("prag"), "prag");
    // în fișier rămâne cum a fost scris
    assertRoundTrip('⚓️(eveniment: "X", condiție: @A == 1)');
  });

  it('textul """...""" e dedentat și se scrie înapoi la fel', () => {
    const cmd = first(
      '📝 [\n    """\n    rândul 1\n\n      rândul 2\n    """\n]',
    );
    assert.deepEqual(cmd.data, ["rândul 1\n\n  rândul 2"]);
    assertRoundTrip(
      '📝 [\n    """\n    rândul 1\n\n      rândul 2\n    """\n]',
    );
  });

  it("liniile %% sunt ignorate", () => {
    assert.equal(parse("%%\n🧩\n%%").body.length, 1);
  });
});

describe("expresii", () => {
  const condition = (src: string) =>
    getAttr(first(`⚓️(condition: ${src})`), "condition");

  it("precedență: not > comparații > and > or", () => {
    assert.deepEqual(condition('@A > 90 or @B and not @C == "x"'), {
      op: "or",
      args: [
        { op: ">", left: { ref: ["A"] }, right: 90 },
        {
          op: "and",
          args: [
            { ref: ["B"] },
            {
              op: "not",
              arg: { op: "==", left: { ref: ["C"] }, right: "x" },
            },
          ],
        },
      ],
    });
  });

  it("~ și has", () => {
    assert.deepEqual(condition('@INPUT ~ "^tradu"'), {
      op: "~",
      left: { ref: ["INPUT"] },
      right: "^tradu",
    });
    assert.equal((condition("@INPUT has @KRK") as { op: string }).op, "has");
  });

  it("parantezele: unde schimbă sensul, plus un `and` într-un `or` (se citește mai ușor)", () => {
    const src = "⚓️(condition: (@A or @B) and not (@C or @D))\n";
    assert.equal(assertRoundTrip(src), src);
    assert.equal(
      print(parse("⚓️(condition: (@A and @B) or (@C))")),
      "⚓️(condition: (@A and @B) or @C)\n",
    );
    assert.equal(
      print(parse("⚓️(condition: @A == 1 and @B or @C)")),
      "⚓️(condition: (@A == 1 and @B) or @C)\n",
    );
  });
});

describe("comentarii", () => {
  const source = `# Antetul fișierului
#
# al doilea paragraf

# despre agent
➡️ 👤(agent: "A") {  # pe același rând
    🧩(stance: "Calm")

    # pasul 1
    ➡️ 💬(to: @USER)  # salut
    # la final, în corp
}

# după ultima comandă
`;

  it("se atașează de noduri", () => {
    const program = parse(source);
    assert.deepEqual(program.header, [
      "Antetul fișierului",
      "",
      "al doilea paragraf",
    ]);
    assert.deepEqual(program.footer, ["după ultima comandă"]);
    const agent = program.body[0] as Command;
    assert.deepEqual(agent.comments?.before, ["despre agent"]);
    assert.deepEqual(agent.comments?.end, ["la final, în corp"]);
    const step = agent.body?.[1] as Command;
    assert.deepEqual(step.comments, { before: ["pasul 1"], after: "salut" });
    assert.equal(step.blankBefore, true);
  });

  it("fișierul se rescrie identic", () => {
    // singura excepție: comentariul de după `{` trece pe rândul următor
    const expected = source.replace(
      '➡️ 👤(agent: "A") {  # pe același rând\n',
      '➡️ 👤(agent: "A") {\n    # pe același rând\n',
    );
    assert.equal(print(parse(source)), expected);
    assert.equal(print(parse(expected)), expected);
  });
});

describe("printer pentru noduri construite din cod", () => {
  it("o intrare de index (ca dintr-un frontmatter) devine KN valid", () => {
    const entry: Command = {
      kind: "command",
      step: false,
      emoji: "🧠",
      attrs: [
        { key: "concept", value: "Porțile Krakoei" },
        { key: "id", value: { ref: ["KRK_CON_PORTAL"] } },
        { key: "file", value: "notes/portile-krakoei.md" },
      ],
      body: [
        {
          kind: "command",
          step: false,
          emoji: "🔑",
          data: [{ ref: ["Portal"] }, { ref: ["Teleportare"] }],
        },
        {
          kind: "command",
          step: false,
          emoji: "📝",
          data: ['Rețeaua de porți "krakoane".'],
        },
      ],
    };
    const kn = printNode(entry, "    ");
    assert.equal(
      kn,
      [
        '    🧠(concept: "Porțile Krakoei", id: @KRK_CON_PORTAL, file: "notes/portile-krakoei.md") {',
        "        🔑[ @Portal, @Teleportare ]",
        '        📝[ "Rețeaua de porți \\"krakoane\\"." ]',
        "    }",
      ].join("\n"),
    );
    assert.deepEqual(stripSpans(parse(kn).body[0]), entry);
  });
});

describe("erori", () => {
  const error = (src: string) => {
    try {
      parse(src, "x.kn");
    } catch (err) {
      assert.ok(err instanceof KnSyntaxError);
      return err;
    }
    assert.fail("trebuia să arunce KnSyntaxError");
  };

  it("operator lipsă, cu poziția exactă", () => {
    const err = error('👤 {\n    ⚓️(condition: @A ?? "x")\n}');
    assert.deepEqual([err.span.line, err.span.col], [2, 22]); // ⚓️ = 2 code point-uri
    assert.match(err.message, /Așteptam .*operator/);
  });

  it("șir neînchis", () => {
    assert.match(error('📝[ "abc ]').message, /Șir neînchis/);
  });

  it("atribut repetat", () => {
    assert.match(
      error("👤(id: @A, ID: @B)").message,
      /Atributul «id» apare de două ori/,
    );
  });

  it("corp neînchis", () => {
    assert.match(error("👤 {\n    🧩").message, /sfârșitul fișierului/);
  });
});

describe("outline", () => {
  it("un rând pe nod, cu atributele pe scurt", () => {
    const text = outline(
      parse('➡️ 📄(paper: "P", id: @P) {\n    ⚓️(event: "E") { ➡️ @F }\n}'),
    );
    assert.equal(
      text,
      [
        '└─ ➡️ 📄 paper: "P" id: @P',
        '   └─ ⚓️ event: "E"',
        "      └─ ➡️ @F",
      ].join("\n"),
    );
  });
});

describe("pașii impliciți în ancore", () => {
  it("în corpul unei ⚓️, 💬 🧬 📌 📡 🔀 sunt pași și fără ➡️; printer-ul îi scrie scurt", () => {
    const long = `⚓️(condition: @INPUT ~ "x") {
    ➡️ 🧬(op: "RECALL", target: @JOURNAL)
    ➡️ 💬 {
        📝[ "Răspunde." ]
    }
    🔀(on: "REPLY") {}
    ➡️ @F
}
`;
    const anchor = parse(long).body[0] as Command;
    const [recall, reply, rule, call] = anchor.body!;
    assert.equal(recall!.step, true);
    assert.equal(reply!.step, true);
    // 🔀(on: ...) rămâne regulă; un apel își păstrează ➡️
    assert.equal(rule!.step, false);
    assert.equal(call!.step, true);
    const short = print(parse(long));
    assert.equal(
      short,
      `⚓️(condition: @INPUT ~ "x") {
    🧬(op: "RECALL", target: @JOURNAL)
    💬 {
        📝[ "Răspunde." ]
    }
    🔀(on: "REPLY") {}
    ➡️ @F
}
`,
    );
    assert.deepEqual(stripSpans(parse(short)), stripSpans(parse(long)));
    // 📝 dintr-un 💬 rămâne declarație: doar copiii direcți ai ancorei
    const note = (reply as Command).body![0] as Command;
    assert.equal(note.step, false);
  });
});

import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { parse, print, type Command } from "@genesis/kn-dsl";
import {
  buildPrompt,
  frontmatterToEntry,
  indexNote,
  loadWorkspace,
  MockProvider,
  parseFrontmatter,
  Runtime,
  withIdOnly,
} from "../src/index.ts";

// Workspace-ul de exemple din specificație
const EXAMPLES = fileURLToPath(
  new URL("../../../docs/examples", import.meta.url),
);

const runtime = async (root = EXAMPLES) => {
  const ws = await loadWorkspace(root);
  return {
    ws,
    rt: new Runtime(ws, { llm: new MockProvider(), defaultModel: "test" }),
  };
};

/** O copie a exemplelor, pentru testele care scriu fișiere. */
const copyExamples = () => {
  const dir = mkdtempSync(join(tmpdir(), "genesis-"));
  cpSync(EXAMPLES, dir, { recursive: true });
  return dir;
};

describe("workspace", () => {
  it("se încarcă din index.kn, urmând legăturile file:", async () => {
    const { ws } = await runtime();
    assert.deepEqual(ws.problems, []);
    assert.deepEqual(
      [...ws.agents.values()].map((a) => a.name),
      [
        "Cypher",
        "Professor X",
        "Stepford Cuckoos",
        "Magneto",
        "Ambassador",
        "Wade Wilson",
        "Wuyang",
      ],
    );
    assert.deepEqual([...ws.habitats.keys()], ["HAB_MUTANTS"]);
    // fișierele .md legate sunt conținutul intrărilor
    const krakoa = ws.entities.get("KRK_CON_KRAKOA");
    assert.match(krakoa?.content ?? "", /^# Krakoa/);
    assert.doesNotMatch(krakoa?.content ?? "", /^---/);
  });

  it("habitatul își are intrările și glosarul din 🔑", async () => {
    const { ws } = await runtime();
    const mutants = ws.findHabitat("mutants")!;
    assert.deepEqual(
      mutants.entries.map((e) => e.id),
      ["KRK_CON_KRAKOA", "KRK_FRG_HOX01"],
    );
    assert.deepEqual(mutants.glossary.match("Ce e insula vie?"), [
      "KRK_CON_KRAKOA",
    ]);
    assert.deepEqual(mutants.glossary.match("conspect din House of X"), [
      "KRK_FRG_HOX01",
    ]);
  });

  it("raportează legăturile stricate fără să se oprească", async () => {
    const dir = copyExamples();
    writeFileSync(
      join(dir, "index.kn"),
      `📄(paper: "W") {\n    📄(file: "lipsa.kn")\n    📄(file: "cypher_console.kn")\n}\n`,
    );
    const { ws } = await loadWorkspace(dir).then((ws) => ({ ws }));
    assert.equal(ws.problems.length, 1);
    assert.match(ws.problems[0]!, /lipsa\.kn" nu există/);
    assert.ok(ws.findAgent("cypher"));
  });

  it("găsește fișierele nelegate", async () => {
    const dir = copyExamples();
    writeFileSync(join(dir, "habitat-mutants/notes/portal.md"), "# Porți\n");
    mkdirSync(join(dir, "archive"));
    writeFileSync(join(dir, "archive/vechi.md"), "# Doar referință\n");
    const { ws } = await runtime(dir);
    assert.deepEqual(
      (await ws.unlinkedFiles()).map((f) => ws.rel(f)),
      ["habitat-mutants/notes/portal.md"],
    );
  });
});

describe("runtime: Cypher în consolă", () => {
  const ask = async (input: string) => {
    const { ws, rt } = await runtime();
    return rt.input(ws.findAgent("cypher")!, input);
  };

  it("🔀 alege ramura care recunoaște un concept din glosar", async () => {
    const r = await ask("Ce este insula vie?");
    assert.equal(r.status, "success");
    assert.match(r.trace[0]!, /ramura 2\/3 \(@INPUT has @KRK_CON_KRAKOA\)/);
    assert.match(r.messages[0]!.text, /Instrucțiune: Explică folosind/);
    assert.match(r.messages[0]!.text, /Context: 1 element/);
    assert.equal(r.messages[0]!.to, "utilizator");
  });

  it("ramura de traducere (~)", async () => {
    const r = await ask("tradu: hello");
    assert.match(r.messages[0]!.text, /Instrucțiune: Tradu în română/);
  });

  it("ancora fără condiție e „altfel”", async () => {
    const r = await ask("salut");
    assert.match(r.trace[0]!, /ramura 3\/3 \(altfel\)/);
    assert.equal(r.prompts.length, 1);
  });

  it("păstrează conversația", async () => {
    const { ws, rt } = await runtime();
    const cypher = ws.findAgent("cypher")!;
    await rt.input(cypher, "salut");
    const r = await rt.input(cypher, "și acum?");
    assert.deepEqual(
      r.prompts[0]!.messages.map((m) => m.role),
      ["system", "user", "assistant", "user"],
    );
  });

  it("un agent fără reguli INPUT răspunde direct", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.input(ws.findAgent("wuyang")!, "ce faci?");
    assert.equal(r.messages.length, 1);
    assert.equal(r.messages[0]!.generated, true);
  });
});

describe("runtime: scene", () => {
  it("Jerusalem Protocol: evenimente în lanț și o regulă cu condiție", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.run(ws.entities.get("KRK_PAP_DIPLOMACY")!);
    assert.equal(r.status, "success");
    assert.deepEqual(
      r.messages.map((m) => `${m.from} → ${m.to}`),
      [
        "Professor X → toți",
        "Stepford Cuckoos → Ambassador",
        "Magneto → Ambassador",
        "Ambassador → sine",
      ],
    );
    assert.ok(r.messages.every((m) => !m.generated)); // toate cu 📂: fără LLM
    assert.equal(r.prompts.length, 0);
    assert.equal(
      rt.stateOf("KRK_AGT_AMBS").DIPLOMATIC_RESPONSE,
      "We recognize the sovereignty of Krakoa.",
    );
    assert.equal(rt.stateOf("KRK_PAP_DIPLOMACY").STATUS, "ACTIVE");
  });

  it("regula cu condiție rulează o singură dată", async () => {
    const { ws, rt } = await runtime();
    const scene = ws.entities.get("KRK_PAP_DIPLOMACY")!;
    await rt.run(scene);
    const again = await rt.run(scene);
    assert.ok(!again.messages.some((m) => m.from === "Ambassador"));
    rt.reset();
    const fresh = await rt.run(scene);
    assert.ok(fresh.messages.some((m) => m.from === "Ambassador"));
  });

  it("Kernel Grill: fragment chemat cu ➡️ @ID, eveniment + condiție numerică", async () => {
    const { ws, rt } = await runtime();
    assert.equal(rt.stateOf("NEX_AGT_WADE").GRILL_TEMPERATURE, 60);
    const r = await rt.run(ws.entities.get("NEX_PAP_BBQ")!);
    assert.deepEqual(
      r.messages.map((m) => m.from),
      ["Wuyang", "Wade Wilson"],
    );
    assert.equal(rt.stateOf("NEX_AGT_WADE").GRILL_TEMPERATURE, 95);
    assert.ok(r.trace.some((t) => t.includes("➡️ @NEX_FRG_GRILL")));
  });

  it("fără temperatură mare, Wuyang nu reacționează", async () => {
    const dir = copyExamples();
    const file = join(dir, "kernel_grill.kn");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        '➡️ 📌(set: "GRILL_TEMPERATURE", value: 95)',
        '➡️ 📌(set: "GRILL_TEMPERATURE", value: 70)',
      ),
    );
    const { ws, rt } = await runtime(dir);
    const r = await rt.run(ws.entities.get("NEX_PAP_BBQ")!);
    assert.deepEqual(
      r.messages.map((m) => m.from),
      ["Wade Wilson"],
    );
  });

  it("o operație 🧬 din ops/<nume>.ts", async () => {
    const dir = copyExamples();
    cpSync(
      fileURLToPath(new URL("./fixtures/sign_treaty.ts", import.meta.url)),
      join(dir, "ops/sign_treaty.ts"),
    );
    const { ws, rt } = await runtime(dir);
    const r = await rt.run(ws.entities.get("KRK_PAP_DIPLOMACY")!);
    assert.equal(
      rt.stateOf("KRK_AGT_AMBS").TREATY,
      "We recognize the sovereignty of Krakoa.",
    );
    assert.ok(
      r.trace.some((t) => t.includes("Tratat semnat cu KRK_PAP_DIPLOMACY")),
    );
  });
});

describe("constructorul de prompt", () => {
  const message = (to: string): Command => ({
    kind: "command",
    step: true,
    emoji: "💬",
    attrs: [
      { key: "type", value: "Call" },
      { key: "to", value: { ref: [to] } },
    ],
    body: [
      {
        kind: "command",
        step: false,
        emoji: "🎭",
        attrs: [{ key: "intent", value: "STERN" }],
      },
      {
        kind: "command",
        step: false,
        emoji: "📝",
        data: ["Deschide negocierea."],
      },
    ],
  });

  it("identitate, mesaj, date — fără sintaxă KN", async () => {
    const { ws, rt } = await runtime();
    const magneto = ws.findAgent("magneto")!;
    const prompt = buildPrompt({
      ws,
      agent: magneto,
      message: message("KRK_AGT_AMBS"),
      to: { kind: "other", name: "Ambassador" },
      context: [ws.entities.get("KRK_FRG_DRUG")!],
      state: rt.stateOf(magneto.key),
    });
    const [identity, msg, data] = prompt.split("\n\n");
    assert.equal(
      identity,
      [
        "Ești Magneto.",
        "Domeniile tale: Magnetism, Diplomat, Intimidation.",
        "Important: Înlocuitor pentru Xavier, prezență intimidantă.",
        "Atitudine: Pragmatic — Elegant, Ferm.",
      ].join("\n"),
    );
    assert.equal(
      msg,
      [
        "Acum îi vorbești lui Ambassador.",
        "Tipul mesajului: Call.",
        "Ton: stern.",
        "Instrucțiune: Deschide negocierea.",
      ].join("\n"),
    );
    assert.match(data!, /^Date:\n\{"context":\[\{"id":"KRK_FRG_DRUG"/);
    assert.doesNotMatch(prompt, /[➡📌🔀⚓]|@KRK|#/u);
  });

  it("moștenirea 🔗 aduce identitatea template-ului", async () => {
    const { ws } = await runtime();
    const prompt = buildPrompt({
      ws,
      agent: ws.findAgent("wade")!,
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "user" },
      context: [],
      state: {},
    });
    assert.match(prompt, /Domeniile tale: Merc With A Mouth, Healing Factor\./);
    assert.match(prompt, /Atitudine: Maximum Effort — Sarcastic/);
    assert.doesNotMatch(prompt, /Operation BBQ/); // fragment doar cu pași
  });

  it("o fațetă fără șablon primește forma generică", async () => {
    const { ws } = await runtime();
    const prompt = buildPrompt({
      ws,
      agent: ws.findAgent("professor")!,
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "global" },
      context: [],
      state: {},
    });
    assert.match(
      prompt,
      /Știi despre „The Cradle”: Spațiu de gestație și replicare\./,
    );
    assert.match(prompt, /Acum te adresezi tuturor\./);
  });
});

describe("hook-ul de frontmatter", () => {
  const NOTE = `---
concept: Porțile Krakoei
id: KRK_CON_PORTAL
keys: [Portal, Teleportare, porți krakoane]
summary: Rețeaua de porți care leagă Krakoa de habitate.
---
# Porțile Krakoei

Text.
`;

  it("frontmatter → intrare KN", () => {
    const entry = frontmatterToEntry(
      parseFrontmatter(NOTE).data,
      "notes/portal.md",
    );
    assert.equal(
      print({ file: "x", body: [entry] }),
      [
        '🧠(concept: "Porțile Krakoei", id: @KRK_CON_PORTAL, file: "notes/portal.md") {',
        "    🔑[ @Portal, @Teleportare, @PorțiKrakoane ]",
        '    📝[ "Rețeaua de porți care leagă Krakoa de habitate." ]',
        "}",
        "",
      ].join("\n"),
    );
  });

  it("refuză un frontmatter fără tip sau fără id", () => {
    assert.throws(() => frontmatterToEntry({ id: "X" }), /ce e intrarea/);
    assert.throws(() => frontmatterToEntry({ concept: "X" }), /id valid/);
  });

  it("indexNote: adaugă intrarea în index, păstrează comentariile, lasă doar id: în .md", async () => {
    const dir = copyExamples();
    const index = join(dir, "habitat-mutants/index.kn");
    const note = join(dir, "habitat-mutants/notes/portal.md");
    writeFileSync(note, NOTE);
    const before = readFileSync(index, "utf8");

    await indexNote(index, "HAB_MUTANTS", note);

    const after = readFileSync(index, "utf8");
    assert.ok(after.startsWith(before.slice(0, before.indexOf("📄"))));
    assert.match(
      after,
      /🧠\(concept: "Porțile Krakoei", id: @KRK_CON_PORTAL, file: "notes\/portal\.md"\)/,
    );
    assert.equal(print(parse(after)), after);
    assert.equal(
      readFileSync(note, "utf8"),
      withIdOnly(NOTE, "KRK_CON_PORTAL"),
    );
    assert.match(
      readFileSync(note, "utf8"),
      /^---\nid: KRK_CON_PORTAL\n---\n\n# Porțile/,
    );

    const { ws } = await runtime(dir);
    assert.deepEqual(ws.problems, []);
    assert.deepEqual(
      ws.findHabitat("mutants")!.glossary.match("Ce știi despre teleportare?"),
      ["KRK_CON_PORTAL"],
    );
  });

  it("indexNote nu scrie nimic dacă id-ul există deja", async () => {
    const dir = copyExamples();
    const index = join(dir, "habitat-mutants/index.kn");
    const note = join(dir, "habitat-mutants/notes/dublura.md");
    writeFileSync(note, NOTE.replace("KRK_CON_PORTAL", "KRK_CON_KRAKOA"));
    const before = readFileSync(index, "utf8");
    await assert.rejects(
      indexNote(index, "HAB_MUTANTS", note),
      /deja în index/,
    );
    assert.equal(readFileSync(index, "utf8"), before);
  });
});

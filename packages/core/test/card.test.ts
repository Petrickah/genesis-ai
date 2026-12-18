import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parse, print } from "@genesis/kn-dsl";
import {
  cardLines,
  cardProgram,
  draftCard,
  gatherSubjects,
  isEmptySpec,
  loadWorkspace,
  markdownFiles,
  mergeDraft,
  nameKey,
  newOnly,
  MockProvider,
  parseCardSpec,
  parseTriage,
  triage,
  workspaceResolver,
  writeCard,
} from "../src/index.ts";

const EXAMPLES = fileURLToPath(
  new URL("../../../docs/examples", import.meta.url),
);

const CARD = `---
id: GEN-SUBJ-0008
type: intelligence
---
### 🏛️ **RAPORT DE INTEGRARE FORMALĂ: ANRAN**
- **Nume Civil**: Anran Ye
- **Origine**: Fire College Elite Squad, China
#### 📜 **ARHIVĂ NARRATIVĂ**
Sora mai mare a lui Wuyang. Folosește focul marțial pentru a forja victoria.
#### ⚙️ **EXECUTION CONSTRAINTS**
- **Trigger Threshold**: Procrastinare detectată.
---
**STATUS: INTEGRAT.**
`;

describe("/card: fișa în proză → ciornă de agent", () => {
  it("rândurile fișei, numerotate; titlurile sunt doar context", () => {
    const { lines, text } = cardLines(CARD);
    assert.deepEqual(lines, [
      "Nume Civil: Anran Ye",
      "Origine: Fire College Elite Squad, China",
      "Sora mai mare a lui Wuyang. Folosește focul marțial pentru a forja victoria.",
      "Trigger Threshold: Procrastinare detectată.",
      "STATUS: INTEGRAT.",
    ]);
    assert.match(text, /^### 🏛️ RAPORT DE INTEGRARE FORMALĂ: ANRAN$/m);
    assert.match(text, /^\[2\] Origine: Fire College/m);
    assert.doesNotMatch(text, /id: GEN-SUBJ/); // frontmatter-ul nu ajunge la LLM
  });

  const json = JSON.stringify({
    name: "Anran",
    aliases: [
      { value: "Anran Ye", from: [1] },
      { value: "anran", from: [1] },
    ],
    stance: { value: "Directă", traits: ["Competitivă"], from: [3] },
    keys: [{ value: "fast execution", from: [3] }],
    facts: [{ text: "Sora mai mare a lui Wuyang.", from: [3] }],
    state: [{ key: "subject number", value: "08", from: [99] }],
    links: [
      { type: "Sibling", to: "Wuyang", from: [3] },
      { type: "Mentor", to: "Nimeni Cunoscut", from: [3] },
    ],
    rules: [
      { when: ["Amân", "mâine"], do: "Împinge-l să înceapă acum.", from: [4] },
    ],
    guidance: [{ text: "Fii directă.", from: [3] }],
    dropped: [{ why: "status de sistem", from: [5] }],
  });

  it("numerele rândurilor devin textul exact; valorile se curăță", () => {
    const spec = parseCardSpec(
      "```json\n" + json + "\n```",
      cardLines(CARD).lines,
    );
    assert.equal(spec.name, "Anran");
    // numele însuși nu e și alias
    assert.deepEqual(spec.aliases, [
      { value: "Anran Ye", source: "Nume Civil: Anran Ye" },
    ]);
    // „08” e un număr; un rând care nu există nu e o sursă
    assert.deepEqual(spec.state, [
      { key: "SUBJECT_NUMBER", value: 8, source: "" },
    ]);
    assert.deepEqual(spec.rules[0]!.when, ["amân", "mâine"]);
    assert.throws(() => parseCardSpec("nu e JSON", []), /n-a răspuns cu JSON/);
    assert.throws(() => parseCardSpec("{}", []), /n-are un nume/);
  });

  it("ciorna: KN canonic, cu sursa deasupra fiecărui rând, încărcabilă ca agent", async () => {
    const ws = await loadWorkspace(EXAMPLES);
    const spec = parseCardSpec(json, cardLines(CARD).lines);
    const text = print(cardProgram(ws, spec, "Anran.md", "GEN_AGT_ANRAN_TEST"));
    assert.equal(print(parse(text, "x.kn")), text);
    assert.match(
      text,
      /➡️ 👤\(agent: "Anran", id: @GEN_AGT_ANRAN_TEST\) \[ "Anran Ye" \]/,
    );
    assert.match(text, /# „Sora mai mare a lui Wuyang\. Folosește/);
    assert.match(text, /🔑\[ @FastExecution \]/);
    // Wuyang există în exemple: legătură adevărată; celălalt rămâne notă
    assert.match(text, /🔗\(type: "Sibling"\) \[ @NEX_AGT_WUYA \]/);
    assert.match(text, /Nimeni Cunoscut nu e încă agent/);
    assert.match(text, /📌\(set: "SUBJECT_NUMBER", value: 8\)/);
    assert.match(text, /# ⚠ LLM-ul n-a spus din ce rând vine/);
    // regulile: un rând în tabelul de tactici și un apel în 🔀
    assert.match(
      text,
      /🔀\(on: "INPUT"\) \{\n {8}@GEN_FRG_TACTICA\(fiecare: @GEN_TAB_ANRAN_TEST_TACTICI\)/,
    );
    assert.match(
      text,
      /🗂️\(tabel: "Tactici Anran", id: @GEN_TAB_ANRAN_TEST_TACTICI\) \{\n.*\n {4}🔹\(cheie: @\w+, semnal: "amân\|mâine", replica: /,
    );
    // exemplele n-au funcția de tactici: ciorna o aduce, cu sfatul s-o muți
    assert.match(
      text,
      /mut-o o singură dată[^]*📑\(fragment: "Tactică", id: @GEN_FRG_TACTICA\)/,
    );
    assert.match(
      text,
      /Lăsate deoparte:\n# {3}„STATUS: INTEGRAT\.” — status de sistem/,
    );
    assert.match(text, /Scrie 3–5/);
  });

  it("cu mock-ul (fără cheie): o ciornă din primele rânduri", async () => {
    const spec = await draftCard(CARD, new MockProvider(), "test");
    assert.equal(spec.name, "ANRAN");
    assert.equal(spec.facts[0]!.source, "Nume Civil: Anran Ye");
  });
});

describe("/card pe un dosar: trierea", () => {
  const LINES = [
    "Cypher traduce orice limbă.",
    "STATUS: OK.",
    "Fii serios: ton sec.",
  ];

  it("parseTriage: numere → rândurile exacte; tipuri și nume necunoscute ies", () => {
    const items = parseTriage(
      JSON.stringify({
        items: [
          { kind: "agent", name: "Cypher", from: [1, 1, 9] },
          { kind: "protocol", name: "Ton", from: [3] },
          { kind: "personaj", name: "X", from: [1] },
          { kind: "concept", name: "Gol", from: [] },
        ],
      }),
      LINES,
    );
    assert.deepEqual(items, [
      { kind: "agent", name: "Cypher", lines: [LINES[0]] },
      { kind: "protocol", name: "Ton", lines: [LINES[2]] },
    ]);
    assert.throws(() => parseTriage("nu", LINES), /JSON/);
  });

  it("gatherSubjects: același subiect din mai multe fișiere, sub numele din workspace", async () => {
    const ws = await loadWorkspace(EXAMPLES);
    const subjects = gatherSubjects(
      [
        {
          file: "a.md",
          total: 3,
          kept: 2,
          items: [
            { kind: "concept", name: "Wade Wilson", lines: ["x"] },
            { kind: "protocol", name: "Insula vie", lines: ["y"] },
          ],
        },
        {
          file: "b.md",
          total: 2,
          kept: 1,
          items: [{ kind: "concept", name: "deadpool", lines: ["z", "x"] }],
        },
      ],
      workspaceResolver(ws),
    );
    const cypher = subjects.find((s) => s.name === "Deadpool")!;
    // un agent existent rămâne agent, oricum l-ar fi numit trierea
    assert.equal(cypher.kind, "agent");
    assert.deepEqual(cypher.sources, [
      { file: "a.md", lines: ["x"] },
      { file: "b.md", lines: ["z", "x"] },
    ]);
    // „insula vie” e o cheie a conceptului Krakoa: glosarul îl găsește
    assert.equal(subjects.find((s) => s.kind === "protocol")!.name, "Krakoa");
  });

  it("triage: ciorne pe tip, raport, balastul numărat (mock)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-triage-"));
    cpSync(EXAMPLES, dir, { recursive: true });
    const notes = join(dir, "vault");
    mkdirSync(notes);
    const card = (title: string) =>
      `# ${title}\n\nPrimul rând util.\n\nAl doilea rând util.\n\nBalast pompos.\n`;
    writeFileSync(join(notes, "agent_Jean.md"), card("Jean"));
    writeFileSync(join(notes, "protocol_Ton.md"), card("Ton"));
    writeFileSync(join(notes, "balast.md"), card("Nimic"));
    const ws = await loadWorkspace(dir);
    const files = await markdownFiles(notes);
    const { drafts, mentioned, report } = await triage(
      ws,
      files,
      new MockProvider(),
      "test",
    );
    assert.deepEqual(mentioned, []);
    const byName = Object.fromEntries(
      drafts.map((d) => [d.subject.name, ws.rel(d.file!)]),
    );
    assert.deepEqual(byName, {
      Jean: "drafts/agents/jean.kn",
      Ton: "drafts/concepts/ton.kn",
    });
    const ton = readFileSync(join(dir, "drafts/concepts/ton.kn"), "utf8");
    assert.equal(print(parse(ton, "ton.kn")), ton);
    assert.match(ton, /🧠\(concept: "Ton", id: @GEN_CON_TON\)/);
    assert.doesNotMatch(ton, /👤|🧩/);
    const text = readFileSync(report, "utf8");
    assert.match(text, /3 fișiere, 9 rânduri; păstrate 4 \(44%\)/);
    assert.match(
      text,
      /\| vault\/balast\.md \| 0\/3 \(0%\) \| numai balast \|/,
    );
  });

  it("un protocol are ➡️ 🔀 cu ramura „altfel”; un concept nu rulează", async () => {
    const ws = await loadWorkspace(EXAMPLES);
    const spec = parseCardSpec(
      JSON.stringify({
        name: "Ton",
        aliases: [{ value: "variator", from: [1] }],
        keys: [{ value: "emoție", from: [1] }],
        rules: [{ when: ["fii serios"], do: "Scrie sec.", from: [3] }],
        guidance: [{ text: "Echilibrează tonul.", from: [1] }],
      }),
      LINES,
    );
    const protocol = print(
      cardProgram(ws, spec, "x.md", undefined, "protocol"),
    );
    assert.equal(print(parse(protocol, "p.kn")), protocol);
    assert.match(protocol, /🔑\[ @Emoție, "variator" \]/);
    assert.match(
      protocol,
      /➡️ 🧬\(op: "RECALL", target: @GEN_CON_TON\)\n.*\n {4}➡️ 🔀 \{/,
    );
    assert.match(protocol, /⚓️ \{\n/);
    assert.match(
      protocol,
      /⚓️\(condition: @INPUT has @GEN_CON_TON\) \{ ➡️ @GEN_CON_TON \}/,
    );
    const concept = print(cardProgram(ws, spec, "x.md", undefined, "concept"));
    assert.doesNotMatch(concept, /🔀/);
    assert.match(
      concept,
      /Instrucțiuni găsite.*\n# {3}dacă „fii serios”: Scrie sec\./,
    );
  });
});

describe("/card: completări pentru ce există deja", () => {
  const LINES = [
    "Cypher traduce orice limbă.",
    "Doug e numele lui civil.",
    "Dacă cineva cere un rezumat, scrie trei puncte.",
    "Fii concis.",
  ];
  const json = JSON.stringify({
    name: "Cypher",
    aliases: [
      { value: "Doug", from: [2] },
      { value: "Cypher", from: [1] },
    ],
    stance: { value: "Calm", traits: ["Atent"], from: [1] },
    keys: [
      { value: "Traducere", from: [1] },
      { value: "Rezumat", from: [3] },
    ],
    facts: [{ text: "Cypher înțelege orice limbă.", from: [1] }],
    rules: [
      { when: ["tradu"], do: "Tradu textul.", from: [1] },
      { when: ["rezumat"], do: "Scrie trei puncte.", from: [3] },
    ],
    guidance: [{ text: "Fii concis.", from: [4] }],
  });

  it("nameKey: forme apropiate ale aceluiași nume", () => {
    const same = (a: string, b: string) => assert.equal(nameKey(a), nameKey(b));
    same("Neurodiversitatea", "neurodiversitate");
    same("Războiul cognitiv", "război cognitiv");
    same("Protocolul Diamond-Veil", "Diamond-Veil");
    same("Protocolul Odin", "Odin Protocol");
    assert.notEqual(nameKey("Cypher"), nameKey("Cyclops"));
  });

  it("newOnly: rămâne doar ce lipsește din fișă", async () => {
    const ws = await loadWorkspace(EXAMPLES);
    const cypher = ws.findAgent("cypher")!;
    const spec = newOnly(ws, parseCardSpec(json, LINES), cypher.cmd, [
      cypher.name,
      ...cypher.aliases,
    ]);
    assert.deepEqual(
      spec.aliases.map((a) => a.value),
      ["Doug"],
    );
    assert.equal(spec.stance, undefined); // fișa are deja 🧩
    assert.deepEqual(
      spec.keys.map((k) => k.value),
      ["Rezumat"],
    );
    // „tradu” e deja declanșatorul unei reguli
    assert.deepEqual(
      spec.rules.map((r) => r.when),
      [["rezumat"]],
    );
    assert.equal(spec.facts.length, 1);
    assert.equal(isEmptySpec(spec), false);
    assert.equal(
      isEmptySpec(
        newOnly(ws, parseCardSpec('{"name": "Cypher"}', []), cypher.cmd),
      ),
      true,
    );
  });

  it("tacticile: o regulă nouă e un rând în tabelul existent, nu un apel în plus", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-tactics-"));
    cpSync(EXAMPLES, dir, { recursive: true });
    writeFileSync(
      join(dir, "scenes", "common.kn"),
      `📄(paper: "Comune", id: @GEN_PAP_COMMON) {
    📑(fragment: "Tactică", id: @GEN_FRG_TACTICA) {
        📥(parametru: "semnal")
        📥(parametru: "replica")
        ⚓️(condition: @INPUT ~ @ARGS::@SEMNAL) {
            ➡️ 💬(type: "Reply", to: @USER) {
                📝[ @ARGS::@REPLICA ]
            }
        }
    }
}
`,
    );
    writeFileSync(
      join(dir, "agents", "storm.kn"),
      `➡️ 👤(agent: "Storm", id: @GEN_AGT_STORM) {
    📝[ "Controlează vremea." ]
    🔀(on: "INPUT") {
        @GEN_FRG_TACTICA(fiecare: @GEN_TAB_STORM_TACTICI)
        ⚓️ {
            ➡️ 💬(type: "Reply", to: @USER)
        }
    }
}
🗂️(tabel: "Tactici Storm", id: @GEN_TAB_STORM_TACTICI) {
    🔹(cheie: @LINISTE, semnal: "haos", replica: "Impune liniștea.")
}
`,
    );
    const ws = await loadWorkspace(dir);
    assert.deepEqual(ws.problems, []);
    const spec = parseCardSpec(
      JSON.stringify({
        name: "Storm",
        rules: [
          { when: ["haos"], do: "Impune liniștea.", from: [1] },
          { when: ["furtun"], do: "Calmează furtuna.", from: [3] },
        ],
      }),
      LINES,
    );
    const written = await writeCard(ws, spec, "x.md");
    const draft = readFileSync(written.file!, "utf8");
    // ce e deja în tabel nu se propune din nou; funcția există, deci nu e în ciornă
    assert.doesNotMatch(draft, /semnal: "haos"/);
    assert.doesNotMatch(draft, /📑/);
    await mergeDraft(ws, written.file!);
    const text = readFileSync(join(dir, "agents", "storm.kn"), "utf8");
    assert.equal(text.match(/@GEN_FRG_TACTICA\(/g)!.length, 1);
    assert.match(
      text,
      /semnal: "haos".*\n {4}# \+ \/card\n.*\n {4}🔹\(cheie: @FURTUN, semnal: "furtun", replica: "Calmează furtuna\."\)/,
    );
    assert.deepEqual((await loadWorkspace(dir)).problems, []);
  });

  it("merge: completarea intră în fișă, marcată; ciorna se șterge", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-merge-"));
    cpSync(EXAMPLES, dir, { recursive: true });
    const ws = await loadWorkspace(dir);
    const written = await writeCard(ws, parseCardSpec(json, LINES), "x.md");
    assert.equal(written.existing, "Cypher");
    const draft = readFileSync(written.file!, "utf8");
    assert.match(
      draft,
      /^# Cypher — completare pentru @GEN_AGT_CYPHER \(agents\/cypher\.kn\)/,
    );
    assert.doesNotMatch(draft, /🧩/);

    const result = await mergeDraft(ws, written.file!);
    assert.equal(result.file, join(dir, "agents/cypher.kn"));
    assert.ok(!existsSync(written.file!));
    const text = readFileSync(result.file, "utf8");
    assert.equal(print(parse(text, "cypher.kn")), text);
    // un singur 🔑, cu cheia nouă la final
    assert.equal(text.match(/🔑\[/g)!.length, 1);
    assert.match(
      text,
      /# \+ \/card: @Rezumat\n.*\n {4}🔑\[ @Limbaj, @Traducere, @Sinteză, @Rezumat \]/,
    );
    assert.match(text, /\[ "Doug" \] \{/);
    // regula nouă vine înaintea ramurii „altfel”, instrucțiunea nouă în răspunsul ei
    // regula nouă: apelul tacticilor înaintea ramurii „altfel”, tabelul și funcția la final
    const rule = text.indexOf(
      "@GEN_FRG_TACTICA(fiecare: @GEN_TAB_CYPHER_TACTICI)",
    );
    const fallback = text.indexOf("        ⚓️ {");
    assert.ok(rule > 0 && rule < fallback);
    assert.match(text, /🔹\(cheie: @\w+, semnal: "rezumat"/);
    assert.match(text, /📑\(fragment: "Tactică", id: @GEN_FRG_TACTICA\)/);
    assert.match(text.slice(fallback), /# \+ \/card\n +📝\[ "Fii concis\." \]/);

    const after = await loadWorkspace(dir);
    assert.deepEqual(after.problems, []);
    assert.deepEqual(after.findAgent("doug")?.name, "Cypher");

    // un subiect nou nu e o completare
    const other = await writeCard(
      after,
      parseCardSpec('{"name": "Jean", "facts": [{"text": "Empatică."}]}', []),
      "y.md",
    );
    await assert.rejects(mergeDraft(after, other.file!), /nu există încă/);
  });
});

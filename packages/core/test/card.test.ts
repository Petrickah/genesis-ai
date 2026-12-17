import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { parse, print } from "@genesis/kn-dsl";
import {
  cardLines,
  cardProgram,
  draftCard,
  loadWorkspace,
  MockProvider,
  parseCardSpec,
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
    assert.match(text, /⚓️\(condition: @INPUT ~ "amân\|mâine"\)/);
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

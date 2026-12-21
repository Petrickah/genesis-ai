// O fișă „Subject Report” → agent KN, fără LLM. Fișa e inventată (Selene, Hellfire Gala).
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parse } from "@genesis/kn-dsl";
import {
  commonTagsOf,
  explain,
  houseOf,
  loadWorkspace,
  parseSubjectReport,
  subjectAgent,
  writeSubject,
} from "../src/index.ts";
import { print } from "@genesis/kn-dsl";

const SHEET = `---
id: "T-SUBJ-0099"
title: "Subject Report: Selene"
tags: [gala-council, night, influence]
---
### 🏛️ **RAPORT DE INTEGRARE FORMALĂ: SELENE GALLIO**
STATUT: MEMBRU AL GALEI (HG) / STRATEG
**EXECUTION MODES:**
\`COUNCIL_MODE\` (Principal)
#### 🧬 **DATE DE IDENTIFICARE (METADATA)**
- **Nume Civil**: Selene Gallio
- **Alias Operativ**: Black Queen / Selene
- **Origine**: Nova Roma / Krakoa
- **Cod de Referință Cerebro:** \`T-GALA-001\`
- **Clasificare Rol**: Strategist / Influence Broker
#### 🗡️ **FUNCȚIE ÎN SISTEM: SUBIECTUL 99 (SELENE)**
**ENGINE_TYPE:** \`INFLUENCE_ENGINE\`
- **Rol Tehnic:** Negociază locurile de la Hellfire Gala.
- **Atribuție Vault:** Păstrarea listei de invitați.
#### 📜 **ARHIVĂ NARRATIVĂ (THE LORE CORE)**
Selene ține porțile galei. Ea întreabă mereu: „Cine plătește?”. Nimic nu intră fără ea.
#### 🛡️ **SPECIFICAȚII TEHNICE ȘI COMBAT (THE ENGINE)**
• **Guest List**: Știe cine e invitat.
• **Night Court**: Negociază după miezul nopții.
#### 🧠 **PROFIL PSIHOLOGIC (AI BEHAVIORAL LOGIC)**
• **Rece și Calculată**: Nu face favoruri gratuite.
• **Răbdătoare**: Așteaptă momentul potrivit.
#### 🎖️ **ROLUL ÎN CONSILIU (MASA DE NOAPTE)**
Gazda galei; Selene decide cine stă la masă.
#### ⚙️ **EXECUTION CONSTRAINTS (COUNCIL MODE)**
- **Condiție de activare:** Activată când Storm cere o invitație.
- **Limita Frecvenței:** Doar la gală.
---
**STATUS: INTEGRAT.**
`;

const WORKSPACE = `📄(paper: "Krakoa", id: @KRK_PAP_KRAKOA) {
    👤(template: "Krakoan", id: @KRK_TPL_KRAKOAN) {
        ⚖️(intent: "Prima lege", value: "Make more mutants!") [ "Fiecare voce contează." ]
        ⚖️(intent: "A doua lege") [ "Nu se ucide nimeni." ]
    }
    🧠(concept: "Porțile", id: @KRK_CON_PORTI) { 📝[ "Porțile Krakoa." ] }
    ➡️ 👤(agent: "Storm", id: @KRK_AGT_STORM) [ "Ororo" ] {
        🔗(type: "Inheritance") [ @KRK_TPL_KRAKOAN ]
        🔀(on: "INPUT") {
            ⚓️ {
                🧬(op: "RECALL", target: @JOURNAL, limit: 5)
                🧬(op: "RECALL", target: @KRK_CON_PORTI)
                💬(type: "Reply", to: @USER)
            }
        }
    }
    📄(paper: "Agenți", file: "agents/")
}
`;

function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-subject-"));
  writeFileSync(join(dir, "index.kn"), WORKSPACE);
  mkdirSync(join(dir, "agents"));
  return dir;
}

describe("fișe „Subject Report” → agenți, fără LLM", () => {
  it("recunoaște fișa și îi scoate secțiunile", () => {
    const r = parseSubjectReport(SHEET)!;
    assert.equal(r.short, "SELENE");
    assert.equal(r.lore.length, 3);
    assert.deepEqual(
      r.profile.map((t) => t.name),
      ["Rece și Calculată", "Răbdătoare"],
    );
    assert.equal(r.role?.where, "CONSILIU (MASA DE NOAPTE)");
    assert.equal(parseSubjectReport("# Doar o notă\n\nText."), null);
  });

  it("agentul arată ca ceilalți: prefix, template, ce aduc la INPUT", async () => {
    const ws = await loadWorkspace(workspace());
    assert.deepEqual(houseOf(ws), {
      prefix: "KRK_AGT_",
      templates: ["KRK_TPL_KRAKOAN"],
      recalls: ["KRK_CON_PORTI"],
    });
    const { id, name, program } = subjectAgent(
      ws,
      parseSubjectReport(SHEET)!,
      "Selene.md",
    );
    assert.equal(id, "KRK_AGT_SELENE");
    assert.equal(name, "Black Queen");
    const text = print(program);
    // se parsează și conține fiecare secțiune la locul ei
    parse(text);
    assert.match(
      text,
      /👤\(agent: "Black Queen", id: @KRK_AGT_SELENE\) \[ "Selene", "Selene Gallio" \]/,
    );
    assert.match(text, /🔗\(type: "Inheritance"\) \[ @KRK_TPL_KRAKOAN \]/);
    assert.match(
      text,
      /🔑\[ @GalaCouncil, @Night, @Influence, @Strategist, @InfluenceBroker \]/,
    );
    assert.match(
      text,
      /⚖️\(intent: "Rol"\) \[ "Negociază locurile de la Hellfire Gala\." \]/,
    );
    assert.match(text, /🧩\(stance: "Rece și Calculată"\)/);
    assert.match(text, /"Statut: Membru al galei \(HG\) \/ strateg\."/);
    // un program pe agent: agentul, apoi biblioteca lui (abilități, constrângeri)
    assert.match(
      text,
      /^➡️ 📄\(paper: "Black Queen", id: @KRK_PAP_SELENE\) \{\n {4}➡️ 👤\(agent:/m,
    );
    assert.match(
      text,
      /🗂️\(table: "Abilități", id: @KRK_TAB_SELENE_ABILITATI\) \{\n {8}🔹\(key: @GuestList, value: "Știe cine e invitat\."\)/,
    );
    assert.match(
      text,
      /\n {4}🧠\(concept: "Black Queen: Execution Constraints", id: @KRK_CON_SELENE_EXECUTION\)/,
    );
    assert.match(text, /🧬\(op: "RECALL", target: @KRK_CON_PORTI\)/);
    // biblioteca intră cu agentul: fără RECALL pe ea; atitudinea nu se repetă
    assert.doesNotMatch(text, /target: @KRK_CON_SELENE_EXECUTION/);
    assert.match(
      text,
      /🧩\(stance: "Rece și Calculată"\) \[\n {12}"Nu face favoruri gratuite\.",/,
    );
    assert.match(text, /# Rolul în CONSILIU \(MASA DE NOAPTE\): „Gazda galei;/);
    assert.match(text, /# Fișa pomenește: Storm \(@KRK_AGT_STORM\)/);
    assert.match(text, /# {3}Cod de Referință Cerebro: T-GALA-001/);
  });

  it("etichetele comune tuturor fișelor din dosar nu devin chei", async () => {
    const ws = await loadWorkspace(workspace());
    const a = parseSubjectReport(SHEET)!;
    const b = parseSubjectReport(SHEET.replace("night, influence", "day"))!;
    const common = commonTagsOf([a, b]);
    assert.deepEqual(common, ["gala-council"]);
    const text = print(subjectAgent(ws, a, "x.md", undefined, common).program);
    assert.match(text, /🔑\[ @Night, @Influence,/);
  });

  it("scrie fișa; un agent care există deja nu se rescrie", async () => {
    const dir = workspace();
    let ws = await loadWorkspace(dir);
    const report = parseSubjectReport(SHEET)!;
    const r = await writeSubject(ws, report, "Selene.md", join(dir, "agents"));
    assert.ok(r.file && existsSync(r.file));
    ws = await loadWorkspace(dir);
    assert.deepEqual(ws.problems, []);
    // legile din template rămân: ⚖️(intent: "Rol") nu le înlocuiește
    const card = explain(ws, "@KRK_AGT_SELENE")!.join("\n");
    assert.match(card, /⚖️ intent: "Prima lege".*← din Krakoan/);
    assert.match(card, /⚖️ intent: "Rol"/);
    assert.match(
      card,
      /Biblioteca \(📄 Black Queen\): intră în prompt cu agentul\n {2}🗂️ table: "Abilități"\n {2}🧠 concept/,
    );
    const agent = ws.findAgent("Black Queen")!;
    assert.equal(ws.libraryOf(agent)?.entries.length, 2);
    const again = await writeSubject(
      ws,
      report,
      "Selene.md",
      join(dir, "agents"),
    );
    assert.equal(again.existing, "agents/selene.kn");
    assert.equal(readFileSync(r.file!, "utf8").length > 0, true);
  });
});

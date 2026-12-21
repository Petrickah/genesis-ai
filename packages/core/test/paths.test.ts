import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parse } from "@genesis/kn-dsl";
import {
  explain,
  explainMessage,
  loadWorkspace,
  membersOf,
  MockProvider,
  Runtime,
  titleOf,
  type CompletionRequest,
} from "../src/index.ts";

function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-paths-"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return dir;
}

const GALA = `📄(paper: "Hellfire Gala", id: @KRK_PAP_GALA) {
    🗂️(table: "Invitați") { 🔹(key: "STORM", rol: "gazdă") }
    🧠(concept: "Regulile serii", file: "notes/gala.md#Reguli") {
        📝[ "Ce se poate face la Gală." ]
    }
}
`;

const MD = `# Gala

## Reguli
Nicio telepatie în sala mare.

## Meniu
Supă de stele.
`;

describe("căi: copiii fără id, după titlu", () => {
  it("un copil fără id e membru după titlu; RECALL îl aduce întreg, cu secțiunea .md", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `${GALA}
👤(agent: "Kurt", id: @KRK_AGT_KURT) {
    🔀(on: "INPUT") { ⚓️ {
        🧬(op: "RECALL", target: @KRK_PAP_GALA::@REGULILE_SERII)
        🧬(op: "RECALL", target: @KRK_PAP_GALA::@INVITATI::@STORM::@ROL)
        💬(to: @USER)
    } }
}`,
        "notes/gala.md": MD,
      }),
    );
    assert.deepEqual(ws.problems, []);
    const gala = ws.entities.get("KRK_PAP_GALA")!.cmd;
    const names = membersOf(ws, gala).filter((m) => m.kind === "child");
    assert.deepEqual(
      names.map((m) => m.name),
      ["INVITATI", "REGULILE_SERII"],
    );

    const requests: CompletionRequest[] = [];
    class Recorder extends MockProvider {
      override async complete(r: CompletionRequest): Promise<string> {
        requests.push(r);
        return super.complete(r);
      }
    }
    const rt = new Runtime(ws, { llm: new Recorder(), defaultModel: "t" });
    await rt.start();
    const r = await rt.input(ws.findAgent("Kurt")!, "ce am voie?");
    const trace = r.trace.join("\n");
    assert.match(trace, /🧬 RECALL @KRK_PAP_GALA::@REGULILE_SERII ✓/);
    assert.match(trace, /🧬 RECALL @KRK_PAP_GALA::@INVITATI::@STORM::@ROL ✓/);
    const prompt = JSON.stringify(requests.at(-1)!.messages);
    assert.match(prompt, /Nicio telepatie/);
    assert.match(prompt, /Ce se poate face la Gală/);
    assert.doesNotMatch(prompt, /Supă de stele/);
    assert.match(prompt, /gazdă/);
  });

  it("un membru care nu există e semnalat, afară de variabilele puse la rulare", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `${GALA}
👤(agent: "Kurt", id: @KRK_AGT_KURT) {
    🔀(on: "INPUT") { ⚓️ {
        📌(target: @KRK_PAP_GALA, set: "ORA", value: 9)
        🧬(op: "RECALL", target: @KRK_PAP_GALA::@MENIUL)
        🧬(op: "RECALL", target: @KRK_PAP_GALA::@ORA)
        💬(to: @USER)
    } }
}`,
        "notes/gala.md": MD,
      }),
    );
    const text = ws.problems.join("\n");
    assert.match(
      text,
      /@KRK_PAP_GALA::@MENIUL: «MENIUL» nu e în Hellfire Gala \(are: .*INVITATI.*REGULILE_SERII/,
    );
    assert.doesNotMatch(text, /«ORA»/);
  });
});

describe("editorul: fișierul neterminat își păstrează intrările", () => {
  it("cu lastGood, o comandă neterminată nu șterge intrările fișierului", async () => {
    const dir = workspace({ "index.kn": GALA });
    const file = join(dir, "index.kn");
    const good = new Map<string, string>();
    const ok = `${GALA}👤(agent: "Kurt", id: @KRK_AGT_KURT)\n`;
    await loadWorkspace(dir, {
      overlay: new Map([[file, ok]]),
      lastGood: good,
    });
    assert.equal(good.get(file), ok);

    const broken = `${GALA}👤(agent: "Kurt", id: @KRK_AGT_KURT) {\n    🧬(op: "RECALL", target: @KRK_PAP_GALA::@\n`;
    const ws = await loadWorkspace(dir, {
      overlay: new Map([[file, broken]]),
      lastGood: good,
    });
    assert.ok(ws.entities.has("KRK_PAP_GALA"));
    assert.ok(ws.agents.has("KRK_AGT_KURT"));
    // doar eroarea de sintaxă, din textul de acum
    assert.equal(ws.issues.length, 1);
    assert.equal(ws.issues[0]!.severity, "error");
    assert.equal(good.get(file), ok);

    // fără lastGood, fișierul cade cu totul
    const bare = await loadWorkspace(dir, {
      overlay: new Map([[file, broken]]),
    });
    assert.ok(!bare.entities.has("KRK_PAP_GALA"));
  });

  it("un titlu gol nu e un nume", () => {
    const [cmd, blank] = parse(
      `📄(paper: "", id: @KRK_X)\n🧠(concept: "  ")`,
    ).body;
    assert.equal(titleOf(cmd as never), "KRK_X");
    assert.equal(titleOf(blank as never), "🧠");
  });
});

describe("promptul: nume, nu id-uri", () => {
  it("o referință dintr-o fațetă e numele agentului; un 📝 cu secțiune își ia titlul ei", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `📄(paper: "Krakoa", id: @KRK) {
    🧱(facet: "Paza", emoji: "🛡️") { 📥(data: "ref", doc: "cine păzește") }
    🧠(concept: "Gala", id: @KRK_CON_GALA, file: "notes/gala.md") {
        🛡️ [ @KRK_AGT_KURT ]
        📝(file: "#Reguli", id: @KRK_DSC_REGULI)
    }
}
👤(agent: "Kurt", id: @KRK_AGT_KURT) {
    🔀(on: "INPUT") { ⚓️ {
        🧬(op: "RECALL", target: @KRK_CON_GALA)
        🧬(op: "RECALL", target: @KRK_CON_GALA::@KRK_DSC_REGULI)
        💬(to: @USER)
    } }
}`,
        "notes/gala.md": MD,
      }),
    );
    assert.deepEqual(ws.problems, []);
    const requests: CompletionRequest[] = [];
    class Recorder extends MockProvider {
      override async complete(r: CompletionRequest): Promise<string> {
        requests.push(r);
        return super.complete(r);
      }
    }
    const rt = new Runtime(ws, { llm: new Recorder(), defaultModel: "t" });
    await rt.start();
    await rt.input(ws.findAgent("Kurt")!, "ce reguli are gala?");
    const system = requests.at(-1)!.messages[0]!.content;
    assert.match(system, /Date: Kurt\./);
    assert.doesNotMatch(system, /KRK AGT KURT/);
    assert.match(system, /\n## Reguli\nNicio telepatie/);
    assert.doesNotMatch(system, /## #Reguli/);
  });
});

describe("💬: ce are agentul în față", () => {
  it("fișa, RECALL-urile de dinainte cu ce lasă afară, căutarea; textul fix nu primește nimic", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `📄(paper: "Plen", id: @KRK_PAP_PLEN) {
    🧠(concept: "Constituția", id: @KRK_CONST, file: "notes/gala.md") {
        📝(file: "#Reguli", id: @KRK_DSC_REGULI)
        🗂️(table: "Legi") { 🔹(key: "LOCAL", value: "Datele rămân locale.") }
    }
}
👤(agent: "Krakoan", id: @KRK_TPL, template: true) {
    🔀(on: "INPUT") { ⚓️ {
        🧬(op: "RECALL", target: @KRK_CONST)
        🧬(op: "RECALL", target: @KRK_CONST::@LEGI)
        🧬(op: "RECALL", query: @INPUT, from: @KRK_PAP_PLEN)
        💬(to: @USER)
    } }
}
👤(agent: "Cypher", id: @KRK_AGT_CYPHER) {
    🔗(type: "Inheritance") [ @KRK_TPL ]
}
👤(agent: "Kurt", id: @KRK_AGT_KURT) {
    🔀(on: "INPUT") {
        ⚓️(condition: @INPUT ~ "salut") { 💬(to: @USER) { 📂[ "Salut." ] } }
        ⚓️ { 💬(to: @USER) }
    }
}`,
        "notes/gala.md": MD,
      }),
    );
    assert.deepEqual(ws.problems, []);
    const messages: Parameters<typeof explainMessage>[1][] = [];
    const visit = (nodes: readonly unknown[]) => {
      for (const n of nodes as { kind: string; emoji?: string }[]) {
        if (n.kind !== "command") continue;
        if (n.emoji === "💬") messages.push(n as never);
        visit(ws.children(n as never));
      }
    };
    visit(ws.body);
    const [model, fixed, bare] = messages.map((m) =>
      explainMessage(ws, m).join("\n"),
    );
    assert.match(model!, /Vorbește: Krakoan \(model; îl moștenesc: Cypher\)/);
    assert.match(model!, /@KRK_CONST: 🧠 Constituția — \d+ caractere/);
    assert.match(model!, /fără: 📝 Reguli, 🗂️ Legi/);
    assert.match(model!, /@KRK_CONST::@LEGI: 🗂️ Legi/);
    assert.match(model!, /căutare după cuvinte .* în Plen/);
    assert.match(fixed!, /text fix/);
    assert.match(bare!, /Vorbește: Kurt[\s\S]*nimic: niciun RECALL/);
    // și la intrare: ce nu vine odată cu ea
    const text = (explain(ws, "@KRK_CONST") ?? []).join("\n");
    assert.match(text, /Nu intră odată cu ea[^\n]*\n {2}📝 Reguli, 🗂️ Legi/);
  });
});

describe("apeluri: un fragment sau un protocol chemat", () => {
  it("RECALL-ul lui ajunge la cine îl cheamă: fără avertisment, cu agentul în explicații", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `📄(paper: "Krakoa", id: @KRK) {
    🧠(concept: "Porțile", id: @KRK_CON_PORTI) { 📝[ "Porțile leagă Krakoa de lume." ] }
    🧠(concept: "Scutul", id: @KRK_CON_SCUT) {
        📝[ "Protejează insula." ]
        ➡️ 🧬(op: "RECALL", target: @KRK_CON_SCUT)
        ➡️ 💬(to: @USER) { 📝[ "Aplică scutul." ] }
    }
    📑(fragment: "Răspuns", id: @KRK_FRG_RASPUNS) {
        ➡️ 🧬(op: "RECALL", target: @KRK_CON_PORTI)
        ➡️ @KRK_CON_SCUT
    }
}
👤(agent: "Kurt", id: @KRK_AGT_KURT) {
    🔀(on: "INPUT") { ⚓️ { ➡️ @KRK_FRG_RASPUNS } }
}`,
      }),
    );
    assert.deepEqual(ws.problems, []);
    const routes = (explain(ws, "@KRK_CON_PORTI") ?? []).join("\n");
    assert.match(
      routes,
      /Kurt: RECALL @KRK_CON_PORTI .* — prin ➡️ @KRK_FRG_RASPUNS \(index\.kn:14\)/,
    );
    let message: Parameters<typeof explainMessage>[1] | undefined;
    const visit = (nodes: readonly unknown[]) => {
      for (const n of nodes as { kind: string; emoji?: string }[]) {
        if (n.kind !== "command") continue;
        if (n.emoji === "💬") message = n as never;
        visit(ws.children(n as never));
      }
    };
    visit(ws.body);
    const text = explainMessage(ws, message!).join("\n");
    assert.match(text, /Vorbește: Kurt \(cine cheamă\)/);
    assert.match(
      text,
      /chemat cu ➡️ @KRK_CON_SCUT din Kurt[^\n]*adus acolo înainte:\n.*chemat cu ➡️ @KRK_FRG_RASPUNS din Kurt[\s\S]*@KRK_CON_PORTI: 🧠 Porțile[\s\S]*@KRK_CON_SCUT: 🧠 Scutul/,
    );
  });
});

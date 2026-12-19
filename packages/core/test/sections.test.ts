import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import {
  findSection,
  loadWorkspace,
  MockProvider,
  Runtime,
  sectionsOf,
  type CompletionRequest,
} from "../src/index.ts";
import { entityText } from "../src/prompt.ts";

function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-sections-"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return dir;
}

const CEREBRO = `---
id: KRK_PAP_CEREBRO
---
# Cerebro

Amplificatorul de unde cerebrale al lui Xavier.

## Interfața

Casca se pune pe cap.

### Calibrare

Se reglează pe fiecare telepat.

## Rețeaua — cum leagă

\`\`\`
## nu e un heading, e cod
\`\`\`
Leagă toți mutanții de pe Krakoa.

## Gala

Hellfire Gala, o dată pe an.
`;

const INDEX = `📄(paper: "Cerebro", id: @KRK_PAP_CEREBRO, file: "notes/cerebro.md") {
    📝[ "Dispozitivul de căutare." ]
    🧠(concept: "Interfața", id: @KRK_CON_INTERFATA, file: "#") {
        📝[ "Cum te conectezi." ]
        🧠(concept: "Calibrare", id: @KRK_CON_CALIBRARE, file: "#Calibrare")
    }
    🧠(concept: "Network", id: @KRK_CON_RETEA, file: "#Rețeaua")
}
🧠(concept: "Hellfire Gala", id: @KRK_CON_GALA, file: "notes/cerebro.md#gala")
`;

describe("secțiuni dintr-un .md", () => {
  it("găsește heading-urile, fără cele din blocuri de cod", () => {
    const titles = sectionsOf(CEREBRO).map((s) => `${s.level}:${s.title}`);
    assert.deepEqual(titles, [
      "1:Cerebro",
      "2:Interfața",
      "3:Calibrare",
      "2:Rețeaua — cum leagă",
      "2:Gala",
    ]);
    const s = findSection(CEREBRO, "interfața")!;
    assert.match(CEREBRO.slice(s.start, s.end), /Calibrare/);
    assert.doesNotMatch(CEREBRO.slice(s.start, s.end), /Rețeaua/);
  });

  it("fiecare intrare primește secțiunea ei, părintele restul", async () => {
    const ws = await loadWorkspace(
      workspace({ "index.kn": INDEX, "notes/cerebro.md": CEREBRO }),
    );
    assert.deepEqual(ws.problems, []);
    const text = (id: string) => ws.entities.get(id)!.content!;
    const paper = text("KRK_PAP_CEREBRO");
    assert.match(paper, /Amplificatorul/);
    assert.doesNotMatch(paper, /Casca|Leagă|Hellfire/);
    // subsecțiunea luată de Calibrare nu se repetă în Interfața
    assert.match(text("KRK_CON_INTERFATA"), /^## Interfața\n\nCasca/);
    assert.doesNotMatch(text("KRK_CON_INTERFATA"), /reglează/);
    assert.match(text("KRK_CON_CALIBRARE"), /reglează/);
    assert.match(text("KRK_CON_RETEA"), /Leagă toți mutanții/);
    // un titlu dat cu alte majuscule; un alt fișier .kn poate lua din același .md
    assert.match(text("KRK_CON_GALA"), /Hellfire Gala, o dată/);
    const interfata = ws.entities.get("KRK_CON_INTERFATA")!;
    assert.equal(interfata.contentLine, 8);
    assert.equal(interfata.contentSection, "Interfața");
    assert.deepEqual(await ws.unlinkedFiles(), []);
  });

  it("blocul KN rămâne, ca rezumat înaintea textului din fișier", async () => {
    const ws = await loadWorkspace(
      workspace({ "index.kn": INDEX, "notes/cerebro.md": CEREBRO }),
    );
    const t = entityText(ws.entities.get("KRK_CON_INTERFATA")!, ws);
    assert.match(t, /^Cum te conectezi\.[\s\S]*\n\n## Interfața/);
  });

  it("#Titlu trece prin importuri; un heading cu subtitlu se potrivește după titlu", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `📄(paper: "Cerebro", id: @KRK_PAP_CEREBRO, file: "notes/cerebro.md") {
    📄(paper: "Concepte", file: "concepte.kn")
}`,
        "concepte.kn": `🧠(concept: "Rețeaua", id: @KRK_CON_RETEA, file: "#")`,
        "notes/cerebro.md": CEREBRO,
      }),
    );
    assert.deepEqual(ws.problems, []);
    const e = ws.entities.get("KRK_CON_RETEA")!;
    assert.equal(e.contentSection, "Rețeaua — cum leagă");
    assert.match(e.content!, /Leagă toți mutanții/);
    assert.doesNotMatch(e.content!, /Hellfire/);
  });

  it("o secțiune lipsă sau fără fișier e o eroare", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `🧠(concept: "X", id: @X, file: "a.md#Lipsă")
🧠(concept: "Y", id: @Y, file: "#")`,
        "a.md": "# A\n\ntext\n",
      }),
    );
    const msgs = ws.problems.join("\n");
    assert.match(msgs, /a\.md nu are un heading «Lipsă»/);
    assert.match(
      msgs,
      /fără fișier: un bloc-părinte legat de un \.md lipsește/,
    );
  });

  it("aceeași secțiune legată de două ori e un avertisment", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `📄(paper: "A", id: @A, file: "a.md") {
    🧠(concept: "B", id: @B, file: "#B")
    🧠(concept: "C", id: @C, file: "#B — alt")
}`,
        "a.md": "# A\n\n## B — alt\n\ntext\n",
      }),
    );
    assert.match(
      ws.problems.join("\n"),
      /secțiunea «B — alt» din a\.md e legată și la rândul 2/,
    );
  });

  it("RECALL după cheie aduce doar secțiunea", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `${INDEX}
👤(agent: "Xavier", id: @KRK_AGT_XAVIER) {
    🔀(on: "INPUT") { ⚓️ {
        🧬(op: "RECALL", query: @INPUT, from: @KRK_PAP_CEREBRO)
        💬(to: @USER)
    } }
}`,
        "notes/cerebro.md": CEREBRO,
      }),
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
    await rt.input(ws.findAgent("Xavier")!, "cum merge Network?");
    const prompt = JSON.stringify(requests.at(-1)!.messages);
    assert.match(prompt, /Leagă toți mutanții/);
    assert.doesNotMatch(prompt, /Casca se pune|Amplificatorul/);
  });
});

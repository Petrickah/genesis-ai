// each: peste o entitate: toate tabelele din ea cu coloanele cerute de fragment devin
// ramuri (sau apeluri), fără să legi fiecare tabel de mână.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadWorkspace, MockProvider, Runtime } from "../src/index.ts";

function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-tactics-"));
  for (const [file, text] of Object.entries(files))
    writeFileSync(join(dir, file), text);
  return dir;
}

const PROTOCOALE = `📄(paper: "Protocoale", id: @KRK_PAP_PROTOCOALE) {
    🧠(concept: "Porți", id: @KRK_CON_PORTI) {
        🗂️(table: "Tactici porți", id: @KRK_TBL_PORTI) {
            🔹(key: @DESCHIDE, signal: "vrea să deschidă o poartă", reply: "Cere parola porții.")
            🔹(key: @INCHIDE, signal: "vrea să închidă o poartă", reply: "Confirmă închiderea.")
        }
    }
    🧠(concept: "Gala", id: @KRK_CON_GALA) {
        🗂️(table: "Tactici gală", id: @KRK_TBL_GALA) {
            🔹(key: @INVITATIE, signal: "întreabă de invitație", reply: "Verifică lista.")
        }
        🗂️(table: "Invitați", id: @KRK_TBL_INVITATI) {
            🔹(key: @SELENE, masa: 3)
        }
    }
}
`;

const FRAGMENT = `📑(fragment: "Tactică", id: @KRK_FRG_TACTICA) {
    📥(param: "signal")
    📥(param: "reply")
    ⚓️(condition: @INPUT ~ @ARGS::@SIGNAL) {
        💬(to: @USER) { 📝[ @ARGS::@REPLY ] }
    }
}
`;

describe("each: peste o entitate", () => {
  it("toate tabelele cu coloanele fragmentului devin ramuri; celelalte nu", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `${PROTOCOALE}${FRAGMENT}
👤(agent: "Cerebro", id: @KRK_AGT_CEREBRO) {
    🔀(on: "INPUT") {
        @KRK_FRG_TACTICA(each: @KRK_PAP_PROTOCOALE)
        ⚓️ { 💬(to: @USER) }
    }
}
`,
      }),
    );
    assert.deepEqual(ws.problems, []);
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.start();
    const r = await rt.input(
      ws.findAgent("Cerebro")!,
      "vrea să închidă o poartă",
    );
    const trace = r.trace.join("\n");
    assert.match(trace, /ramura 2\/4 \(@INPUT ~ "vrea să închidă o poartă"\)/);
    // reply e instrucțiunea pentru LLM (📝 din 💬), nu textul exact
    assert.match(r.messages[0]!.text, /Instrucțiune: Confirmă închiderea\./);
  });

  it("ca pas: ➡️ @FRG(each: @ENTITATE) cheamă fragmentul pe fiecare rând", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `${PROTOCOALE}
📑(fragment: "Notează", id: @KRK_FRG_NOTEAZA) {
    📥(param: "signal")
    ➡️ 📌(target: @KRK_AGT_CEREBRO, set: "VAZUTE", add: @ARGS::@SIGNAL)
}
👤(agent: "Cerebro", id: @KRK_AGT_CEREBRO) {
    📌(set: "VAZUTE", type: "list") [ ]
    🔀(on: "INPUT") {
        ⚓️ { ➡️ @KRK_FRG_NOTEAZA(each: @KRK_PAP_PROTOCOALE) }
    }
}
`,
      }),
    );
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.start();
    await rt.input(ws.findAgent("Cerebro")!, "x");
    assert.equal((rt.stateOf("KRK_AGT_CEREBRO").VAZUTE as string[]).length, 3);
  });

  it("o entitate fără tabele potrivite e eroare, cu coloanele cerute", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `${FRAGMENT}
🧠(concept: "Gol", id: @KRK_CON_GOL)
👤(agent: "Cerebro", id: @KRK_AGT_CEREBRO) {
    🔀(on: "INPUT") { @KRK_FRG_TACTICA(each: @KRK_CON_GOL) }
}
`,
      }),
    );
    assert.match(
      ws.problems.join("\n"),
      /each: @KRK_CON_GOL nu e un tabel 🗂️ și nu conține tabele cu coloanele lui @KRK_FRG_TACTICA \(signal, reply\)/,
    );
  });
});

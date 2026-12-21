import assert from "node:assert/strict";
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
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { parse, print } from "@genesis/kn-dsl";
import {
  DryRunProvider,
  loadWorkspace,
  MockProvider,
  Runtime,
  type LlmProvider,
} from "../src/index.ts";

const EXAMPLES = fileURLToPath(
  new URL("../../../docs/examples", import.meta.url),
);

/** Exemplele, plus un Protocol Carver cu două lentile și un dosar de notițe vechi. */
async function workspace() {
  const dir = mkdtempSync(join(tmpdir(), "genesis-carve-"));
  cpSync(EXAMPLES, dir, { recursive: true });
  writeFileSync(
    join(dir, "scenes", "carver.kn"),
    `➡️ 📄(paper: "Protocolul Carver", id: @GEN_PRT_CARVER) {
    🗂️(tabel: "Lentile", id: @GEN_TAB_CEREBRO) {
        🔹(cheie: @NEX_AGT_WUYA, întrebare: "Ce curge mai departe?")
        🔹(cheie: @NEX_AGT_ANRAN, întrebare: "Ce arde și ce rămâne?")
    }
    🛰️(canal: "Cerebro", id: @GEN_LST_CEREBRO) [ @GEN_TAB_CEREBRO ]
    📑(fragment: "Lentilă", id: @GEN_FRG_LENS) {
        📥(parametru: "întrebare")
        ⚓️(eveniment: "FRAGMENT") {
            ➡️ 💬(tip: "Note", către: @GEN_AGT_CYPHER) {
                📝[ "O frază despre Date.event.text:", @ARGS::@ÎNTREBARE ]
            }
        }
    }
    @GEN_FRG_LENS(fiecare: @GEN_TAB_CEREBRO)
    ➡️ 🧬(op: "CARVE", din: @INPUT, eveniment: "FRAGMENT", canal: @GEN_LST_CEREBRO)
}
`,
  );
  const notes = join(dir, "vechi");
  mkdirSync(notes);
  const card = (title: string) =>
    `# ${title}\n\nPrimul rând util.\n\nAl doilea rând util.\n\nBalast pompos.\n`;
  writeFileSync(join(notes, "protocol_Hellfire Gala.md"), card("Gala"));
  writeFileSync(join(notes, "balast.md"), card("Nimic"));
  const ws = await loadWorkspace(dir);
  assert.deepEqual(ws.problems, []);
  return { dir, ws };
}

describe("🧬 CARVE: Protocolul Carver", () => {
  it("triere, lentile, ciorne cu biletele Cerebro; biletele nu ajung la Cypher", async () => {
    const { dir, ws } = await workspace();
    const prompts: string[] = [];
    const mock = new MockProvider();
    const llm: LlmProvider = {
      name: "mock",
      complete: (req) => {
        prompts.push(req.messages.map((m) => m.content).join("\n"));
        return mock.complete(req);
      },
    };
    const rt = new Runtime(ws, { llm, defaultModel: "t" });
    const r = await rt.run(ws.findEntity("GEN_PRT_CARVER")!, "vechi");
    assert.equal(r.status, "success");

    const draft = readFileSync(
      join(dir, "drafts/concepts/hellfire_gala.kn"),
      "utf8",
    );
    assert.equal(print(parse(draft, "d.kn")), draft);
    assert.match(
      draft,
      /📝\(type: "Cerebro · Wuyang"\) \[\s+"\[mock · t\] Ești Wuyang\./,
    );
    assert.match(
      draft,
      /📝\(type: "Cerebro · Anran"\) \[\s+"\[mock · t\] Ești Anran\./,
    );
    assert.ok(existsSync(join(dir, "drafts/_triaj.md")));

    // biletele le-a luat operația: utilizatorul vede doar rezumatul
    assert.deepEqual(
      r.messages.map((m) => m.from),
      ["Protocolul Carver"],
    );
    assert.match(r.messages[0]!.text, /^Carver: 1 ciorne din 2 fișiere/);
    // lentila știe că scrie despre un fragment, nu despre mesajul utilizatorului
    const lens = prompts.find((p) => p.includes("Ce arde și ce rămâne?"))!;
    assert.match(lens, /despre un fragment de notițe .*„Hellfire Gala”/);
    assert.match(lens, /"subiect":"Hellfire Gala"/);
  });

  it("fără cale sau cu o cale greșită: un mesaj, nimic scris; /dry nu taie", async () => {
    const { dir, ws } = await workspace();
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    const carver = ws.findEntity("GEN_PRT_CARVER")!;
    let r = await rt.run(carver);
    assert.equal(r.status, "failure");
    assert.match(r.messages[0]!.text, /nu știu ce să tai/);
    r = await rt.run(carver, "nu-exista");
    assert.match(r.messages[0]!.text, /nu există nu-exista/);

    const dry = new Runtime(ws, {
      llm: new DryRunProvider(),
      defaultModel: "t",
    });
    r = await dry.run(carver, "vechi");
    assert.equal(r.status, "success");
    assert.ok(!existsSync(join(dir, "drafts")));
  });
});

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
import {
  acceptMemoryDrafts,
  deleteMemory,
  listMemoryDrafts,
  loadWorkspace,
  MockProvider,
  openMemory,
  proposeMemories,
  rejectMemoryDrafts,
  renameMemory,
  Runtime,
  userTurns,
} from "../src/index.ts";

const MEMORIE = `📄(paper: "Memorie", id: @T_HAB_MEMORIE, memorie: true, prefix: "TM") {
    📄(paper: "Context", id: @TM_PAP_CTX) {
        🧠(concept: "Cerebro upgrade plan", id: @TM_CTX_CEREBRO) {
            🔗(tip: "Derivat din") [ @TM_CTX_PORTI ]
            📝[ "Cerebro primește un nou nucleu." ]
        }
        🧠(concept: "Krakoa gate network", id: @TM_CTX_PORTI) {
            📝[ "Porțile leagă insula de lume." ]
        }
    }
    📄(paper: "Rezumate", id: @TM_PAP_DIGEST, rezumate: true)
}
`;

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "genesis-mem-"));
  const files: Record<string, string> = {
    "index.kn": `📄(paper: "W", id: @W) {
    📄(paper: "Agenți", file: "agents/")
    📄(paper: "Memorie", file: "memorie/index.kn")
}
`,
    "memorie/index.kn": MEMORIE,
    "agents/storm.kn": `👤(agent: "Storm", id: @T_AGT_STORM) {
    📝[ "Storm." ]
    🔀(on: "INPUT") { ⚓️ { ➡️ 💬(type: "Reply", to: @USER) { 📝[ "Spune." ] } } }
}
`,
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  const ws = await loadWorkspace(dir);
  assert.deepEqual(ws.problems, []);
  const llm = new MockProvider();
  const rt = new Runtime(ws, { llm, defaultModel: "t" });
  const storm = ws.findAgent("storm")!;
  for (const text of [
    "salut",
    "ține minte: îmi place cafeaua neagră",
    "și ceaiul",
    "gata",
  ])
    await rt.input(storm, text);
  return { dir, ws, rt, llm, memoryFile: join(dir, "memorie/index.kn") };
}

describe("memoria", () => {
  it("rezumatul intră direct, amintirea propusă e o ciornă de acceptat", async () => {
    const { ws, rt, llm, memoryFile } = await setup();
    assert.equal(userTurns(rt), 4);
    const r = await proposeMemories(ws, rt, "2026-12-18_1305", llm, "t");
    assert.equal(r?.digest?.id, "TM_DIGEST_2026_12_18_1305");
    assert.equal(r?.digest?.update, false);
    assert.deepEqual(
      r?.drafts.map((d) => [d.slug, d.update]),
      [["ctx-imi-place-cafeaua", false]],
    );
    let text = readFileSync(memoryFile, "utf8");
    assert.match(
      text,
      /🧠\(concept: "Sesiune", id: @TM_DIGEST_2026_12_18_1305, sesiune: "2026-12-18_1305"/,
    );
    assert.doesNotMatch(text, /cafeaua/); // ciorna nu e încă în memorie

    // a doua salvare a aceleiași sesiuni: același rezumat, actualizat; ciorna nu se dublează
    const again = await proposeMemories(ws, rt, "2026-12-18_1305", llm, "t");
    assert.equal(again?.digest?.update, true);
    assert.deepEqual(again?.drafts, []);
    assert.match(again!.skipped[0]!, /are deja o ciornă/);
    text = readFileSync(memoryFile, "utf8");
    assert.equal(text.match(/TM_DIGEST_2026_12_18_1305/g)?.length, 1);

    const { accepted, failed } = await acceptMemoryDrafts(ws, "all");
    assert.deepEqual(failed, []);
    assert.equal(accepted[0]!.id, "TM_CTX_IMI_PLACE_CAFEAUA");
    assert.deepEqual(await listMemoryDrafts(ws), []);
    const memory = (await openMemory(await loadWorkspace(ws.root)))!;
    assert.equal(
      memory.items.get("TM_CTX_IMI_PLACE_CAFEAUA")?.group.id,
      "TM_PAP_CTX",
    );
    assert.doesNotMatch(readFileSync(memoryFile, "utf8"), /grup:/);
  });

  it("o ciornă cu o legătură spre ceva ce nu există nu intră", async () => {
    const { dir, ws } = await setup();
    mkdirSync(join(dir, "drafts/memorie"), { recursive: true });
    writeFileSync(
      join(dir, "drafts/memorie/ctx-x.kn"),
      `🧠(concept: "X", id: @TM_CTX_X) {
    🔗(tip: "Derivat din") [ @TM_CTX_NU_EXISTA ]
    📝[ "x" ]
}
`,
    );
    const { accepted, failed } = await acceptMemoryDrafts(ws, ["ctx-x"]);
    assert.deepEqual(accepted, []);
    assert.match(failed[0]!, /@TM_CTX_NU_EXISTA/);
    assert.ok(existsSync(join(dir, "drafts/memorie/ctx-x.kn")));
  });

  it("respinsă, ciorna se mută în respinse/ (și ajunge în cererea următoare)", async () => {
    const { dir, ws, rt, llm } = await setup();
    await proposeMemories(ws, rt, "s1", llm, "t");
    const gone = await rejectMemoryDrafts(ws, ["ctx-imi-place-cafeaua"]);
    assert.equal(gone.length, 1);
    assert.ok(
      existsSync(join(dir, "drafts/memorie/respinse/ctx-imi-place-cafeaua.kn")),
    );
    assert.deepEqual(await listMemoryDrafts(ws), []);
  });

  it("redenumirea mută id-ul și în legăturile celorlalte amintiri", async () => {
    const { ws, memoryFile } = await setup();
    const r = await renameMemory(ws, "ctx-porti", "ctx-gates");
    assert.equal(r.to, "TM_CTX_GATES");
    const text = readFileSync(memoryFile, "utf8");
    assert.match(text, /🔗\(tip: "Derivat din"\) \[ @TM_CTX_GATES \]/);
    assert.doesNotMatch(text, /TM_CTX_PORTI/);
    await assert.rejects(
      renameMemory(ws, "ctx-cerebro", "ctx-gates"),
      /nu există|există deja/,
    );
  });

  it("ștergerea scoate și legăturile spre amintire", async () => {
    const { ws, memoryFile } = await setup();
    const r = await deleteMemory(ws, "ctx-porti");
    assert.deepEqual(r.unlinked, ["TM_CTX_CEREBRO"]);
    const text = readFileSync(memoryFile, "utf8");
    assert.doesNotMatch(text, /PORTI|Derivat din/);
    assert.match(text, /Cerebro upgrade plan/);
    assert.deepEqual((await loadWorkspace(ws.root)).problems, []);
  });
});

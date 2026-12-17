import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { DryRunProvider, MockProvider } from "@genesis/core";
import { Session } from "../src/repl.ts";

const EXAMPLES = fileURLToPath(
  new URL("../../../docs/examples", import.meta.url),
);

describe("/dry: simularea, fără LLM", () => {
  it("arată promptul și drumul; sesiunea adevărată nu se schimbă", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-dry-"));
    cpSync(EXAMPLES, dir, { recursive: true });
    const session = await Session.open(dir, new MockProvider(), "test");
    const anran = session.ws.findAgent("anran")!;
    await session.runtime.input(anran, "Ce frumoase sunt evantaiele tale!");
    const journal = session.runtime.journal.length;
    const history = anran.history.length;
    const state = JSON.stringify(session.runtime.stateOf("NEX_AGT_ANRAN"));

    // o schimbare în .kn, fără /reload: simularea o vede
    const file = join(dir, "agents/anran.kn");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        '"Sora lui Wuyang."',
        '"Sora mai mare a lui Wuyang."',
      ),
    );
    const { result, problems } = await session.simulate((ws, rt) =>
      rt.input(ws.findAgent("anran")!, "Unde ții evantaiele Zhuque?"),
    );
    assert.deepEqual(problems, []);
    const prompt = result.prompts.find((p) => p.agent === "Anran")!;
    assert.match(prompt.messages[0]!.content, /Sora mai mare a lui Wuyang/);
    // conversația de dinainte e în simulare
    assert.ok(
      prompt.messages.some(
        (m) => m.content === "Ce frumoase sunt evantaiele tale!",
      ),
    );
    assert.ok(result.trace.length > 0);
    assert.ok(result.messages.some((m) => m.text === DryRunProvider.ANSWER));
    // furtul ar avea loc în simulare: starea se schimbă acolo, nu aici
    assert.ok(result.beats.some((b) => b.kind === "state"));

    assert.equal(session.runtime.journal.length, journal);
    assert.equal(anran.history.length, history);
    assert.equal(
      JSON.stringify(session.runtime.stateOf("NEX_AGT_ANRAN")),
      state,
    );
    assert.equal(session.unsaved, true); // doar mesajul real de la început
  });
});

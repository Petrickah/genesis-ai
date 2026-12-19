import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadWorkspace } from "@genesis/core";
import { completer } from "../src/repl.ts";

describe("Tab în consolă", () => {
  it("\\nume → simbolul; mai multe potriviri: arată numele", () => {
    assert.deepEqual(completer("Storm, ce e @INPUT \\approx"), [
      ["≈"],
      "\\approx",
    ]);
    assert.deepEqual(completer("\\spu"), [["💬"], "\\spu"]);
    const [many, part] = completer("\\s");
    assert.equal(part, "\\s");
    assert.ok(many.length > 1 && many.every((m) => m.startsWith("\\s")));
  });

  it("comenzile /... și @id-urile din workspace", async () => {
    assert.deepEqual(completer("/explic"), [["/explica"], "/explic"]);
    const dir = mkdtempSync(join(tmpdir(), "genesis-tab-"));
    writeFileSync(
      join(dir, "index.kn"),
      '📄(paper: "Krakoa", id: @KRK) {\n    🧠(concept: "Cerebro", id: @KRK_CEREBRO)\n}\n',
    );
    const ws = await loadWorkspace(dir);
    assert.deepEqual(completer("/explica @KRK_C", ws), [
      ["@KRK_CEREBRO"],
      "@KRK_C",
    ]);
  });
});

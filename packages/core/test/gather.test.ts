import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import {
  applyMoves,
  habitatName,
  parsePlan,
  planMoves,
  proposePlan,
} from "../src/index.ts";

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "genesis-gather-"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

describe("genesis gather: notițele răsfirate, adunate în habitate", () => {
  it("numele habitatelor din numele dosarelor", () => {
    assert.equal(habitatName("01_THE_CITADEL"), "citadel");
    assert.equal(habitatName("02_Profiles"), "profiles");
    assert.equal(habitatName("Genesis Protocol"), "genesis-protocol");
    assert.equal(habitatName("Rețele și porți"), "retele-si-porti");
  });

  it("propune, mută cu structura păstrată, nu scrie peste nimic", async () => {
    const root = tree({
      "archive/A/01_THE_CITADEL/porti.md": "# Porți\n",
      "archive/A/01_THE_CITADEL/sub/cerebro.md": "# Cerebro\n",
      "archive/A/01_THE_CITADEL/.păstrează": "",
      "archive/A/README.md": "# A\n",
      "archive/B/01_THE_CITADEL/porti.md": "# Porți, altă versiune\n",
      "archive/B/01_THE_CITADEL/arakko.md": "# Arakko\n",
      "archive/B/01_THE_CITADEL/secret.md": "# Secret\n",
      "archive/B/01_THE_CITADEL/img/harta.png": "png",
      "archive/B/.obsidian/app.json": "{}",
      "habitats/citadel/arakko.md": "# Arakko\n",
    });
    const plan = await proposePlan(
      [join(root, "archive/A"), join(root, "archive/B")],
      root,
    );
    assert.match(plan, /^archive\/A\/01_THE_CITADEL -> habitats\/citadel$/m);
    assert.match(plan, /^archive\/A\/README\.md -> habitats\/a$/m);
    assert.match(plan, /^archive\/B\/01_THE_CITADEL -> habitats\/citadel$/m);
    assert.doesNotMatch(plan, /obsidian/);
    const rules = parsePlan(`${plan}\narchive/C -> habitats/c\n`);
    const { moves, missing } = await planMoves(rules, root, ["secret.md"]);
    assert.deepEqual(
      missing.map((r) => r.from),
      ["archive/C"],
    );
    const status = (rel: string) =>
      moves.find((m) => m.from === join(root, rel))?.status;
    assert.equal(status("archive/A/01_THE_CITADEL/porti.md"), "mută");
    // același nume din a doua sursă, alt text: conflict, rămâne pe loc
    assert.equal(status("archive/B/01_THE_CITADEL/porti.md"), "conflict");
    // există deja în habitat, identic: se șterge din sursă
    assert.equal(status("archive/B/01_THE_CITADEL/arakko.md"), "identic");
    assert.equal(status("archive/B/01_THE_CITADEL/secret.md"), "exclus");
    assert.equal(status("archive/A/01_THE_CITADEL/.păstrează"), undefined);

    await applyMoves(moves, root);
    assert.ok(existsSync(join(root, "habitats/citadel/sub/cerebro.md")));
    assert.ok(existsSync(join(root, "habitats/citadel/img/harta.png")));
    assert.ok(existsSync(join(root, "habitats/a/README.md")));
    assert.equal(
      readFileSync(join(root, "habitats/citadel/porti.md"), "utf8"),
      "# Porți\n",
    );
    assert.ok(existsSync(join(root, "archive/B/01_THE_CITADEL/porti.md")));
    assert.ok(!existsSync(join(root, "archive/B/01_THE_CITADEL/arakko.md")));
    assert.ok(existsSync(join(root, "archive/B/01_THE_CITADEL/secret.md")));
    // dosarul golit (doar cu marcajul .păstrează) dispare; .obsidian rămâne
    assert.ok(!existsSync(join(root, "archive/A")));
    assert.ok(existsSync(join(root, "archive/B/.obsidian/app.json")));
    assert.throws(() => parsePlan("fără săgeată"), /rândul 1: lipsește „->”/);
  });
});

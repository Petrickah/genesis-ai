import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import {
  ignored,
  inventory,
  inventoryReport,
  similarPairs,
} from "../src/index.ts";

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "genesis-inventory-"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}

const RULES = `# Porțile Krakoa

## Reguli
- Nu deschide o poartă fără acordul Consiliului.
- Always log who crossed.
- Dacă poarta e compromisă, atunci o închizi.
- Never send a mutant alone.
`;

describe("genesis inventory: ce e funcționalitate și ce e conținut, fără LLM", () => {
  it("excluderi: subșir oriunde în cale sau glob", () => {
    assert.ok(ignored("a/07_SECRET/x.md", ["07_SECRET"]));
    assert.ok(ignored("a/b/Factura_12.md", ["Factura_*.md"]));
    assert.ok(!ignored("a/b/Factura.md", ["Factura_*.md"]));
  });

  it("seamănă: versiuni cu alt nume, fișă cuprinsă într-un monolit", async () => {
    const words = (seed: string, n: number) =>
      Array.from({ length: n }, (_, i) => `${seed}${(i * 7919) % 997}`).join(
        " ",
      );
    const porti = `# Porți\n\n${words("poarta", 120)}\n`;
    const storm = `# Storm\n\n${words("furtuna", 60)}\n`;
    const root = tree({
      "a/porti.md": porti,
      "b/gates-v2.md": `${porti}\n## Nou\n\nUn paragraf adăugat în versiunea doi.\n`,
      "a/storm.md": storm,
      "b/monolit.md": `# Monolit\n\n${storm}\n${words("arakko", 300)}\n`,
      "a/altceva.md": `# Altceva\n\n${words("cerebro", 80)}\n`,
    });
    const notes = await inventory([join(root, "a"), join(root, "b")], {
      base: root,
    });
    const pairs = similarPairs(notes);
    const names = pairs.map((p) => `${p.keep.rel} ~ ${p.other.rel}`).sort();
    assert.deepEqual(names, [
      "a/porti.md ~ b/gates-v2.md",
      "a/storm.md ~ b/monolit.md",
    ]);
    const report = inventoryReport(notes, "test", pairs);
    assert.match(
      report,
      /\| versiuni \| a\/porti\.md \| b\/gates-v2\.md \| 100% \|/,
    );
    assert.match(report, /\| cuprins \| a\/storm\.md \| b\/monolit\.md \|/);
    assert.match(report, /`code --diff "b\/gates-v2\.md" "a\/porti\.md"`/);
  });

  it("propune, găsește dublurile și respectă excluderile", async () => {
    const root = tree({
      "a/porti.md": RULES,
      "a/Subjects/Storm.md": "# Storm\n\nVremea.\n",
      "a/istorie.md": "# Arakko\n\nInsula soră, pe Marte.\n",
      "a/cerebro.md": "---\ntype: protocol\n---\n# Cerebro\n",
      "a/sesiune.md": `---\ntype: import\n---\n${RULES}${RULES}${RULES}`,
      "b/porti.md": RULES,
      "b/istorie.md": "# Arakko\n\nAltă versiune, mai lungă.\n",
      "b/SECRET/x.md": "# X\n",
      "a/.obsidian/y.md": "# Y\n",
    });
    const notes = await inventory([join(root, "a"), join(root, "b")], {
      base: root,
      ignore: ["SECRET"],
    });
    const of = (rel: string) => notes.find((n) => n.rel === rel)!;
    assert.equal(notes.length, 8);
    assert.equal(of("a/porti.md").proposal, "funcționalitate");
    assert.match(of("a/porti.md").why, /rânduri de regulă/);
    assert.equal(of("a/Subjects/Storm.md").proposal, "funcționalitate");
    assert.equal(of("a/cerebro.md").proposal, "funcționalitate");
    assert.equal(of("a/istorie.md").proposal, "conținut");
    // un export de conversație e conținut, chiar plin de reguli
    assert.equal(of("a/sesiune.md").proposal, "conținut");
    assert.match(of("a/sesiune.md").why, /poate merită citit/);
    assert.equal(of("b/porti.md").proposal, "dublură");
    assert.match(of("b/porti.md").why, /identic cu a\/porti\.md/);
    assert.match(
      of("b/istorie.md").why,
      /același nume ca a\/istorie\.md, alt text \(mai lung\)/,
    );
    assert.equal(of("b/SECRET/x.md").proposal, "exclus");
    const report = inventoryReport(notes, "test");
    assert.match(report, /- \*\*funcționalitate\*\*: 3 fișiere/);
    assert.match(report, /## dublură \(1\)/);
  });
});

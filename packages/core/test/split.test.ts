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
  commonPrefix,
  loadWorkspace,
  notesIn,
  parseFrontmatter,
  slug,
  splitFiles,
  splitNote,
} from "../src/index.ts";

const NOTE = `---
title: "Cerebro — manualul"
type: protocol
created: 2026-07-16
version: "2.0"
level: 3
tags:
  - telepatie
  - "#krakoa"
summary: Cum folosești Cerebro.
---
# Cerebro — manualul

Intro.

## Interfața — casca

text
### Calibrare
x
## Rețeaua
y
## Rețeaua
z
`;

describe("genesis split: schelet KN din .md, fără LLM", () => {
  it("frontmatter: liste pe rânduri", () => {
    const { data } = parseFrontmatter(NOTE);
    assert.deepEqual(data.tags, ["telepatie", "#krakoa"]);
    assert.equal(data.version, "2.0");
  });

  it("id-uri: fără diacritice, tăiate între cuvinte", () => {
    assert.equal(slug("Rețeaua de porți"), "RETEAUA_DE_PORTI");
    assert.equal(
      slug("Audit Sesiuni Claude Code și Hermes Agent — 2026-08-29"),
      "AUDIT_SESIUNI_CLAUDE_CODE_SI_HERMES",
    );
    assert.equal(
      commonPrefix(["GEN_CON_A", "GEN_PAP_B", "KRK_CON_C", "X"]),
      "GEN",
    );
  });

  it("un 📄 legat de fișier, frontmatter-ul în KN, un 🧠 pe secțiune", () => {
    const r = splitNote(NOTE, "cerebro.md", {
      prefix: "KRK",
      taken: new Set(["KRK_CON_RETEAUA"]),
    });
    assert.match(
      r.kn,
      /📄\(paper: "Cerebro — manualul", id: @KRK_PAP_CEREBRO_MANUALUL, file: "cerebro\.md"\)/,
    );
    assert.match(r.kn, /📝\[ "Cum folosești Cerebro\." \]/);
    assert.match(r.kn, /🔑\[ "telepatie", "krakoa" \]/);
    assert.match(r.kn, /📌\(set: "VERSION", value: "2\.0"\)/);
    assert.match(r.kn, /📌\(set: "LEVEL", value: 3\)/);
    // titlul scurt, înainte de „ — ”; id-ul ocupat primește _2
    assert.match(
      r.kn,
      /🧠\(concept: "Interfața", id: @KRK_CON_INTERFATA, file: "#"\)/,
    );
    assert.match(
      r.kn,
      /🧠\(concept: "Rețeaua", id: @KRK_CON_RETEAUA_2, file: "#"\)/,
    );
    // al doilea „Rețeaua” nu se poate lega: e spus în comentariu
    assert.match(r.kn, /# Heading-uri dublate, nelegate: Rețeaua/);
    assert.deepEqual(r.concepts, ["Interfața", "Rețeaua"]);
  });

  it("scheletul se încarcă: fiecare concept primește secțiunea lui", async () => {
    const root = mkdtempSync(join(tmpdir(), "genesis-split-"));
    mkdirSync(join(root, "notes"));
    writeFileSync(join(root, "notes/cerebro.md"), NOTE);
    const [r] = await splitFiles([join(root, "notes/cerebro.md")], {
      prefix: "KRK",
      taken: new Set(),
      strip: true,
    });
    assert.ok(existsSync(join(root, "notes/cerebro.kn")));
    // --strip: frontmatter-ul a ieșit din .md, a rămas în .kn
    assert.match(
      readFileSync(join(root, "notes/cerebro.md"), "utf8"),
      /^# Cerebro/,
    );
    writeFileSync(
      join(root, "index.kn"),
      `📄(paper: "Note", id: @KRK_PAP_NOTE) { 📄(paper: "Cerebro", file: "notes/cerebro.kn") }\n`,
    );
    const ws = await loadWorkspace(root);
    assert.deepEqual(ws.problems, []);
    assert.match(ws.entities.get("KRK_CON_INTERFATA")!.content!, /Calibrare/);
    assert.match(
      ws.entities.get(r!.result!.paperId)!.content!,
      /^# Cerebro[\s\S]*Intro/,
    );
    // a doua oară: .kn există, deci e sărit; legat din workspace, la fel
    const again = await splitFiles([join(root, "notes/cerebro.md")], {
      prefix: "KRK",
      taken: new Set(),
    });
    assert.match(again[0]!.skipped!, /cerebro\.kn există deja/);
    const linked = await splitFiles([join(root, "notes/cerebro.md")], {
      prefix: "KRK",
      taken: new Set(),
      linked: ws.linked,
      force: true,
    });
    assert.match(linked[0]!.skipped!, /deja legat/);
  });

  it("dosare: caută .md recursiv, fără archive/; --dry nu scrie", async () => {
    const root = mkdtempSync(join(tmpdir(), "genesis-split-dir-"));
    mkdirSync(join(root, "a/archive"), { recursive: true });
    writeFileSync(join(root, "a/x.md"), "# X\n\n## Unu\n\n1\n");
    writeFileSync(join(root, "a/archive/y.md"), "# Y\n");
    const mds = await notesIn([root]);
    assert.deepEqual(mds, [join(root, "a/x.md")]);
    const [r] = await splitFiles(mds, {
      prefix: "T",
      taken: new Set(),
      dry: true,
    });
    assert.equal(r!.result!.concepts.length, 1);
    assert.ok(!existsSync(join(root, "a/x.kn")));
  });
});

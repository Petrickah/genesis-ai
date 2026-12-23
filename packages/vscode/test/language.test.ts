import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { loadWorkspace } from "@genesis/core";
import {
  complete,
  definition,
  diagnostics,
  findRoot,
  hover,
  readFromDisk,
  references,
  refAt,
  symbols,
  type Pos,
} from "../src/language.ts";

const INDEX = `📄(paper: "Krakoa", id: @KRK) {
    📄(paper: "Agenți", file: "agents/")
    🧱(struct: "Poartă", id: @KRK_TYP_POARTA) {
        📌(set: "STATUS", value: "ÎNCHISĂ")
        📌(set: "DESTINATIE", type: "text")
    }
    🧠(concept: "Poarta din Sahara", id: @KRK_POARTA_SAHARA, type: @KRK_TYP_POARTA) {
        📌(set: "DESTINATIE", value: "Arakko")
    }
    🗂️(table: "Ture", id: @KRK_TAB_TURE) {
        🔹(key: @KRK_AGT_STORM, pas: "patrulare", unghi: "Vremea.")
    }
    🔓(asset: "Cerebro", id: @KRK_AST_CEREBRO) {
        🩺(type: "Utility", status: "READY") [ "Găsește mutanți." ]
    }
    📑(fragment: "Membru", id: @KRK_FRG_MEMBRU) {
        📥(param: "prag")
        ⚓️(condition: @INPUT ≈ @ARGS::@PRAG) {
            💬 { 📝[ "x" ] }
        }
    }
}
`;

const STORM = `👤(agent: "Storm", id: @KRK_AGT_STORM) {
    📝[ "Storm." ]
    📌(set: "ECHIPAMENT", value: @KRK_AST_CEREBRO)
    🔀(on: "INPUT") {
        ⚓️(condiție: @INPUT ~ "poart") {
            💬(to: @NIMENI) { 📝[ "x" ] }
        }
    }
}
`;

async function setup() {
  const root = mkdtempSync(join(tmpdir(), "genesis-lsp-"));
  mkdirSync(join(root, "agents"));
  writeFileSync(join(root, "index.kn"), INDEX);
  writeFileSync(join(root, "agents", "storm.kn"), STORM);
  const ws = await loadWorkspace(root);
  return {
    root,
    ws,
    index: join(root, "index.kn"),
    storm: join(root, "agents", "storm.kn"),
  };
}

/** Completarea la sfârșitul textului dat, adăugat pe un rând nou în fișier. */
function at(text: string, line: string): { text: string; pos: Pos } {
  const all = `${text}${line}`;
  const lines = all.split("\n");
  return {
    text: all,
    pos: { line: lines.length - 1, character: lines.at(-1)!.length },
  };
}

describe("editorul: limbajul KN-DSL", () => {
  it("rădăcina workspace-ului se găsește de la fișier în sus", async () => {
    const { root, storm } = await setup();
    assert.equal(findRoot(storm), root);
  });

  it("un habitat cu index.kn propriu ține tot de workspace-ul de deasupra", async () => {
    const { root } = await setup();
    const habitat = join(root, "habitats", "gala");
    mkdirSync(habitat, { recursive: true });
    writeFileSync(
      join(habitat, "index.kn"),
      `📄(paper: "Hellfire Gala", id: @KRK_GALA) {}\n`,
    );
    writeFileSync(
      join(habitat, "invitati.kn"),
      `🧠(concept: "Invitați", id: @KRK_INVITATI) {}\n`,
    );
    assert.equal(findRoot(join(habitat, "invitati.kn")), root);
    assert.equal(findRoot(join(habitat, "invitati.kn"), root), habitat);
  });

  it("diagnostice cu loc exact: legătura ruptă și aliasul, pe tokenul lor", async () => {
    const { ws, storm } = await setup();
    const d = diagnostics(ws, readFromDisk).filter((x) => x.file === storm);
    const broken = d.find((x) => x.message.includes("@NIMENI"))!;
    assert.equal(broken.severity, "error");
    const line = STORM.split("\n")[broken.range.start.line]!;
    assert.equal(
      line.slice(broken.range.start.character, broken.range.end.character),
      "@NIMENI",
    );
    const alias = d.find((x) => x.fix?.to === "condition")!;
    assert.equal(alias.severity, "hint");
    const aliasLine = STORM.split("\n")[alias.range.start.line]!;
    assert.equal(
      aliasLine.slice(alias.range.start.character, alias.range.end.character),
      "condiție",
    );
  });

  it("un cuvânt la început de rând → comanda cu emoji-ul ei", async () => {
    const { ws, storm } = await setup();
    const { text, pos } = at(STORM, "    wri");
    const items = complete(ws, text, pos, storm);
    const write = items.find((i) => i.insert.startsWith('🧬(op: "WRITE"'));
    assert.ok(write, JSON.stringify(items.map((i) => i.label)));
    assert.equal(write.kind, "command");
    assert.equal(write.from, 4);
    const chat = complete(
      ws,
      at(STORM, "    ➡️ spu").text,
      at(STORM, "    ➡️ spu").pos,
      storm,
    );
    assert.ok(chat.some((i) => i.insert.startsWith("💬")));
  });

  it("atributele vin în ordinea Convenției Krakoan, doar cele cu sens pentru felul ales", async () => {
    const { ws, storm } = await setup();
    const sorted = (line: string) =>
      complete(ws, ...args(at(STORM, line)), storm)
        .sort((a, b) => (a.sort ?? a.label).localeCompare(b.sort ?? b.label))
        .map((i) => i.label);
    const empty = sorted("👤(");
    assert.deepEqual(empty.slice(0, 5), [
      "agent",
      "template",
      "player",
      "actor",
      "id",
    ]);
    assert.equal(empty.filter((l) => l === "template").length, 1);
    const agent = sorted('👤(agent: "Kurt", ');
    assert.equal(agent[0], "id");
    for (const other of ["actor", "player", "template"])
      assert.ok(!agent.includes(other), other);
    assert.ok(agent.includes("model") && agent.includes("temperature"));
    const actor = sorted("👤(actor: @KRK_AGT_STORM, id: @X, ");
    assert.ok(!actor.includes("model"), JSON.stringify(actor));
    assert.equal(sorted("📌(target: @X, ")[0], "set");
  });

  it("convenția: quick fix pentru ordine și ➡️ de prisos", async () => {
    const { ws, storm } = await setup();
    const text = `${STORM}📌(target: @KRK_AGT_STORM, set: "A", value: 1)
⚓️(event: "X") {
    ➡️ 💬 { 📝[ "x" ] }
}
`;
    const ws2 = await loadWorkspace(ws.root, {
      overlay: new Map([[storm, text]]),
    });
    const d = diagnostics(ws2, () => text).filter((x) => x.file === storm);
    const order = d.find((x) => /stă primul/.test(x.message))!;
    assert.equal(order.severity, "hint");
    assert.equal(
      order.insert!.newText,
      'set: "A", target: @KRK_AGT_STORM, value: 1',
    );
    const arrow = d.find((x) => /pas și fără ➡️/.test(x.message))!;
    assert.equal(arrow.insert!.newText, "");
    assert.equal(arrow.insert!.title, "Scoate ➡️");
  });

  it("@ → id-urile reale; type: @ → doar tipurile 🧱", async () => {
    const { ws, storm } = await setup();
    const ids = complete(ws, ...args(at(STORM, "    ➡️ @KRK_")), storm);
    assert.ok(ids.some((i) => i.label === "KRK_POARTA_SAHARA"));
    assert.ok(ids.some((i) => i.label === "INPUT"));
    const types = complete(
      ws,
      ...args(at(STORM, '    🧠(concept: "x", type: @')),
      storm,
    );
    assert.deepEqual(
      types.map((i) => i.label),
      ["KRK_TYP_POARTA"],
    );
  });

  it("@X::@ → membrii, la orice adâncime (tabel → rând → coloană, obiect, fațetă)", async () => {
    const { ws, storm } = await setup();
    const labels = (line: string) =>
      complete(ws, ...args(at(STORM, line)), storm).map((i) => i.label);
    assert.deepEqual(labels('    ➡️ 📌(set: "A", value: @KRK_TAB_TURE::@'), [
      "KRK_AGT_STORM",
    ]);
    assert.deepEqual(
      labels('    ➡️ 📌(set: "A", value: @KRK_TAB_TURE::@KRK_AGT_STORM::@'),
      ["pas", "unghi"],
    );
    assert.ok(
      labels('    ➡️ 📌(set: "A", value: @KRK_POARTA_SAHARA::@').includes(
        "STATUS",
      ),
    );
    assert.ok(
      labels(
        '    ➡️ 📌(set: "A", value: @KRK_AST_CEREBRO::@UTILITY::@',
      ).includes("STATUS"),
    );
    // @SELF: agentul în care e cursorul; lanțul continuă prin referința din variabilă
    assert.ok(
      labels('    ➡️ 📌(set: "A", value: @SELF::@ECHIPAMENT::@').includes(
        "UTILITY",
      ),
    );
  });

  it("@ARGS::@ → parametrii fragmentului în care e cursorul", async () => {
    const { ws, index } = await setup();
    const lines = INDEX.split("\n");
    const row = lines.findIndex((l) => l.includes("@ARGS::@PRAG"));
    const prefix = lines[row]!.slice(0, lines[row]!.indexOf("@ARGS::@") + 8);
    const text = [...lines.slice(0, row), prefix].join("\n");
    const items = complete(
      ws,
      text,
      { line: row, character: prefix.length },
      index,
    );
    assert.deepEqual(
      items.map((i) => i.label),
      ["PRAG", "KEY"],
    );
  });

  it('în ( ) → atributele comenzii sau ale operației; după op: " → operațiile', async () => {
    const { ws, storm } = await setup();
    const keys = complete(
      ws,
      ...args(at(STORM, '    🧬(op: "WRITE", ')),
      storm,
    );
    assert.ok(keys.some((i) => i.label === "in"));
    assert.ok(!keys.some((i) => i.label === "op"), "op e deja scris");
    const ops = complete(ws, ...args(at(STORM, '    🧬(op: "')), storm);
    assert.deepEqual(
      ops.map((i) => i.label),
      ["RECALL", "WRITE", "CARVE"],
    );
    const types = complete(
      ws,
      ...args(at(STORM, '    📌(set: "X", type: "')),
      storm,
    );
    assert.ok(types.some((i) => i.label === "list"));
    const params = complete(
      ws,
      ...args(at(STORM, "    @KRK_FRG_MEMBRU(")),
      storm,
    );
    assert.deepEqual(
      params.map((i) => i.label),
      ["prag", "each", "for"],
    );
  });

  it("hover, definiție, referințe, simboluri", async () => {
    const { ws, root, storm, index } = await setup();
    const line = STORM.split("\n").findIndex((l) =>
      l.includes("@KRK_AST_CEREBRO"),
    );
    const character = STORM.split("\n")[line]!.indexOf("@KRK_AST_CEREBRO") + 3;
    const shown = hover(ws, STORM, { line, character }, storm)!;
    assert.match(shown, /Cerebro/);
    const def = definition(ws, STORM, { line, character }, storm)!;
    assert.equal(def.file, index);
    const declared = readFileSync(index, "utf8").split("\n");
    assert.match(declared[def.line - 1]!, /KRK_AST_CEREBRO/);
    const refs = references(ws, STORM, { line, character }, readFromDisk);
    assert.equal(refs.length, 2);
    assert.ok(refs.every((r) => r.file.startsWith(root)));
    // Outline ierarhic: tipul și conceptul stau în foaia Krakoa
    const outline = symbols(ws, index, readFileSync(index, "utf8"));
    assert.equal(outline.length, 1);
    assert.equal(outline[0]!.name, "Krakoa");
    const inside = outline[0]!.children;
    assert.ok(inside.some((s) => s.name === "Poartă" && s.kind === "struct"));
    assert.ok(inside.every((s) => s.line > outline[0]!.line));
    assert.ok(outline[0]!.endLine >= Math.max(...inside.map((s) => s.endLine)));
    // un emoji și o cheie au și ele explicație
    assert.match(
      hover(
        ws,
        '🧬(op: "WRITE", in: @HABITAT)',
        { line: 0, character: 1 },
        storm,
      )!,
      /operație/,
    );
    assert.match(
      hover(
        ws,
        '🧬(op: "WRITE", in: @HABITAT)',
        { line: 0, character: 17 },
        storm,
      )!,
      /habitat/,
    );
  });

  it("\\nume → un simbol greu de tastat (≈, ➡️, emoji-uri), oriunde pe rând", async () => {
    const { ws, storm } = await setup();
    const approx = complete(
      ws,
      ...args(at(STORM, "    ⚓️(condition: @INPUT \\appr")),
      storm,
    );
    assert.deepEqual(
      approx.map((i) => [i.label, i.insert, i.kind]),
      [["\\approx", "≈", "symbol"]],
    );
    assert.equal(approx[0]!.from, "    ⚓️(condition: @INPUT ".length);
    const chat = complete(ws, ...args(at(STORM, "    \\spu")), storm);
    assert.equal(chat[0]!.insert, "💬");
    // într-un șir, nu
    assert.deepEqual(
      complete(ws, ...args(at(STORM, '    📝[ "a \\apr')), storm),
      [],
    );
  });

  it("felurile completării: agent, tabel, tip, câmp, fațetă, parametru", async () => {
    const { ws, storm } = await setup();
    const kinds = (line: string) =>
      Object.fromEntries(
        complete(ws, ...args(at(STORM, line)), storm).map((i) => [
          i.label,
          i.kind,
        ]),
      );
    const ids = kinds("    ➡️ @KRK_");
    assert.equal(ids.KRK_AGT_STORM, "agent");
    assert.equal(ids.KRK_TAB_TURE, "table");
    assert.equal(ids.KRK_TYP_POARTA, "struct");
    assert.equal(ids.KRK_FRG_MEMBRU, "fragment");
    assert.equal(ids.KRK_POARTA_SAHARA, "concept");
    assert.equal(ids.INPUT, "reserved");
    const gear = kinds('    ➡️ 📌(set: "A", value: @KRK_AST_CEREBRO::@');
    assert.equal(gear.UTILITY, "facet");
    assert.equal(gear.ASSET, "attr");
    assert.equal(
      kinds('    ➡️ 📌(set: "A", value: @KRK_POARTA_SAHARA::@').STATUS,
      "field",
    );
    assert.equal(kinds("    @KRK_FRG_MEMBRU(").prag, "param");
    assert.equal(kinds('    🧬(op: "WRITE", ').in, "key");
  });

  it('🔗(type: " → tipurile din limbaj și cele folosite deja în workspace', async () => {
    const { ws, storm } = await setup();
    const text = `${STORM}    🔗(type: "Aliat") [ @KRK_AST_CEREBRO ]\n`;
    const ws2 = await loadWorkspace(ws.root, {
      overlay: new Map([[storm, text]]),
    });
    const line = '    🔗(type: "Al';
    const items = complete(ws2, ...args(at(text, line)), storm);
    const aliat = items.find((i) => i.label === "Aliat");
    assert.equal(aliat?.detail, "folosit de 1 ori");
    assert.ok(items.some((i) => i.label === "Inheritance"));
  });

  it("schemele din workspace: \\simbol, valori cu sens, hover, șablon", async () => {
    const { ws, storm } = await setup();
    const schema = `🧱(facet: "Abilitate", emoji: "🩺", symbol: "vital") {
    📝[ "O abilitate." ]
    📥(param: "status", doc: "Dacă se poate folosi acum.") {
        🔹(key: "READY", doc: "gata de folosit")
    }
    📥(param: "type")
    📥(data: "text", label: "Instrucțiune")
}
`;
    const text = `${STORM}${schema}🩺(status: "READY") [ "Glume." ]\n`;
    const ws2 = await loadWorkspace(ws.root, {
      overlay: new Map([[storm, text]]),
    });
    assert.deepEqual(
      ws2.issues.filter(
        (p) => p.severity === "error" && !p.message.includes("NIMENI"),
      ),
      [],
    );
    const sym = complete(ws2, ...args(at(text, "\\vit")), storm);
    assert.equal(sym[0]?.insert, "🩺");
    const values = complete(ws2, ...args(at(text, '🩺(status: "')), storm);
    assert.equal(
      values.find((v) => v.label === "READY")?.detail,
      "gata de folosit",
    );
    const keys = complete(ws2, ...args(at(text, "🩺(")), storm);
    assert.deepEqual(
      keys.map((k) => k.label).filter((k) => k === "status"),
      ["status"],
    );
    const word = complete(ws2, ...args(at(text, "abili")), storm);
    assert.equal(word[0]?.insert, '🩺 [ "${1}" ]');
    const lines = text.split("\n");
    const last = lines.length - 2;
    const onEmoji = hover(ws2, text, { line: last, character: 0 }, storm);
    assert.match(
      onEmoji ?? "",
      /\*\*Abilitate\*\* \(fațetă\) — schemă din workspace: O abilitate\./,
    );
    assert.match(
      onEmoji ?? "",
      /`status` \(any\): Dacă se poate folosi acum\. — READY/,
    );
    const onValue = hover(ws2, text, { line: last, character: 13 }, storm);
    assert.equal(onValue, "`READY`: gata de folosit");
    const onKey = hover(ws2, text, { line: last, character: 4 }, storm);
    assert.match(onKey ?? "", /Dacă se poate folosi acum/);
  });

  it("expresii: funcțiile și zarurile din workspace, @ROLL::@, @TURN", async () => {
    const { ws, storm } = await setup();
    const dice = `🧱(dice: "verificare", roll: "1d10") { 🎯(on: 10, then: "+1d10", label: "critic") }\n`;
    const text = `${STORM}${dice}`;
    const ws2 = await loadWorkspace(ws.root, {
      overlay: new Map([[storm, text]]),
    });
    const fns = complete(
      ws2,
      ...args(at(text, '📌(set: "A", value: @TURN + ver')),
      storm,
    );
    const v = fns.find((f) => f.label === "verificare");
    assert.equal(v?.kind, "function");
    assert.equal(v?.insert, "verificare()");
    assert.match(v?.detail ?? "", /🎲 1d10/);
    assert.ok(
      fns.some((f) => f.label === "roll" && f.insert === "roll(${1:notation})"),
    );
    // în argumentele unei funcții tot valoare e
    const inner = complete(
      ws2,
      ...args(at(text, '📌(set: "A", value: max(1, ro')),
      storm,
    );
    assert.ok(inner.some((f) => f.label === "roll"));
    // după o virgulă de nivelul comenzii: o cheie
    const key = complete(ws2, ...args(at(text, '📌(set: "A", ')), storm);
    assert.ok(key.some((k) => k.label === "value" && k.kind === "key"));
    const roll = complete(
      ws2,
      ...args(at(text, "⚓️(condition: @ROLL::@")),
      storm,
    );
    assert.deepEqual(
      roll.map((r) => r.label),
      ["TOTAL", "FACES", "NOTATION", "LABEL", "TEXT", "CRITIC"],
    );
    const ids = complete(ws2, ...args(at(text, "⚓️(condition: @TU")), storm);
    assert.ok(ids.some((i) => i.label === "TURN"));
  });

  it("moștenire: modelele întâi după Inheritance [ @, membrii moșteniți cu sursa", async () => {
    const { ws, storm } = await setup();
    const extra = `🔓(asset: "Santinelă", id: @KRK_T_SANTINELA, template: true) {
    📌(set: "HP", value: 12)
}
🔓(asset: "Santinela Alfa", id: @KRK_SANTINELA_1) {
    🔗(type: "Inheritance") [ @KRK_T_SANTINELA ]
}
`;
    const text = `${STORM}${extra}`;
    const ws2 = await loadWorkspace(ws.root, {
      overlay: new Map([[storm, text]]),
    });
    const ids = complete(
      ws2,
      ...args(at(text, '🔗(type: "Inheritance") [ @KRK')),
      storm,
    );
    const first = [...ids].sort((a, b) =>
      (a.sort ?? a.label).localeCompare(b.sort ?? b.label),
    )[0];
    assert.equal(first?.label, "KRK_T_SANTINELA");
    assert.match(first?.detail ?? "", /\(model\)/);
    const members = complete(
      ws2,
      ...args(at(text, "@KRK_SANTINELA_1::@")),
      storm,
    );
    assert.match(
      members.find((m) => m.label === "HP")?.detail ?? "",
      /câmp = 12 ← @KRK_T_SANTINELA/,
    );
  });

  it("refAt: segmentul de sub cursor dintr-un lanț", () => {
    const r = refAt("x @A::@B::@C y", 8)!;
    assert.deepEqual(r.segments, ["A", "B"]);
    assert.deepEqual(r.full, ["A", "B", "C"]);
  });

  it("::@ arată felul copiilor, și cu fișierul neterminat (ultima variantă bună)", async () => {
    const { ws, index } = await setup();
    const text = INDEX.replace(
      "    📑(fragment:",
      '    🗂️(table: "Gărzi") { 🔹(key: "KURT", tura: "noapte") }\n    📑(fragment:',
    );
    const good = new Map<string, string>();
    await loadWorkspace(ws.root, {
      overlay: new Map([[index, text]]),
      lastGood: good,
    });
    // o comandă neterminată: fișierul nu se parsează, dar @KRK rămâne cunoscut
    const typing = `${text}🧬(op: "RECALL", target: @KRK::@`;
    const ws2 = await loadWorkspace(ws.root, {
      overlay: new Map([[index, typing]]),
      lastGood: good,
    });
    const lines = typing.split("\n");
    const items = complete(
      ws2,
      typing,
      { line: lines.length - 1, character: lines.at(-1)!.length },
      index,
    );
    const by = (label: string) => items.find((i) => i.label === label);
    assert.equal(by("KRK_POARTA_SAHARA")?.kind, "concept");
    assert.equal(by("KRK_TAB_TURE")?.kind, "table");
    assert.equal(by("KRK_FRG_MEMBRU")?.kind, "fragment");
    assert.equal(by("GARZI")?.kind, "table");
    assert.match(by("GARZI")!.detail!, /Gărzi · copil, după titlu/);
  });

  it("Outline: o intrare cu titlul gol are totuși un nume", async () => {
    const { ws, index } = await setup();
    const text = `${INDEX}📄(paper: "", id: @KRK_GOL)\n`;
    const ws2 = await loadWorkspace(ws.root, {
      overlay: new Map([[index, text]]),
    });
    const names = symbols(ws2, index, text).map((s) => s.name);
    assert.ok(names.includes("KRK_GOL"), JSON.stringify(names));
    assert.ok(names.every(Boolean));
  });
});

function args(a: { text: string; pos: Pos }): [string, Pos] {
  return [a.text, a.pos];
}

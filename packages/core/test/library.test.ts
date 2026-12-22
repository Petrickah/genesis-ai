// Ce intră în prompt din fișa unui agent: fațete cu text propriu (șablon), corpul unei
// fațete, tabele ca liste și biblioteca agentului (programul lui).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  buildPrompt,
  loadWorkspace,
  MockProvider,
  Runtime,
} from "../src/index.ts";

const SCHEMA = `🧱(facet: "Atribuție", emoji: "🗡️", text: "{role} Motorul tău: {engine}. {data}") {
        📥(param: "engine", type: "text")
        📥(param: "role", type: "text")
        📥(data: "text")
    }`;

function workspace(cerebro: string, semantic = false): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-library-"));
  mkdirSync(join(dir, "agents"));
  writeFileSync(
    join(dir, "index.kn"),
    `📄(paper: "W", id: @W) {
    ${SCHEMA}
    🧠(concept: "Porțile", id: @KRK_CON_PORTI) {
        📝[ "Porțile Krakoa." ]
        🗂️(table: "Destinații", id: @KRK_TAB_DESTINATII) { 🔹(key: @Arakko, value: "Prin poarta roșie.") }
    }
    📄(paper: "Agenți", file: "agents/")
}
`,
  );
  writeFileSync(
    join(dir, "agents", "cerebro.kn"),
    `➡️ 📄(paper: "Cerebro", id: @KRK_PAP_CEREBRO${semantic ? ", semantic: true" : ""}) {
${cerebro}
}
`,
  );
  return dir;
}

const AGENT = `    ➡️ 👤(agent: "Cerebro", id: @KRK_AGT_CEREBRO) {
        🗡️(engine: "Amplificator", role: "Leagă mințile mutanților.") [ "Caută semnale." ] {
            🗂️(table: "Abilități", id: @KRK_TAB_ABILITATI) {
                🔹(key: @MindLink, value: "Leagă două minți.")
                🔹(key: @Scan, value: "Scanează planeta.")
            }
        }
        🔀(on: "INPUT") {
            ⚓️ {
                🧬(op: "RECALL", target: @KRK_CON_PORTI)
                🧬(op: "RECALL", target: @KRK_CON_LIMITE)
                💬(type: "Reply", to: @USER)
            }
        }
    }`;

const LIBRARY = `    🧠(concept: "Limite", id: @KRK_CON_LIMITE) { 📝[ "Nu citește mințile fără acord." ] }
    🗂️(table: "Frecvențe", id: @KRK_TAB_FRECVENTE) {
        🔹(key: @Alpha, value: "Prima bandă.")
    }`;

async function prompt(semantic = false, input = "salut", agent = AGENT) {
  const ws = await loadWorkspace(workspace(`${agent}\n${LIBRARY}`, semantic));
  assert.deepEqual(ws.problems, []);
  const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
  await rt.start();
  const r = await rt.input(ws.findAgent("Cerebro")!, input);
  const [system] = r.prompts[0]!.messages;
  return { ws, r, system: system!.content };
}

describe("fișa agentului în prompt", () => {
  it("o fațetă cu text: „{role} … {engine}. {data}”, fără legendă", async () => {
    const { system } = await prompt();
    assert.match(
      system,
      /\nLeagă mințile mutanților\. Motorul tău: Amplificator\. Caută semnale\.\n/,
    );
    assert.doesNotMatch(system, /Ce înseamnă fațetele/);
  });

  it("corpul fațetei intră sub ea; un tabel e o listă „Cheie: valoare”", async () => {
    const { system } = await prompt();
    assert.match(
      system,
      /\n {2}Știi tabelul „Abilități”: Mind Link: Leagă două minți\. Scan: Scanează planeta\.\n/,
    );
  });
});

describe("un concept își aduce tabelele", () => {
  it("în fațetă: conceptul, iar sub el tabelul lui; 🔑 dinăuntru nu devin domenii", async () => {
    const agent = AGENT.replace(
      /🗂️\(table: "Abilități"/,
      `🧠(concept: "Constrângeri", id: @KRK_CON_CONSTRANGERI) {
                🔑[ @MindLink, @Scan ]
                📝[ "Doar cu acord." ]
                🗂️(table: "Abilități"`,
    ).replace(/(Scanează planeta\."\)\n\s*\})/, "$1\n            }");
    const { system } = await prompt(false, "salut", agent);
    assert.match(
      system,
      /\n {2}Știi despre „Constrângeri”: Doar cu acord\.\n {4}Știi tabelul „Abilități”: Mind Link: Leagă două minți\. Scan: Scanează planeta\.\n/,
    );
    assert.doesNotMatch(system, /Domeniile tale: Mind Link/);
  });

  it("RECALL pe un concept aduce și tabelul din el", async () => {
    const { system } = await prompt();
    const data = system.slice(system.indexOf("Ce știi pentru mesajul acesta"));
    assert.match(
      data,
      /Porțile Krakoa\.[\s\S]*Destinații: Arakko: Prin poarta roșie\./,
    );
  });
});

describe("biblioteca agentului: un ➡️ 📄 cu un singur agent", () => {
  it("implicit intră în prompt cu agentul, iar RECALL-ul pe ea nu o mai repetă", async () => {
    const { ws, system } = await prompt();
    const lib = ws.libraryOf(ws.findAgent("Cerebro")!)!;
    assert.deepEqual(
      lib.entries.map((e) => e.id),
      ["KRK_CON_LIMITE", "KRK_TAB_FRECVENTE"],
    );
    assert.match(
      system,
      /Biblioteca ta \(Cerebro\):\nȘtii despre „Limite”: Nu citește mințile fără acord\.\nȘtii tabelul „Frecvențe”: Alpha: Prima bandă\./,
    );
    const data = system.slice(system.indexOf("Ce știi pentru mesajul acesta"));
    assert.match(data, /\n## Porțile\n/);
    assert.doesNotMatch(data, /## Limite/);
  });

  it("cu semantic: true, intră doar ce e despre mesaj", async () => {
    const { r, system } = await prompt(true, "Ce frecvențe ai?");
    assert.ok(
      r.trace.some((t) => /📚 biblioteca lui Cerebro, după sens/.test(t)),
    );
    assert.doesNotMatch(system, /Biblioteca ta/);
    assert.match(system, /\n## Frecvențe\nAlpha: Prima bandă\./);
  });

  it("un program cu doi agenți (o scenă) nu e biblioteca nimănui", async () => {
    const ws = await loadWorkspace(
      workspace(
        `${AGENT}\n    ➡️ 👤(agent: "Kurt", id: @KRK_AGT_KURT)\n${LIBRARY}`,
      ),
    );
    assert.equal(ws.libraryOf(ws.findAgent("Cerebro")!), undefined);
    const prompt = buildPrompt({
      ws,
      agent: ws.findAgent("Cerebro")!,
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "user" },
      context: [],
      state: {},
    });
    assert.doesNotMatch(prompt, /Biblioteca ta/);
  });
});

describe("prompt: false — date de execuție, nu cunoaștere", () => {
  const ROUTING = `🗂️(table: "Rutare", id: @KRK_TAB_RUTARE, prompt: false) {
                🔹(key: @KRK_AGT_CEREBRO, signal: "minte|semnal", reply: "Caută mutantul.")
            }`;

  async function run(recall: string) {
    const agent = AGENT.replace(
      /🗂️\(table: "Abilități"/,
      `🧠(concept: "Protocol", id: @KRK_CON_PROTOCOL) {
                📝[ "Cum lucrează Cerebro." ]
                ${ROUTING}
                🗂️(table: "Abilități"`,
    )
      .replace(/(Scanează planeta\."\)\n\s*\})/, "$1\n            }")
      .replace(
        '🧬(op: "RECALL", target: @KRK_CON_LIMITE)',
        `🧬(op: "RECALL", target: ${recall})`,
      );
    const { ws, system } = await prompt(false, "salut", agent);
    return { ws, system };
  }

  it("nu intră în fișă și nici cu conceptul care îl conține", async () => {
    const { system } = await run("@KRK_CON_PROTOCOL");
    assert.match(system, /Știi despre „Protocol”/);
    assert.doesNotMatch(system, /Rutare|minte\|semnal/);
  });

  it("un RECALL pe el îl aduce; mai multe coloane: o listă, cu numele agentului", async () => {
    const { system } = await run("@KRK_TAB_RUTARE");
    assert.match(
      system,
      /\n## Rutare\n- Cerebro: signal: minte\|semnal; reply: Caută mutantul\./,
    );
    assert.doesNotMatch(system, /KRK_AGT_CEREBRO/);
  });

  it("nu e în biblioteca agentului", async () => {
    const ws = await loadWorkspace(
      workspace(
        `${AGENT}\n${LIBRARY}\n    🧠(concept: "Intern", id: @KRK_CON_INTERN, prompt: false) { 📝[ "Doar pentru rutare." ] }`,
      ),
    );
    assert.deepEqual(
      ws.libraryOf(ws.findAgent("Cerebro")!)!.entries.map((e) => e.id),
      ["KRK_CON_LIMITE", "KRK_TAB_FRECVENTE"],
    );
  });
});

describe("➡️ în fața unei reguli", () => {
  it("➡️ 🔀(on: …) în corpul agentului: avertisment, fiindcă e un pas", async () => {
    const ws = await loadWorkspace(
      workspace(
        `${AGENT.replace('🔀(on: "INPUT")', '➡️ 🔀(on: "INPUT")')}\n${LIBRARY}`,
      ),
    );
    assert.deepEqual(
      ws.problems.map((p) => p.replace(/^[^:]+:\d+: /, "")),
      [
        '➡️ 🔀(on: "INPUT") e un pas, nu o regulă: fără ➡️, Cerebro reacționează la INPUT',
      ],
    );
  });

  it("📡 cu corp: avertisment, fiindcă 📡 emite, nu ascultă", async () => {
    const listener = `        📡(event: "ALARMA") { 💬(type: "Reply", to: @USER) { 📝[ "Alarmă la porți." ] } }
        🔀(on: "INPUT") {`;
    const ws = await loadWorkspace(
      workspace(
        `${AGENT.replace('        🔀(on: "INPUT") {', listener)}\n${LIBRARY}`,
      ),
    );
    assert.deepEqual(
      ws.problems.map((p) => p.replace(/^[^:]+:\d+: /, "")),
      [
        '📡(event: "ALARMA") emite evenimentul, iar corpul lui nu rulează niciodată; ca să-l asculți: 🔀(on: "ALARMA") { … } sau ⚓️(event: "ALARMA") { … }',
      ],
    );
    // fără corp, 📡 e un emit obișnuit
    const ok = await loadWorkspace(
      workspace(
        `${AGENT.replace('        🔀(on: "INPUT") {', '        ➡️ 📡(event: "ALARMA")\n        🔀(on: "INPUT") {')}\n${LIBRARY}`,
      ),
    );
    assert.deepEqual(ok.problems, []);
  });

  it("➡️ 🔀 fără ramură altfel în ceva chemat: sugestie, fiindcă ar tăcea", async () => {
    const protocol = (
      fallback: string,
    ) => `    🧠(concept: "Porți vii", id: @KRK_CON_PORTI_VII) {
        📥(param: "reply")
        ➡️ 🔀 {
            ⚓️(condition: @INPUT ~ "arakko") { 💬(type: "Reply", to: @USER) { 📝[ @ARGS::@REPLY ] } }
            ${fallback}
        }
    }
    ➡️ 👤(agent: "Cerebro", id: @KRK_AGT_CEREBRO) {
        🔀(on: "INPUT") {
            ⚓️(condition: @INPUT ~ "poart") { ➡️ @KRK_CON_PORTI_VII(reply: "Spune ce poartă.") }
            ⚓️ { 💬(type: "Reply", to: @USER) }
        }
    }`;
    const hints = async (fallback: string) =>
      (await loadWorkspace(workspace(protocol(fallback)))).issues
        .filter((i) => i.severity === "hint" && /🔀/.test(i.message))
        .map((i) => i.message);
    assert.deepEqual(await hints(""), [
      "➡️ 🔀 din „Porți vii” (chemat cu ➡️ @KRK_CON_PORTI_VII) n-are ramură altfel: dacă nicio condiție nu se potrivește, eșuează, iar ramura care l-a chemat nu mai încearcă alta; adaugă la final ⚓️ { … }",
    ]);
    assert.deepEqual(
      await hints(
        '⚓️ { 💬(type: "Reply", to: @USER) { 📝[ @ARGS::@REPLY ] } }',
      ),
      [],
    );
  });
});

describe("ce nu se vede nu se plătește și nu se explică", () => {
  it("un ≈ dintr-un `and` mereu fals nu se mai judecă", async () => {
    const agent = AGENT.replace(
      "⚓️ {",
      `⚓️(condition: ("" != "" and @INPUT ≈ "ceva mort") or @INPUT ≈ "o minte") { 💬(type: "Reply", to: @USER) }
            ⚓️ {`,
    );
    const { r } = await prompt(false, "salut", agent);
    assert.ok(
      r.trace.some((t) => /≈ triere .*: 1 condiție/.test(t)),
      r.trace.join("\n"),
    );
  });

  it("legenda explică doar fațetele care apar în text", async () => {
    // ⏳ are schemă, dar stă în metadatele (un bloc dinăuntru) unui concept adus cu RECALL,
    // pe care textul lui nu le arată
    const dir = workspace(`${AGENT}\n${LIBRARY}`);
    const index = join(dir, "index.kn");
    writeFileSync(
      index,
      readFileSync(index, "utf8").replace(
        '🧠(concept: "Porțile", id: @KRK_CON_PORTI) {',
        '🧱(facet: "Timp", emoji: "⏳") [ "Când s-a scris." ] { 📥(param: "zi", type: "text") }\n    🧠(concept: "Porțile", id: @KRK_CON_PORTI) { 🧠(concept: "Meta") { ⏳(zi: "2026-12-21") }',
      ),
    );
    const ws = await loadWorkspace(dir);
    assert.deepEqual(ws.problems, []);
    const system = buildPrompt({
      ws,
      agent: ws.findAgent("Cerebro")!,
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "user" },
      context: [ws.entities.get("KRK_CON_PORTI")!],
      state: {},
    });
    assert.match(system, /## Porțile\nPorțile Krakoa\./);
    assert.doesNotMatch(system, /Ce înseamnă fațetele|- Timp/);
  });
});

describe("🗂️(hide:): coloane doar pentru program", () => {
  const ROLES = `🗂️(table: "Atribuții", id: @KRK_TAB_ATRIBUTII, prompt: false, hide: "signal") {
        🔹(key: @KRK_AGT_CEREBRO, signal: "minte|semnal", meaning: "Cine caută?", reply: "Caută mutantul.")
    }`;

  it("coloana ascunsă nu intră în prompt; rutarea o citește în continuare", async () => {
    const agent = AGENT.replace(
      '🧬(op: "RECALL", target: @KRK_CON_LIMITE)',
      '🧬(op: "RECALL", target: @KRK_TAB_ATRIBUTII)',
    ).replace(
      "⚓️ {",
      `⚓️(condition: @INPUT ~ @KRK_TAB_ATRIBUTII::@KRK_AGT_CEREBRO::@SIGNAL) {
                🧬(op: "RECALL", target: @KRK_TAB_ATRIBUTII)
                💬(type: "Reply", to: @USER)
            }
            ⚓️ {`,
    );
    const ws = await loadWorkspace(
      workspace(`${agent}\n${LIBRARY}\n    ${ROLES}`),
    );
    assert.deepEqual(ws.problems, []);
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.start();
    const r = await rt.input(ws.findAgent("Cerebro")!, "un semnal ciudat");
    assert.match(r.trace.join("\n"), /ramura 1\/2/);
    const system = r.prompts[0]!.messages[0]!.content;
    assert.match(
      system,
      /\n## Atribuții\n- Cerebro: meaning: Cine caută\?; reply: Caută mutantul\./,
    );
    assert.doesNotMatch(system, /signal|minte\|semnal/);
  });

  it("o coloană ascunsă care nu există: avertisment", async () => {
    const ws = await loadWorkspace(
      workspace(
        `${AGENT}\n${LIBRARY}\n    ${ROLES.replace('hide: "signal"', 'hide: "signl"')}`,
      ),
    );
    assert.deepEqual(
      ws.problems.map((p) => p.replace(/^[^:]+:\d+: /, "")),
      ["hide: «signl» nu e o coloană a tabelului „Atribuții”"],
    );
  });
});

describe("ce scrie pe program intră cu programul", () => {
  it("🔑 și 📝 de pe ➡️ 📄, sub bibliotecă; cheile agentului nu se repetă", async () => {
    const agent = AGENT.replace(
      "🗡️(engine:",
      "🔑[ @MindLink ]\n        🗡️(engine:",
    );
    const ws = await loadWorkspace(
      workspace(
        `    📌(set: "PORNIT", value: true)
    🔑[ @MindLink, @Cerebro ]
    📝(type: "Logic") [ "Amplifică mințile, nu le citește fără acord." ]
${agent}
${LIBRARY}`,
      ),
    );
    assert.deepEqual(ws.problems, []);
    const system = buildPrompt({
      ws,
      agent: ws.findAgent("Cerebro")!,
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "user" },
      context: [],
      state: {},
    });
    assert.match(
      system,
      /Biblioteca ta \(Cerebro\):\nDomeniile tale: Cerebro\.\nLogic: Amplifică mințile, nu le citește fără acord\.\nȘtii despre „Limite”/,
    );
    assert.doesNotMatch(system, /PORNIT/);
  });
});

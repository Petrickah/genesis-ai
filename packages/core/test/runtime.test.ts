import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { parse, print, type Command } from "@genesis/kn-dsl";
import {
  buildPrompt,
  INTERNAL_NAMES,
  OWN_VOICE,
  frontmatterToEntry,
  indexNote,
  linkKnFile,
  listSessions,
  loadSession,
  loadWorkspace,
  saveSession,
  sessionFile,
  sessionFileName,
  summarizeSession,
  alignVerses,
  compileRequest,
  compileSession,
  parseSceneSpec,
  sceneSource,
  selectThread,
  type Beat,
  writeScene,
  type CompletionRequest,
  MockProvider,
  parseFrontmatter,
  Runtime,
  parseVerses,
  voiceLines,
  withIdOnly,
  type RunResult,
  type SceneData,
} from "../src/index.ts";

// Workspace-ul de exemple din specificație
const EXAMPLES = fileURLToPath(
  new URL("../../../docs/examples", import.meta.url),
);

const runtime = async (root = EXAMPLES) => {
  const ws = await loadWorkspace(root);
  return {
    ws,
    rt: new Runtime(ws, { llm: new MockProvider(), defaultModel: "test" }),
  };
};

/** O copie a exemplelor, pentru testele care scriu fișiere. */
const copyExamples = () => {
  const dir = mkdtempSync(join(tmpdir(), "genesis-"));
  cpSync(EXAMPLES, dir, { recursive: true });
  return dir;
};

describe("workspace", () => {
  it("se încarcă din index.kn, urmând legăturile file:", async () => {
    const { ws } = await runtime();
    assert.deepEqual(ws.problems, []);
    assert.deepEqual(
      [...ws.agents.values()].map((a) => a.name),
      [
        "Anran",
        "Cypher",
        "Wuyang",
        "Deadpool",
        "Rob",
        "Receptionist",
        "Code Monkey",
        "Professor X",
        "Stepford Cuckoos",
        "Magneto",
        "Ambassador",
        "My Team",
        "Enemy D.Va",
        "Kitsune",
      ],
    );
    assert.deepEqual([...ws.habitats.keys()], ["HAB_MUTANTS"]);
    // fișierele .md legate sunt conținutul intrărilor
    const krakoa = ws.entities.get("KRK_CON_KRAKOA");
    assert.match(krakoa?.content ?? "", /^# Krakoa/);
    assert.doesNotMatch(krakoa?.content ?? "", /^---/);
  });

  it("habitatul își are intrările și glosarul din 🔑", async () => {
    const { ws } = await runtime();
    const mutants = ws.findHabitat("mutants")!;
    assert.deepEqual(
      mutants.entries.map((e) => e.id),
      ["KRK_CON_KRAKOA", "KRK_FRG_HOX01"],
    );
    assert.deepEqual(mutants.glossary.match("Ce e insula vie?"), [
      "KRK_CON_KRAKOA",
    ]);
    assert.deepEqual(mutants.glossary.match("conspect din House of X"), [
      "KRK_FRG_HOX01",
    ]);
  });

  it("raportează legăturile stricate fără să se oprească", async () => {
    const dir = copyExamples();
    writeFileSync(
      join(dir, "index.kn"),
      `📄(paper: "W") {\n    📄(file: "lipsa.kn")\n    📄(file: "agents/")\n}\n`,
    );
    const { ws } = await loadWorkspace(dir).then((ws) => ({ ws }));
    assert.equal(ws.problems.length, 1);
    assert.match(ws.problems[0]!, /lipsa\.kn" nu există/);
    assert.ok(ws.findAgent("cypher"));
  });

  it("un fișier importat din două locuri se încarcă o singură dată", async () => {
    const dir = copyExamples();
    // dosarul agents/ îl importă deja; Cypher îl importă încă o dată
    const file = join(dir, "agents/cypher.kn");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        /\{\n/,
        '{\n    🔗(type: "Reference", file: "anran.kn")\n',
      ),
    );
    const ws = await loadWorkspace(dir);
    assert.deepEqual(ws.problems, [
      "agents/anran.kn e importat de două ori: din index.kn:13 (dosarul „agents/”) și din agents/cypher.kn:14; contează doar primul",
    ]);
    assert.ok(ws.findAgent("anran"));
  });

  it("găsește fișierele nelegate", async () => {
    const dir = copyExamples();
    writeFileSync(join(dir, "habitats/mutants/notes/portal.md"), "# Porți\n");
    mkdirSync(join(dir, "archive"));
    writeFileSync(join(dir, "archive/vechi.md"), "# Doar referință\n");
    const { ws } = await runtime(dir);
    assert.deepEqual(
      (await ws.unlinkedFiles()).map((f) => ws.rel(f)),
      ["habitats/mutants/notes/portal.md"],
    );
  });
});

describe("runtime: Cypher în consolă", () => {
  const ask = async (input: string) => {
    const { ws, rt } = await runtime();
    rt.habitat = "HAB_MUTANTS"; // ca /habitat mutants în consolă
    return rt.input(ws.findAgent("cypher")!, input);
  };

  it("🔀 alege ramura care recunoaște ceva din habitatul activ", async () => {
    const r = await ask("Ce este insula vie?");
    assert.equal(r.status, "success");
    assert.match(r.trace[0]!, /ramura 2\/3 \(@INPUT has @HABITAT\)/);
    assert.match(r.messages[0]!.text, /Instrucțiune: Răspunde folosind/);
    assert.match(r.messages[0]!.text, /Context: 1 element/);
    assert.equal(r.messages[0]!.to, "utilizator");
  });

  it("RECALL pe glosar aduce toate intrările menționate", async () => {
    const r = await ask("Ce e insula vie și ce spune conspectul House of X?");
    assert.ok(
      r.trace.some((t) =>
        t.includes("în context: @KRK_CON_KRAKOA, @KRK_FRG_HOX01"),
      ),
    );
    const system = r.prompts[0]!.messages[0]!.content;
    const known = system.slice(system.indexOf("Ce știi pentru mesajul acesta"));
    // o secțiune pe intrare, cu titlul ei (nu id-ul), apoi textul: întâi KN, apoi .md
    assert.deepEqual(
      [...known.matchAll(/^## (.+)$/gm)].map((m) => m[1]),
      ["Krakoa", "House of X #1 — conspect"],
    );
    assert.match(known, /## Krakoa\n[^#]*insulă-mutant vie/); // conținutul .md
    assert.doesNotMatch(known, /KRK_CON_KRAKOA/);
  });

  it("fără habitat activ, @HABITAT nu se potrivește", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.input(ws.findAgent("cypher")!, "Ce este insula vie?");
    assert.match(r.trace[0]!, /ramura 3\/3 \(altfel\)/);
  });

  it("ramura de traducere (~)", async () => {
    const r = await ask("tradu: hello");
    assert.match(r.messages[0]!.text, /Instrucțiune: Tradu în română/);
  });

  it("ancora fără condiție e „altfel”", async () => {
    const r = await ask("salut");
    assert.match(r.trace[0]!, /ramura 3\/3 \(altfel\)/);
    assert.equal(r.prompts[0]!.agent, "Cypher");
  });

  it("păstrează conversația", async () => {
    const { ws, rt } = await runtime();
    const cypher = ws.findAgent("cypher")!;
    await rt.input(cypher, "salut");
    const r = await rt.input(cypher, "și acum?");
    assert.deepEqual(
      r.prompts[0]!.messages.map((m) => m.role),
      ["system", "user", "assistant", "user"],
    );
  });

  it("un agent fără reguli INPUT răspunde direct", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.input(ws.findAgent("wuyang")!, "ce faci?");
    assert.equal(r.messages.length, 1);
    assert.equal(r.messages[0]!.generated, true);
  });
});

describe("evenimente între agenți: Deadpool ascultă", () => {
  const dataOf = (r: RunResult, i: number) =>
    JSON.parse(r.prompts[i]!.messages[0]!.content.split("Date:\n")[1]!) as {
      state: Record<string, unknown>;
      event?: Record<string, unknown>;
    };

  it("după răspunsul lui Cypher vine gluma lui Deadpool (REPLY)", async () => {
    const { ws, rt } = await runtime();
    rt.habitat = "HAB_MUTANTS";
    const r = await rt.input(ws.findAgent("cypher")!, "Ce este insula vie?");
    assert.deepEqual(
      r.messages.map((m) => `${m.from}${m.type ? ` (${m.type})` : ""}`),
      ["Cypher (Reply)", "Deadpool (Heckle)"],
    );
    const event = dataOf(r, 1).event!;
    assert.equal(event.name, "REPLY");
    assert.equal(event.from, "Cypher");
    assert.equal(event.text, r.messages[0]!.text);
    assert.equal(event.input, "Ce este insula vie?");
    assert.equal(
      r.prompts[1]!.messages.at(-1)!.content,
      "(Eveniment: REPLY; utilizatorul i-a scris lui Cypher: „Ce este insula vie?”.) Scrie mesajul.",
    );
    // REPLY nu e un moment al scenei
    assert.ok(!r.beats.some((b) => b.kind === "event"));
  });

  it("gluma lui Deadpool nu pornește o buclă", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.input(ws.findAgent("cypher")!, "salut");
    assert.equal(r.messages.length, 2);
    assert.equal(r.messages.filter((m) => m.from === "Deadpool").length, 1);
  });

  it("musicalul lui Cypher nu e un Reply: Deadpool tace", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.run(ws.entities.get("CORP_PAP_OFFICE")!);
    assert.ok(!r.messages.some((m) => m.from === "Deadpool"));
  });

  it("o jignire îl rănește, factorul de vindecare îl reface, apoi răspunde", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.input(
      ws.findAgent("deadpool")!,
      "Ești cel mai plictisitor mercenar.",
    );
    assert.equal(r.messages.length, 1);
    assert.ok(r.trace.some((t) => t.includes("🧬 REGENERATE")));
    assert.deepEqual(
      r.beats
        .filter((b) => b.kind === "state")
        .map((b) => `${b.key}=${String(b.value)}`),
      ["STATUS=DAMAGED", "HEALED=true", "STATUS=OK"],
    );
    assert.equal(dataOf(r, 0).state.HEALED, true);
    assert.match(r.messages[0]!.text, /factorul de vindecare/);
  });

  it("un mesaj obișnuit primește răspunsul simplu", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.input(ws.findAgent("deadpool")!, "Salut, Wade!");
    assert.equal(r.messages.length, 1);
    assert.ok(!r.trace.some((t) => t.includes("REGENERATE")));
  });

  it("📡 își trimite atributele ca @EVENT::@CHEIE", async () => {
    const dir = copyExamples();
    writeFileSync(
      join(dir, "scenes/echo.kn"),
      `➡️ 📄(paper: "Echo", id: @T_PAP_ECHO) {
    ➡️ 👤(agent: "Ping", id: @T_AGT_PING) {
        ➡️ 📡(event: "PING", target: @T_AGT_PONG, note: "salut")
    }
    👤(agent: "Pong", id: @T_AGT_PONG) {
        ⚓️(event: "PING", condition: @EVENT::@TARGET == @SELF) {
            ➡️ 📌(set: "HEARD", value: @EVENT::@NOTE)
        }
    }
}
`,
    );
    const { ws, rt } = await runtime(dir);
    assert.deepEqual(ws.problems, []);
    await rt.run(ws.entities.get("T_PAP_ECHO")!);
    assert.equal(rt.stateOf("T_AGT_PONG").HEARD, "salut");
  });
});

describe("cui îi ajunge un mesaj, fără arbitru", () => {
  it("consola: @nume și „Nume, ...” trimit doar acel mesaj altui agent", async () => {
    const { ws } = await runtime();
    assert.deepEqual(
      ((a) => a && { agent: a.agent.name, text: a.text })(
        ws.addressed("@deadpool ești urât"),
      ),
      { agent: "Deadpool", text: "ești urât" },
    );
    assert.equal(ws.addressed("Deadpool, ce faci?")?.agent.name, "Deadpool");
    assert.equal(
      ws.addressed("Deadpool, ce faci?")?.text,
      "Deadpool, ce faci?",
    );
    assert.equal(ws.addressed("wuyang: e cald?")?.agent.name, "Wuyang");
    assert.equal(ws.addressed("Salut, ce faci?"), undefined);
    assert.equal(ws.addressed("@nimeni salut"), undefined);
  });

  it("consola: salutul dinaintea numelui și vocativul de la final adresează", async () => {
    const { ws } = await runtime();
    const to = (line: string) => ws.addressed(line)?.agent.name;
    assert.equal(to("Hei Deadpool, ce faci?"), "Deadpool");
    assert.equal(to("Salut, Deadpool! Ce faci?"), "Deadpool");
    assert.equal(to("Hey Deadpool știai că e luni?"), "Deadpool");
    assert.equal(to("Ce zici de asta, Deadpool?"), "Deadpool");
    assert.equal(
      ws.addressed("Ce zici, Deadpool?")?.text,
      "Ce zici, Deadpool?",
    );
    // un nume în mijlocul propoziției e o menționare
    assert.equal(to("Deadpool a găsit un bug"), undefined);
    assert.equal(to("Am vorbit cu Deadpool, apoi am plecat acasă"), undefined);
    assert.equal(to("Hei, ce faci?"), undefined);
  });

  it("scris lui Cypher, dar despre Deadpool: Deadpool răspunde ca destinatar", async () => {
    const { ws, rt } = await runtime();
    const text = "Cypher, urâtul ăla de Deadpool iar face prostii?";
    const r = await rt.input(ws.findAgent("cypher")!, text);
    assert.deepEqual(
      r.messages.map((m) => `${m.from} (${m.type})`),
      ["Cypher (Reply)", "Deadpool (Reply)"],
    );
    assert.ok(r.trace.some((t) => t.includes("🧬 REGENERATE")));
    const data = JSON.parse(
      r.prompts[1]!.messages[0]!.content.split("Date:\n")[1]!,
    ) as { event: Record<string, unknown> };
    assert.equal(data.event.addressee, "Cypher");
    assert.equal(data.event.input, text);
  });

  it("pomenit fără jignire: răspunde, fără să fie rănit", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.input(ws.findAgent("cypher")!, "Ce mai face Deadpool?");
    assert.deepEqual(
      r.messages.map((m) => `${m.from} (${m.type})`),
      ["Cypher (Reply)", "Deadpool (Reply)"],
    );
    assert.ok(!r.trace.some((t) => t.includes("REGENERATE")));
    assert.match(r.prompts[1]!.messages[0]!.content, /vorbea despre tine/);
  });

  it("scris direct lui Deadpool: un singur răspuns, nu și reacția la REPLY", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.input(ws.findAgent("deadpool")!, "Deadpool, ești urât!");
    assert.deepEqual(
      r.messages.map((m) => m.from),
      ["Deadpool"],
    );
  });
});

describe("un personaj, mai multe nume, roluri în alte scene", () => {
  it("alias-urile: același agent, în consolă și în glosar", async () => {
    const { ws } = await runtime();
    const deadpool = ws.findAgent("deadpool")!;
    assert.deepEqual(deadpool.aliases, ["Wade Wilson", "Wade"]);
    assert.equal(ws.findAgent("wade"), deadpool);
    assert.equal(ws.findAgent("Wade Wilson"), deadpool);
    assert.equal(ws.addressed("Wade, ce faci?")?.agent, deadpool);
    assert.equal(ws.addressed("@wade ce faci?")?.agent, deadpool);
    assert.ok(
      ws.glossary.match("l-am văzut pe Wade").includes("NEX_AGT_DEADPOOL"),
    );
  });

  it("👤(actor: @ID) e un rol, nu un agent nou: reguli, stare și fragmente", async () => {
    const { ws, rt } = await runtime();
    const deadpool = ws.findAgent("deadpool")!;
    assert.equal(ws.rolesOf(deadpool).length, 1);
    assert.equal(rt.stateOf("NEX_AGT_DEADPOOL").GRILL_TEMPERATURE, 60);
    assert.equal(rt.stateOf("NEX_AGT_DEADPOOL").STATUS, "OK"); // din fișa lui
    assert.ok(ws.findAgent("wuyang")!.events(ws).includes("COOLING_REQUESTED"));
    assert.equal(ws.speakerOf("NEX_FRG_GRILL"), deadpool);
  });

  it("un actor care nu e agent e o problemă de încărcare", async () => {
    const dir = copyExamples();
    writeFileSync(
      join(dir, "scenes/ghost.kn"),
      `📄(paper: "Ghost", id: @T_PAP_GHOST) {
    👤(actor: @T_AGT_NOBODY) {
        ⚓️(event: "X") {
            ➡️ 📌(set: "Y", value: true)
        }
    }
}
`,
    );
    const { ws } = await runtime(dir);
    assert.ok(ws.problems.some((p) => p.includes("@T_AGT_NOBODY")));
  });

  it("vorbind cu Anran despre evantaie, Kernel Grill pornește singur a doua oară", async () => {
    const { ws, rt } = await runtime();
    const anran = ws.findAgent("anran")!;
    const first = await rt.input(anran, "Ce frumoase sunt evantaiele tale!");
    assert.deepEqual(
      first.messages.map((m) => `${m.from} (${m.type})`),
      ["Anran (Reply)", "Deadpool (Aside)"],
    );
    assert.equal(rt.stateOf("NEX_PAP_BBQ").STAGE, "NOTICED");

    const second = await rt.input(anran, "Unde ții evantaiele Zhuque?");
    assert.deepEqual(
      second.messages.map((m) => m.from),
      ["Anran", "Wuyang", "Anran", "Deadpool"],
    );
    assert.ok(second.trace.some((t) => t.includes("🧬 STEAL")));
    assert.equal(rt.stateOf("NEX_PAP_BBQ").STAGE, "PLAYED");
    assert.equal(rt.stateOf("NEX_AGT_DEADPOOL").GRILL_TEMPERATURE, 95);
    assert.ok(
      rt.journal.some(
        (j) =>
          j.where === "The Great Kernel Grill Disaster" &&
          j.text.startsWith("Anran → Deadpool (Outrage)"),
      ),
    );

    // procesorul e fierbinte: următorul răspuns despre evantaie o aduce pe Wuyang
    const third = await rt.input(anran, "Wade ți-a luat evantaiele?");
    assert.ok(third.messages.some((m) => m.type === "Intervention"));
    assert.equal(rt.stateOf("NEX_AGT_DEADPOOL").GRILL_TEMPERATURE, 40);
    // și scena nu se mai repetă
    assert.ok(!third.trace.some((t) => t.includes("STEAL")));
  });

  it("a vorbi cu altcineva despre evantaie nu pornește scena", async () => {
    const { ws, rt } = await runtime();
    await rt.input(
      ws.findAgent("cypher")!,
      "Ce știi despre evantaiele Zhuque?",
    );
    assert.equal(rt.stateOf("NEX_PAP_BBQ").STAGE, "QUIET");
  });
});

describe("sesiuni salvate în sessions/", () => {
  it("numele fișierului: din numele dat sau din dată", () => {
    const now = new Date(2026, 11, 16, 9, 5);
    assert.equal(
      sessionFileName("Evantaiele lui Anran!", now),
      "evantaiele-lui-anran.kn",
    );
    assert.equal(sessionFileName(undefined, now), "2026-12-16_0905.kn");
  });

  it("o sesiune cu numele din dată se găsește după numele din listă", async () => {
    const dir = copyExamples();
    const { ws, rt } = await runtime(dir);
    await rt.input(ws.findAgent("anran")!, "salut");
    const file = await saveSession(
      ws,
      rt,
      {},
      undefined,
      new Date(2026, 11, 16, 9, 5),
    );
    assert.deepEqual(await listSessions(ws), ["2026-12-16_0905"]);
    assert.equal(sessionFile(ws, "2026-12-16_0905"), file);
    // aceeași dată, fără nume: alt fișier, nu îl suprascrie pe primul
    const again = await saveSession(
      ws,
      rt,
      {},
      undefined,
      new Date(2026, 11, 16, 9, 5),
    );
    assert.notEqual(again, file);
    // cu numele ei, sesiunea se salvează tot acolo
    assert.equal(await saveSession(ws, rt, {}, "2026-12-16_0905"), file);
  });

  it("salvează și reia: stare, jurnal, conversații; povestea continuă", async () => {
    const dir = copyExamples();
    const first = await runtime(dir);
    const anran = first.ws.findAgent("anran")!;
    await first.rt.input(anran, "Ce frumoase sunt evantaiele tale!");
    await first.rt.input(anran, "Unde ții evantaiele Zhuque?");
    const file = await saveSession(
      first.ws,
      first.rt,
      { habitat: "HAB_MUTANTS", agent: anran.key },
      "Evantaiele lui Anran",
    );
    assert.equal(file, join(dir, "sessions/evantaiele-lui-anran.kn"));
    assert.deepEqual(await listSessions(first.ws), ["evantaiele-lui-anran"]);

    // fișierul e KN canonic, generat de printer, și nu se încarcă din index.kn
    const text = readFileSync(file, "utf8");
    assert.equal(print(parse(text, file)), text);
    assert.match(
      text,
      /📌\(set: "GRILL_TEMPERATURE", target: @NEX_AGT_DEADPOOL, value: 95\)/,
    );
    assert.match(
      text,
      /📌\(set: "STAGE", target: @NEX_PAP_BBQ, value: "PLAYED"\)/,
    );
    assert.doesNotMatch(text, /set: "PSYCHOLOGICAL_BUFFER"/); // neschimbat
    assert.ok(
      !(await first.ws.unlinkedFiles()).some((f) => f.includes("sessions")),
    );

    // o sesiune nouă (alt proces): workspace proaspăt, apoi /session load
    const second = await runtime(dir);
    const restored = await loadSession(
      second.ws,
      second.rt,
      sessionFile(second.ws, "evantaiele-lui-anran"),
    );
    assert.deepEqual(restored.problems, []);
    assert.equal(restored.habitat, "HAB_MUTANTS");
    assert.equal(restored.agent, "NEX_AGT_ANRAN");
    assert.equal(second.rt.stateOf("NEX_PAP_BBQ").STAGE, "PLAYED");
    assert.equal(second.rt.stateOf("NEX_AGT_DEADPOOL").GRILL_TEMPERATURE, 95);
    assert.equal(second.rt.stateOf("NEX_AGT_DEADPOOL").STATUS, "OK");
    assert.deepEqual(second.rt.journal, first.rt.journal);
    const anran2 = second.ws.findAgent("anran")!;
    assert.deepEqual(anran2.history, anran.history);

    // povestea continuă: procesorul e încă fierbinte, Wuyang intervine
    const next = await second.rt.input(anran2, "Wade ți-a luat evantaiele?");
    assert.ok(next.messages.some((m) => m.type === "Intervention"));
    assert.equal(second.rt.stateOf("NEX_AGT_DEADPOOL").GRILL_TEMPERATURE, 40);
    // jurnalul vechi ajunge la agenți
    const data = next.prompts.find((p) => p.agent === "Wuyang")!.messages[0]!
      .content;
    assert.match(
      data,
      /Anran → Deadpool \(Outrage\): Wade! Evantaiele mele nu sunt de grătar!/,
    );
  });

  it("amintiri: conversația din capitolul curent nu se repetă în Date.memory (e deja în mesaje)", async () => {
    const { rt, ws } = await runtime(copyExamples());
    const wuyang = ws.findAgent("wuyang")!;
    await rt.input(wuyang, "Ce face grătarul?");
    const r = await rt.input(wuyang, "Și grătarul mai e cald?");
    const [system, ...rest] = r.prompts[0]!.messages;
    assert.doesNotMatch(
      system!.content,
      /utilizator → Wuyang: Ce face grătarul\?/,
    );
    assert.ok(rest.some((m) => m.content === "Ce face grătarul?"));
  });

  it("amintiri: într-o sesiune reluată, agenții de față recunosc ce pomenești", async () => {
    const dir = copyExamples();
    const first = await runtime(dir);
    const anran = first.ws.findAgent("anran")!;
    await first.rt.input(anran, "Ce frumoase sunt evantaiele tale!");
    await first.rt.input(anran, "Unde ții evantaiele Zhuque?");
    await saveSession(first.ws, first.rt, {}, "gratar");

    const second = await runtime(dir);
    await loadSession(second.ws, second.rt, sessionFile(second.ws, "gratar"));
    // Wuyang n-are reguli pentru consolă (deci nici RECALL @JOURNAL), dar își amintește
    const r = await second.rt.input(
      second.ws.findAgent("wuyang")!,
      "Mai e cald procesorul după grătar?",
    );
    const prompt = r.prompts[0]!.messages[0]!.content;
    // jurnalul vine implicit (ultimele intrări), amintirile aduc restul, fără repetări
    assert.match(
      prompt,
      /Ce s-a întâmplat înainte știi din Date\.journal, Date\.memory/,
    );
    const data = JSON.parse(prompt.split("Date:\n")[1]!) as {
      memory: string[];
      journal: string[];
    };
    const memory = data.memory;
    assert.ok(!memory.some((m) => data.journal.includes(m)));
    assert.ok(
      [...data.journal, ...memory].includes(
        "[The Great Kernel Grill Disaster] Wuyang → Deadpool (Return): Wade, procesorul are 95 de grade! Rozmarinul e în kernel!",
      ),
    );
    assert.ok(memory.length <= 8);
    // mesajul curent nu e o amintire
    assert.ok(!memory.some((m) => m.includes("Mai e cald procesorul")));

    // Cypher n-a fost de față: nu-și amintește nimic
    const c = await second.rt.input(
      second.ws.findAgent("cypher")!,
      "Ce s-a întâmplat la grătar?",
    );
    assert.doesNotMatch(c.prompts[0]!.messages[0]!.content, /"memory"/);
  });

  it("amintirile: relevanța, nu vechimea; ce a trăit agentul înaintea zvonurilor", async () => {
    const { ws, rt } = await runtime();
    const anran = ws.findAgent("anran")!;
    await rt.input(anran, "Ce frumoase sunt evantaiele tale!");
    await rt.input(anran, "Unde ții evantaiele Zhuque?"); // scena pornește
    // multe replici recente ale lui Deadpool, fără legătură cu evantaiele
    for (let i = 0; i < 10; i++)
      await rt.input(ws.findAgent("deadpool")!, `Wade, spune gluma ${i}`);
    const r = await rt.input(anran, "Ți-a dat Wade înapoi evantaiele?");
    const memory = (
      JSON.parse(r.prompts[0]!.messages[0]!.content.split("Date:\n")[1]!) as {
        memory: string[];
      }
    ).memory;
    // furtul e acolo, deși e mai vechi decât glumele
    assert.ok(
      memory.includes(
        "[The Great Kernel Grill Disaster] Anran → Deadpool (Outrage): Wade! Evantaiele mele nu sunt de grătar!",
      ),
    );
    assert.ok(!memory.some((m) => m.includes("gluma")));
    // conversația cu Anran din capitolul ăsta e deja în mesaje, nu se repetă ca amintire
    assert.ok(!memory.some((m) => m.includes("Ce frumoase sunt evantaiele")));
    assert.ok(
      r.prompts[0]!.messages.some(
        (m) => m.content === "Ce frumoase sunt evantaiele tale!",
      ),
    );
    // în ordine cronologică: momentele scenei, în ordinea în care s-au petrecut
    const scene = memory.filter((m) => m.startsWith("[The Great Kernel"));
    assert.deepEqual(
      scene,
      [...scene].sort(
        (a, b) =>
          rt.journal.findIndex((j) => a.endsWith(j.text)) -
          rt.journal.findIndex((j) => b.endsWith(j.text)),
      ),
    );
  });

  it("identitatea spune și alias-urile", async () => {
    const { ws } = await runtime();
    const prompt = buildPrompt({
      ws,
      agent: ws.findAgent("deadpool")!,
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "user" },
      context: [],
      state: {},
    });
    assert.match(
      prompt,
      /^Ești Deadpool\.\nȚi se mai spune: Wade Wilson, Wade\./,
    );
  });

  it("fără o temă recunoscută în mesaj, nicio amintire", async () => {
    const { ws, rt } = await runtime();
    const anran = ws.findAgent("anran")!;
    await rt.input(anran, "Ce frumoase sunt evantaiele tale!");
    const r = await rt.input(anran, "Bună dimineața!");
    assert.doesNotMatch(r.prompts[0]!.messages[0]!.content, /"memory"/);
  });

  it("o regulă cu condiție deja adevărată nu pornește din nou la reluare", async () => {
    const dir = copyExamples();
    const first = await runtime(dir);
    // Code Monkey: rutina îl duce la Rob, unde furia crește (regula cu condiție)
    await first.rt.run(first.ws.entities.get("CORP_PAP_OFFICE")!);
    await first.rt.reset();
    first.rt.restoreVar("NEX_AGT_CMKY", "LOCATION", "Meeting with Rob");
    await saveSession(first.ws, first.rt, {}, "rob");
    const second = await runtime(dir);
    await loadSession(second.ws, second.rt, sessionFile(second.ws, "rob"));
    const r = await second.rt.input(second.ws.findAgent("wuyang")!, "salut");
    assert.ok(!r.trace.some((t) => t.includes("INTERNAL_RAGE")));
  });

  it("ce nu mai există în workspace apare ca problemă, restul se reia", async () => {
    const dir = copyExamples();
    mkdirSync(join(dir, "sessions"));
    writeFileSync(
      join(dir, "sessions/veche.kn"),
      `📄(paper: "veche", saved: "2026-01-01T00:00:00.000Z") {
    📌(target: @T_AGT_GONE, set: "X", value: 1)
    📌(target: @NEX_AGT_DEADPOOL, set: "STATUS", value: "DAMAGED")
}
`,
    );
    const { ws, rt } = await runtime(dir);
    const restored = await loadSession(ws, rt, sessionFile(ws, "veche"));
    assert.equal(restored.problems.length, 1);
    assert.match(restored.problems[0]!, /@T_AGT_GONE/);
    // starea pusă direct nu pornește vindecarea (regula se socotește declanșată)
    assert.equal(rt.stateOf("NEX_AGT_DEADPOOL").STATUS, "DAMAGED");
  });
});

describe("consistență: temperatură, fapte, rezumate", () => {
  it("temperature: pe agent ajunge la LLM și în /prompt", async () => {
    const dir = copyExamples();
    const file = join(dir, "agents/wuyang.kn");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        "id: @NEX_AGT_WUYA)",
        "id: @NEX_AGT_WUYA, temperature: 0.2)",
      ),
    );
    const ws = await loadWorkspace(dir);
    const seen: CompletionRequest[] = [];
    const rt = new Runtime(ws, {
      llm: {
        name: "spion",
        complete: async (req) => (seen.push(req), "ok"),
      },
      defaultModel: "test",
    });
    const r = await rt.input(ws.findAgent("wuyang")!, "salut");
    assert.equal(seen[0]!.temperature, 0.2);
    assert.equal(r.prompts[0]!.temperature, 0.2);
    assert.ok(r.trace.some((t) => t.includes("t=0.2")));
    // fără atribut: provider-ul își alege valoarea
    await rt.input(ws.findAgent("anran")!, "salut");
    assert.equal(seen[1]!.temperature, undefined);
  });

  it("faptele ca stare: furtul schimbă ce știu Anran și Deadpool", async () => {
    const { ws, rt } = await runtime();
    const anran = ws.findAgent("anran")!;
    assert.equal(rt.stateOf("NEX_AGT_ANRAN").ZHUQUE_FANS, "la ea");
    await rt.input(anran, "Ce frumoase sunt evantaiele tale!");
    await rt.input(anran, "Unde ții evantaiele Zhuque?"); // furtul
    const r = await rt.input(anran, "Ce mai faci?");
    const prompt = r.prompts[0]!.messages[0]!.content;
    assert.match(prompt, /Starea ta \(Date\.state\) e adevărată acum/);
    assert.match(prompt, /"ZHUQUE_FANS":"furate de Wade"/);
    const d = await rt.input(ws.findAgent("deadpool")!, "Ce ai în mână?");
    // un id în stare ajunge în prompt cu numele lui
    assert.match(d.prompts[0]!.messages[0]!.content, /"HOLDING":"Zhuque Fans"/);
  });

  it("rezumatul: scris la salvare, primit la reluare de cine a fost de față", async () => {
    const dir = copyExamples();
    const first = await runtime(dir);
    const anran = first.ws.findAgent("anran")!;
    await first.rt.input(anran, "Ce frumoase sunt evantaiele tale!");
    await first.rt.input(anran, "Unde ții evantaiele Zhuque?");
    const asked: CompletionRequest[] = [];
    const summary = await summarizeSession(
      first.rt,
      {
        name: "cronicar",
        complete: async (req) => (
          asked.push(req),
          "- Wade i-a furat lui Anran evantaiele Zhuque.\n- Procesorul a ajuns la 95 de grade."
        ),
      },
      "test",
    );
    assert.match(
      asked[0]!.messages[1]!.content,
      /Anran → Deadpool \(Outrage\)/,
    );
    // rezumatul nou e al capitolului curent: ajunge în fișier și rămâne în sesiune
    await saveSession(first.ws, first.rt, {}, "rezumat", new Date(), summary);
    assert.equal(first.rt.summary, summary);
    const text = readFileSync(join(dir, "sessions/rezumat.kn"), "utf8");
    assert.match(text, /📝\(type: "Summary"\)/);

    const second = await runtime(dir);
    const restored = await loadSession(
      second.ws,
      second.rt,
      sessionFile(second.ws, "rezumat"),
    );
    assert.equal(restored.summary, summary);
    const r = await second.rt.input(second.ws.findAgent("anran")!, "Bună!");
    assert.match(
      r.prompts[0]!.messages[0]!.content,
      /Pe scurt, ce s-a întâmplat înainte/,
    );
    assert.match(r.prompts[0]!.messages[0]!.content, /furat lui Anran/);
    // Cypher n-a fost de față: fără rezumat
    const c = await second.rt.input(second.ws.findAgent("cypher")!, "Bună!");
    assert.doesNotMatch(c.prompts[0]!.messages[0]!.content, /"summary"/);
    // la o nouă salvare, rezumatul vechi intră în cererea pentru cel nou
    const again: CompletionRequest[] = [];
    await summarizeSession(
      second.rt,
      { name: "c", complete: async (req) => (again.push(req), "- ok") },
      "test",
    );
    assert.match(again[0]!.messages[1]!.content, /^Rezumatul de până acum:/);
  });
});

describe("o sesiune compilată într-o scenă", () => {
  const spec = JSON.stringify({
    title: "Furtul evantaielor",
    summary: "Wade fură evantaiele lui Anran și face grătar pe procesor.",
    cast: [{ name: "Hoțul de umbre", traits: ["tăcut", "rapid"] }],
    // faptele le pune codul: ce trimite LLM-ul aici se ignoră
    facts: [{ who: "NEX_AGT_ANRAN", key: "zhuque fans", value: "la ea" }],
    beats: [
      { who: "user", say: "Ce frumoase sunt evantaiele tale!", to: "Anran" },
      { who: "user", say: "nimănui", to: "user" },
      {
        who: "NEX_AGT_ANRAN",
        say: "Evantaiele sunt un dar de familie.",
        to: "user",
      },
      {
        who: "Wade",
        say: "Ce frumos ar merge la grătar!",
        to: "user",
        tone: "scheming",
      },
      { who: "NEX_AGT_DEADPOOL", set: "HOLDING", value: "NEX_AST_FAN" },
      { who: "NEX_AGT_ANRAN", set: "ZHUQUE_FANS", value: "furate de Wade" },
      { event: "thermal spike" },
      {
        who: "NEX_AGT_ANRAN",
        say: "Wade! Evantaiele mele!",
        to: "NEX_AGT_DEADPOOL",
        tone: "anger",
      },
      { who: "Hoțul de umbre", say: "...", to: "user" },
      { who: "Nimeni", say: "nu există", to: "user" },
    ],
  });

  it("JSON-ul de la LLM se validează: personaje necunoscute ies, fences se ignoră", async () => {
    const { ws } = await runtime();
    const parsed = parseSceneSpec("```json\n" + spec + "\n```", ws);
    assert.equal(parsed.title, "Furtul evantaielor");
    // „Nimeni” nu e în distribuție; utilizatorul vorbește doar cu cineva din scenă
    assert.equal(parsed.beats.length, 8);
    assert.deepEqual(parsed.beats[0], {
      who: "user",
      say: "Ce frumoase sunt evantaiele tale!",
      to: "Anran",
    });
    assert.deepEqual(parsed.facts, []);
    assert.throws(() => parseSceneSpec("nu e JSON", ws), /n-a răspuns cu JSON/);
    assert.throws(
      () => parseSceneSpec('{"title":"x","beats":[]}', ws),
      /niciun moment/,
    );
  });

  it("scena: KN canonic, roluri alternate, rulează cu /run", async () => {
    const dir = copyExamples();
    const { ws } = await runtime(dir);
    const { file, id } = await writeScene(ws, parseSceneSpec(spec, ws), "test");
    assert.equal(id, "SCN_FURTUL_EVANTAIELOR");
    assert.equal(file, join(dir, "scenes/furtul_evantaielor.kn"));
    const text = readFileSync(file, "utf8");
    assert.equal(print(parse(text, file)), text);
    assert.match(
      text,
      /👤\(agent: "Hoțul de umbre", id: @SCN_FURTUL_EVANTAIELOR_AGT_HOTUL_DE_UMBRE\)/,
    );
    assert.match(text, /➡️ 👤\(actor: @NEX_AGT_DEADPOOL\)/); // „Wade” → Deadpool
    assert.match(text, /🎭\(intent: "SCHEMING"\)/);
    assert.match(text, /➡️ 📡\(event: "THERMAL_SPIKE"\)/);
    assert.match(
      text,
      /➡️ 💬\(type: "Line", from: @USER, to: @NEX_AGT_ANRAN\)/,
    );

    // workspace-ul o încarcă, iar /run redă replicile și faptele
    const again = await runtime(dir);
    assert.deepEqual(again.ws.problems, []);
    const r = await again.rt.run(again.ws.entities.get(id)!);
    assert.deepEqual(
      r.messages.map((m) => `${m.from}: ${m.text}`),
      [
        "utilizator: Ce frumoase sunt evantaiele tale!",
        "Anran: Evantaiele sunt un dar de familie.",
        "Deadpool: Ce frumos ar merge la grătar!",
        "Anran: Wade! Evantaiele mele!",
        "Hoțul de umbre: ...",
      ],
    );
    assert.equal(
      again.rt.stateOf("NEX_AGT_ANRAN").ZHUQUE_FANS,
      "furate de Wade",
    );
    assert.equal(again.rt.stateOf("NEX_AGT_DEADPOOL").HOLDING, "NEX_AST_FAN");
    // nicio reacție nu se amestecă în libret
    assert.equal(r.prompts.length, 0);
  });

  it("compileSession: distribuția cu id-uri și jurnalul ajung la LLM", async () => {
    const { ws, rt } = await runtime();
    const anran = ws.findAgent("anran")!;
    await rt.input(anran, "Ce frumoase sunt evantaiele tale!");
    rt.restoreVar("NEX_AGT_ANRAN", "ZHUQUE_FANS", "furate de Wade");
    rt.restoreVar("NEX_AGT_DEADPOOL", "GRILL_TEMPERATURE", 40);
    const asked: CompletionRequest[] = [];
    const parsed = await compileSession(
      ws,
      rt,
      { name: "x", complete: async (req) => (asked.push(req), spec) },
      "test",
    );
    assert.equal(parsed.beats.length, 8);
    const user = asked[0]!.messages[1]!.content;
    // LLM-ul vede ce s-a schimbat, ca să pună momentul la locul lui
    assert.match(
      user,
      /- NEX_AGT_ANRAN: Anran; s-a schimbat: ZHUQUE_FANS: "la ea" → "furate de Wade"/,
    );
    // faptele vin din cod: la început valoarea din fișiere; la final ce n-au atins momentele
    // 60 vine din rolul lui Deadpool în kernel_grill.kn
    assert.deepEqual(parsed.facts, [
      { who: "NEX_AGT_ANRAN", key: "ZHUQUE_FANS", value: "la ea" },
      { who: "NEX_AGT_DEADPOOL", key: "GRILL_TEMPERATURE", value: 60 },
    ]);
    assert.deepEqual(parsed.ending, [
      { who: "NEX_AGT_DEADPOOL", key: "GRILL_TEMPERATURE", value: 40 },
    ]);
    // starea sesiunii a rămas neatinsă
    assert.equal(rt.stateOf("NEX_AGT_ANRAN").ZHUQUE_FANS, "furate de Wade");
    assert.equal(rt.journal.length > 0, true);
    assert.match(
      user,
      /- NEX_AGT_DEADPOOL: Deadpool \(îi mai spune: Wade Wilson, Wade\)/,
    );
    assert.match(user, /\[consolă\] utilizator → Anran: Ce frumoase/);
    assert.equal(asked[0]!.temperature, 0.2);
    // fără cheie, mock-ul face din fiecare replică un moment
    const mock = await compileSession(ws, rt, new MockProvider(), "test");
    assert.ok(mock.beats.length >= 2);
    assert.deepEqual(Object.entries(mock.beats[0]!)[0], ["who", "user"]);
  });

  it("/run pornește de la starea inițială, dar nu golește jurnalul sesiunii", async () => {
    const { ws, rt } = await runtime();
    await rt.input(ws.findAgent("anran")!, "Ce frumoase sunt evantaiele tale!");
    rt.summary = "- Anran și-a lăudat evantaiele.";
    rt.restoreVar("NEX_AGT_ANRAN", "ZHUQUE_FANS", "furate de Wade");
    const before = rt.journal.length;
    rt.reset({ keepSession: true });
    assert.equal(rt.stateOf("NEX_AGT_ANRAN").ZHUQUE_FANS, "la ea");
    assert.equal(rt.journal.length, before);
    assert.equal(rt.summary, "- Anran și-a lăudat evantaiele.");
    rt.reset();
    assert.equal(rt.journal.length, 0);
  });

  it("cu un subiect, din jurnal rămâne doar firul lui", async () => {
    const j = (where: string, text: string) => ({ where, text });
    const journal = [
      j("consolă", "utilizator → Code Monkey: Cum merge la birou?"),
      j("consolă", "Code Monkey → utilizator: Cubicle, rage HIGH."),
      j("consolă", "utilizator → Receptionist: Am o programare."),
      j("consolă", "Receptionist → utilizator: Luați loc."),
      j("consolă", "Receptionist → utilizator: Așteptați."),
      j("consolă", "utilizator → Anran: Ce frumoase sunt evantaiele tale!"),
      j("consolă", "Anran → utilizator: Mulțumesc!"),
      j("Kernel Grill", "Deadpool: HOLDING = NEX_AST_FAN"),
      j("Kernel Grill", "Deadpool → utilizator: Grătar!"),
      j("consolă", "utilizator → Receptionist: Gata programarea?"),
    ];
    assert.deepEqual(
      selectThread(journal, "evantaiele").map((e) => e.text),
      journal.slice(3, 8).map((e) => e.text),
    );
    // locul unde s-a întâmplat contează: „Kernel Grill” aduce și scena
    assert.equal(selectThread(journal, "kernel").length, 5);
    assert.equal(selectThread(journal).length, journal.length);

    const { ws, rt } = await runtime();
    rt.journal.push(...journal);
    const [system, user] = compileRequest(ws, rt, "evantaie");
    assert.match(system!.content, /Scena e despre: evantaie/);
    assert.match(user!.content, /^Subiectul: evantaie/);
    assert.doesNotMatch(user!.content, /Code Monkey/);
  });

  it("strofele musicalului vin după replici, nu după didascalii", () => {
    const beats: Beat[] = [
      { n: 1, kind: "state", owner: "Anran", key: "K", value: 1 },
      { n: 2, kind: "line", from: "Anran", to: "utilizator", text: "a" },
      { n: 3, kind: "state", owner: "Wade", key: "K", value: 2 },
      { n: 4, kind: "line", from: "Wade", to: "Anran", text: "b" },
    ];
    assert.deepEqual(
      alignVerses(
        [
          { after: 1, lines: ["x"] },
          { after: 2, lines: ["y"] },
          { after: 3, lines: ["z"] },
          { after: 4, lines: ["w"] },
        ],
        beats,
      ),
      [
        { after: 0, lines: ["x"] },
        { after: 2, lines: ["y", "z"] },
        { after: 4, lines: ["w"] },
      ],
    );
  });
});

describe("capitole: o sesiune lungă nu se amestecă", () => {
  const data = (r: RunResult, agent: string) =>
    JSON.parse(
      r.prompts
        .find((p) => p.agent === agent)!
        .messages[0]!.content.split("Date:\n")[1]!,
    ) as { journal?: string[]; memory?: string[]; summary?: string };

  it("RECALL @JOURNAL și conversația: doar capitolul curent; amintirile din toate", async () => {
    const { ws, rt } = await runtime();
    const anran = ws.findAgent("anran")!;
    const cypher = ws.findAgent("cypher")!;
    // un capitol încă gol doar se redenumește
    rt.newChapter("Evantaiele");
    assert.deepEqual(
      rt.chapters.map((c) => c.title),
      ["Evantaiele"],
    );
    await rt.input(anran, "Ce frumoase sunt evantaiele tale!");
    await rt.input(cypher, "Ce face Code Monkey la birou?");
    rt.newChapter("Biroul");
    assert.equal(rt.chapter, 1);

    const r = await rt.input(cypher, "Bună!");
    const journal = data(r, "Cypher").journal ?? [];
    assert.ok(journal.length > 0);
    assert.ok(!journal.some((l) => /birou|evantaie/i.test(l)));
    // istoricul cu Cypher din capitolul de dinainte nu intră în conversație
    assert.equal(r.prompts[0]!.messages.length, 2);
    assert.equal(rt.chapterJournal(1).length > 0, true);
    assert.ok(rt.chapterJournal(1).every((j) => j.chapter === 1));

    // amintirea vine din capitolul de dinainte și spune de unde
    const a = await rt.input(anran, "Mai ții minte evantaiele?");
    assert.ok(
      (data(a, "Anran").memory ?? []).some((m) =>
        m.startsWith("[Evantaiele · consolă] utilizator → Anran: Ce frumoase"),
      ),
    );
    assert.equal(a.prompts[0]!.messages.length, 2);
  });

  it("rezumatul unui capitol îl primesc cei care au fost de față", async () => {
    const { ws, rt } = await runtime();
    const anran = ws.findAgent("anran")!;
    await rt.input(anran, "Ce frumoase sunt evantaiele tale!");
    rt.summary = "- Anran și-a lăudat evantaiele.";
    rt.newChapter("Altceva");
    assert.equal(rt.summary, undefined);
    const r = await rt.input(anran, "salut");
    assert.equal(
      data(r, "Anran").summary,
      "Capitolul „Început”:\n- Anran și-a lăudat evantaiele.",
    );
    const c = await rt.input(ws.findAgent("cypher")!, "salut");
    assert.equal(data(c, "Cypher").summary, undefined);
  });

  it("sesiunea salvată ține capitolele; una mai veche se reia ca un singur capitol", async () => {
    const dir = copyExamples();
    const first = await runtime(dir);
    const anran = first.ws.findAgent("anran")!;
    const cypher = first.ws.findAgent("cypher")!;
    await first.rt.input(anran, "Ce frumoase sunt evantaiele tale!");
    first.rt.summary = "- unu";
    first.rt.newChapter("Biroul");
    await first.rt.input(cypher, "Bună!");
    const file = await saveSession(
      first.ws,
      first.rt,
      {},
      "capitole",
      new Date(),
      "- doi",
    );
    first.rt.newChapter("Gol"); // abia început: nu se scrie
    await saveSession(first.ws, first.rt, {}, "capitole");
    const text = readFileSync(file, "utf8");
    assert.equal(print(parse(text, file)), text);
    assert.match(text, /📑\(fragment: "Jurnal", chapter: "Început"\)/);
    assert.match(text, /📑\(fragment: "Jurnal", chapter: "Biroul"\)/);
    assert.doesNotMatch(text, /Gol/);
    assert.match(text, /📂\(content: "user", chapter: "Biroul"\)/);

    const second = await runtime(dir);
    const restored = await loadSession(second.ws, second.rt, file);
    assert.deepEqual(restored.chapters, ["Început", "Biroul"]);
    assert.deepEqual(
      second.rt.chapters.map((c) => c.summary),
      ["- unu", "- doi"],
    );
    assert.deepEqual(second.rt.journal, first.rt.journal);
    assert.deepEqual(second.ws.findAgent("cypher")!.history, cypher.history);
    assert.deepEqual(second.ws.findAgent("anran")!.history, anran.history);

    // o sesiune de dinainte de capitole: rezumatul direct în 📄
    const old = join(dir, "sessions/veche.kn");
    writeFileSync(
      old,
      [
        '📄(paper: "veche") {',
        '    📝(type: "Summary") [ "- vechi" ]',
        '    📑(fragment: "Jurnal") {',
        '        📂(content: "consolă") [ "utilizator → Anran: salut" ]',
        "    }",
        "}",
        "",
      ].join("\n"),
    );
    const third = await runtime(dir);
    const r = await loadSession(third.ws, third.rt, old);
    assert.deepEqual(r.chapters, ["Început"]);
    assert.equal(third.rt.summary, "- vechi");
    assert.deepEqual(third.rt.journal, [
      { where: "consolă", text: "utilizator → Anran: salut" },
    ]);
  });

  it("scena compilată: capitolul curent, unul după titlu sau firul unui subiect", async () => {
    const { rt } = await runtime();
    const e = (text: string, chapter?: number) => ({
      where: "consolă",
      text,
      ...(chapter && { chapter }),
    });
    rt.journal.push(e("utilizator → Anran: evantaiele tale?"));
    rt.summary = "- evantaie";
    rt.newChapter("Biroul");
    rt.journal.push(e("utilizator → Code Monkey: cum e la birou?", 1));
    rt.newChapter("Reluare"); // abia început
    assert.equal(sceneSource(rt).chapter, "Biroul");
    assert.equal(sceneSource(rt).journal.length, 1);
    const first = sceneSource(rt, "început");
    assert.equal(first.chapter, "Început");
    assert.equal(first.summary, "- evantaie");
    const thread = sceneSource(rt, "evantaiele");
    assert.equal(thread.chapter, undefined);
    assert.deepEqual(
      thread.journal.map((j) => j.text),
      [
        "utilizator → Anran: evantaiele tale?",
        "utilizator → Code Monkey: cum e la birou?",
      ],
    );
  });
});

describe("jurnalul sesiunii: repercusiuni între programe", () => {
  const dataOf = (r: RunResult, agent: string) => {
    const p = r.prompts.find((p) => p.agent === agent)!;
    return JSON.parse(p.messages[0]!.content.split("Date:\n")[1]!) as {
      journal?: string[];
      memory?: string[];
      event?: Record<string, unknown>;
    };
  };

  it("grătarul rulat cu /run ajunge la Deadpool; evantaiele o trezesc pe Wuyang", async () => {
    const { ws, rt } = await runtime();
    const deadpool = ws.findAgent("deadpool")!;
    await rt.run(ws.entities.get("NEX_PAP_BBQ")!);
    assert.equal(rt.stateOf("NEX_AGT_DEADPOOL").GRILL_TEMPERATURE, 95);

    const text =
      "Cum mă, urâtule, să iei evantaiele lui Anran și să faci grătar pe procesor?";
    const r = await rt.input(deadpool, text);
    assert.deepEqual(
      r.messages.map((m) => `${m.from} (${m.type})`),
      ["Deadpool (Reply)", "Wuyang (Intervention)"],
    );
    // Deadpool știe ce s-a întâmplat în scenă: din jurnalul recent sau din amintiri
    const data = dataOf(r, "Deadpool");
    const journal = [...data.journal!, ...(data.memory ?? [])];
    assert.ok(
      journal.includes(
        "[The Great Kernel Grill Disaster] Deadpool: GRILL_TEMPERATURE = 95",
      ),
    );
    assert.ok(journal.includes(`[consolă] utilizator → Deadpool: ${text}`));
    // Wuyang primește mesajul prin datele evenimentului și răcește procesorul
    assert.equal(dataOf(r, "Wuyang").event!.input, text);
    assert.equal(rt.stateOf("NEX_AGT_DEADPOOL").GRILL_TEMPERATURE, 40);

    // procesorul e rece: a doua mențiune nu mai trezește scena
    const again = await rt.input(deadpool, "Și evantaiele?");
    assert.deepEqual(
      again.messages.map((m) => m.from),
      ["Deadpool"],
    );
  });

  it("fără /run înainte, grătarul e rece și Wuyang tace", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.input(
      ws.findAgent("deadpool")!,
      "Unde sunt evantaiele?",
    );
    assert.deepEqual(
      r.messages.map((m) => m.from),
      ["Deadpool"],
    );
  });

  it("istoricul unui agent are doar ce i s-a spus lui; reacțiile sunt în jurnal", async () => {
    const { ws, rt } = await runtime();
    const deadpool = ws.findAgent("deadpool")!;
    await rt.input(ws.findAgent("cypher")!, "salut, Cypher");
    assert.deepEqual(deadpool.history, []);
    assert.ok(
      rt.journal.some((j) =>
        j.text.startsWith("Deadpool → utilizator (Heckle)"),
      ),
    );
    const r = await rt.input(deadpool, "și tu?");
    assert.deepEqual(
      r.prompts[0]!.messages.map((m) => m.role),
      ["system", "user"],
    );
  });

  it("o regulă de scenă cu @JOURNAL has se declanșează din conversație", async () => {
    const dir = copyExamples();
    writeFileSync(
      join(dir, "scenes/memo.kn"),
      `📄(paper: "Memo", id: @T_PAP_MEMO) {
    📌(set: "KRAKOA_DISCUSSED", value: false)
    ⚓️(condition: @JOURNAL has @KRK_CON_KRAKOA) {
        ➡️ 📌(set: "KRAKOA_DISCUSSED", value: true)
    }
}
`,
    );
    const { ws, rt } = await runtime(dir);
    assert.deepEqual(ws.problems, []);
    await rt.input(ws.findAgent("wuyang")!, "salut");
    assert.equal(rt.stateOf("T_PAP_MEMO").KRAKOA_DISCUSSED, false);
    await rt.input(ws.findAgent("wuyang")!, "Ce mai e nou pe insula vie?");
    assert.equal(rt.stateOf("T_PAP_MEMO").KRAKOA_DISCUSSED, true);
  });

  it("glosarul recunoaște terminațiile: „evantaiele”, nu și termeni scurți", async () => {
    const { ws } = await runtime();
    assert.ok(
      ws.glossary.match("evantaiele lui Anran").includes("NEX_AST_FAN"),
    );
    assert.ok(!ws.glossary.match("evantaielelor mari").includes("NEX_AST_FAN"));
  });

  it("reset golește jurnalul", async () => {
    const { ws, rt } = await runtime();
    await rt.input(ws.findAgent("wuyang")!, "salut");
    assert.ok(rt.journal.length > 0);
    rt.reset();
    assert.deepEqual(rt.journal, []);
  });
});

describe("runtime: scene", () => {
  it("Jerusalem Protocol: evenimente în lanț și o regulă cu condiție", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.run(ws.entities.get("KRK_PAP_DIPLOMACY")!);
    assert.equal(r.status, "success");
    assert.deepEqual(
      r.messages.map((m) => `${m.from} → ${m.to}`),
      [
        "Professor X → toți",
        "Stepford Cuckoos → Ambassador",
        "Magneto → Ambassador",
        "Ambassador → sine",
      ],
    );
    assert.ok(r.messages.every((m) => !m.generated)); // toate cu 📂: fără LLM
    assert.equal(r.prompts.length, 0);
    assert.equal(
      rt.stateOf("KRK_AGT_AMBS").DIPLOMATIC_RESPONSE,
      "We recognize the sovereignty of Krakoa.",
    );
    assert.equal(rt.stateOf("KRK_PAP_DIPLOMACY").STATUS, "ACTIVE");
  });

  it("regula cu condiție rulează o singură dată", async () => {
    const { ws, rt } = await runtime();
    const scene = ws.entities.get("KRK_PAP_DIPLOMACY")!;
    await rt.run(scene);
    const again = await rt.run(scene);
    assert.ok(!again.messages.some((m) => m.from === "Ambassador"));
    rt.reset();
    const fresh = await rt.run(scene);
    assert.ok(fresh.messages.some((m) => m.from === "Ambassador"));
  });

  it("Kernel Grill: fragment chemat cu ➡️ @ID, eveniment + condiție numerică", async () => {
    const { ws, rt } = await runtime();
    assert.equal(rt.stateOf("NEX_AGT_DEADPOOL").GRILL_TEMPERATURE, 60);
    const r = await rt.run(ws.entities.get("NEX_PAP_BBQ")!);
    assert.deepEqual(
      r.messages.map((m) => m.from),
      ["Wuyang", "Anran", "Deadpool"],
    );
    assert.equal(rt.stateOf("NEX_AGT_DEADPOOL").GRILL_TEMPERATURE, 95);
    assert.ok(r.trace.some((t) => t.includes("➡️ @NEX_FRG_GRILL")));
  });

  it("fără temperatură mare, Wuyang nu reacționează", async () => {
    const dir = copyExamples();
    const file = join(dir, "scenes/kernel_grill.kn");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        '➡️ 📌(set: "GRILL_TEMPERATURE", value: 95)',
        '➡️ 📌(set: "GRILL_TEMPERATURE", value: 70)',
      ),
    );
    const { ws, rt } = await runtime(dir);
    const r = await rt.run(ws.entities.get("NEX_PAP_BBQ")!);
    assert.deepEqual(
      r.messages.map((m) => m.from),
      ["Anran", "Deadpool"],
    );
  });

  it("o operație 🧬 din ops/<nume>.ts", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.run(ws.entities.get("KRK_PAP_DIPLOMACY")!);
    assert.equal(
      rt.stateOf("KRK_AGT_AMBS").TREATY,
      "We recognize the sovereignty of Krakoa.",
    );
    assert.ok(
      r.trace.some((t) => t.includes("Tratat semnat cu KRK_PAP_DIPLOMACY")),
    );
  });
});

describe("runtime: scenele rescrise din fișierele vechi", () => {
  const play = async (id: string) => {
    const { ws, rt } = await runtime();
    return { r: await rt.run(ws.entities.get(id)!), rt };
  };
  const lines = (r: RunResult) =>
    r.messages.map((m) => `${m.from} → ${m.to}: ${m.text.split("\n")[0]}`);

  it("Code Monkey: rutină, regulă cu condiție, eveniment, „altfel” ca pas", async () => {
    const { r, rt } = await play("CORP_PAP_OFFICE");
    assert.deepEqual(lines(r).slice(0, 4), [
      "Code Monkey → sine: Poate vrei să scrii singur nenorocita aia de pagină de login!",
      "Code Monkey → Receptionist: Puloverul tău arată bine.",
      "Receptionist → Code Monkey: No thank you, soda makes you fat.",
      "Code Monkey → sine: Code Monkey think maybe someday, somehow...",
    ]);
    assert.deepEqual(rt.stateOf("NEX_AGT_CMKY"), {
      INTERNAL_RAGE: "HIGH",
      LOCATION: "Cubicle",
    });
  });

  it("Code Monkey: dacă recepționera nu e ocupată, ramura „altfel”", async () => {
    const dir = copyExamples();
    const file = join(dir, "scenes/code_monkey.kn");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        '📌(set: "STATUS", value: "BUSY")',
        '📌(set: "STATUS", value: "FREE")',
      ),
    );
    const { ws, rt } = await runtime(dir);
    const r = await rt.run(ws.entities.get("CORP_PAP_OFFICE")!);
    assert.equal(
      r.messages.find((m) => m.type === "Confession")?.text,
      "Code Monkey like you a lot.",
    );
  });

  it("Deadpool: moștenire din alt fișier, regula se re-armează", async () => {
    const { r, rt } = await play("NEX_PAP_OVERDRIVE");
    assert.deepEqual(lines(r), [
      "Deadpool → utilizator: Arhitectule, nu te uita la bug-uri! Sunt mici surprize de design.",
    ]);
    assert.equal(r.trace.filter((t) => t.includes("🧬 REGENERATE")).length, 2);
    assert.equal(rt.stateOf("NEX_AGT_DEADPOOL").STATUS, "OK");
    const { ws } = await runtime();
    const prompt = buildPrompt({
      ws,
      agent: ws.findAgent("deadpool")!,
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "user" },
      context: [],
      state: {},
    });
    assert.match(prompt, /Atitudine: Maximum Effort/); // din @NEX_TPL_WADE
    assert.match(prompt, /Anvil Slayer/); // 🔑 proprii înlocuiesc pe cele moștenite
  });

  it("Overwatch: 🔀 pe eveniment („altfel”), apoi regula cu condiție", async () => {
    const { r, rt } = await play("OWA_PAP_DOMINA");
    assert.deepEqual(lines(r), [
      "Enemy D.Va → My Team: Boosters engaged!",
      "Kitsune → My Team: D.Va has fly, stay close to backline.",
      "Kitsune → My Team: D.Va is grounded! Advance now!",
    ]);
    assert.equal(rt.stateOf("OWA_AGT_DOMINA").STATUS, "Pushing");
  });
});

describe("musical: Cypher transformă scena", () => {
  it("SCENE_END → RECALL @SCENE → strofe împletite cu replicile", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.run(ws.entities.get("CORP_PAP_OFFICE")!);
    assert.equal(r.scene, "Corporate Purgatory");
    const musical = r.messages.at(-1)!;
    assert.equal(musical.from, "Cypher");
    assert.equal(musical.type, "Musical");
    // mock-ul cântă după fiecare replică (momentele 4, 6, 8, 9)
    assert.deepEqual(
      musical.verses?.map((v) => v.after),
      r.beats
        .filter((b) => b.kind === "line" && b.from !== "Cypher")
        .map((b) => b.n),
    );
    assert.deepEqual(
      r.beats.filter((b) => b.kind === "event").map((b) => b.n),
      [7, 10],
    );
  });

  it("promptul: libretul, distribuția la persoana a treia, refrenul, formatul", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.run(ws.entities.get("CORP_PAP_OFFICE")!);
    const [system, user] = [
      r.prompts[0]!.messages[0]!.content,
      r.prompts[0]!.messages.at(-1)!.content,
    ];
    assert.match(system, /Instrucțiune: Transformă scena într-un musical/);
    assert.match(
      system.split("Date:")[0]!,
      /\nFormat: răspunde doar cu JSON.*\n\n$/,
    );
    const { scene } = JSON.parse(system.split("Date:\n")[1]!) as {
      scene: SceneData;
    };
    assert.deepEqual(
      scene.cast.map((c) => c.name),
      ["Code Monkey", "Receptionist"], // fără Cypher
    );
    const monkey = scene.cast[0]!.identity;
    // refrenul are secțiunea lui, nu stă printre trăsături
    assert.ok(!monkey.some((l) => l.startsWith("Muzică")));
    assert.deepEqual(scene.music, [
      {
        by: "Code Monkey",
        part: "Refrain",
        lines: ["Code Monkey like you a lot."],
      },
    ]);
    assert.ok(monkey.some((l) => l.startsWith("Domenii:")));
    assert.ok(
      scene.beats.some(
        (b) => b.kind === "line" && b.tone === "AFFECTION, awkward",
      ),
    );
    assert.equal(user, "(Eveniment: SCENE_END.) Scrie mesajul.");
  });

  it("un răspuns fără strofe valide rămâne text", async () => {
    const ws = await loadWorkspace(EXAMPLES);
    const rt = new Runtime(ws, {
      llm: { name: "poet", complete: async () => "La la la, fără JSON" },
      defaultModel: "test",
    });
    const r = await rt.run(ws.entities.get("CORP_PAP_OFFICE")!);
    const musical = r.messages.at(-1)!;
    assert.equal(musical.verses, undefined);
    assert.equal(musical.text, "La la la, fără JSON");
    assert.ok(r.trace.some((t) => t.includes("nu are formatul de strofe")));
  });

  it("parseVerses: JSON simplu, bloc ```json, versuri ca text; refuză restul", () => {
    assert.deepEqual(parseVerses('[{"after": 2, "lines": ["a", "b"]}]'), [
      { after: 2, lines: ["a", "b"] },
    ]);
    assert.deepEqual(
      parseVerses('Iată:\n```json\n[{"after": 1, "lines": "x\\ny"}]\n```'),
      [{ after: 1, lines: ["x", "y"] }],
    );
    assert.deepEqual(
      parseVerses(
        '[{"after": 9, "lines": []}, {"after": 0, "lines": ["intro"]}]',
      )!.map((v) => v.after),
      [0, 9],
    );
    assert.equal(parseVerses("nu"), null);
    assert.equal(parseVerses('{"after": 1}'), null);
    assert.equal(parseVerses('[{"after": "1", "lines": []}]'), null);
  });
});

describe("constructorul de prompt", () => {
  const message = (to: string): Command => ({
    kind: "command",
    step: true,
    emoji: "💬",
    attrs: [
      { key: "type", value: "Call" },
      { key: "to", value: { ref: [to] } },
    ],
    body: [
      {
        kind: "command",
        step: false,
        emoji: "🎭",
        attrs: [{ key: "intent", value: "STERN" }],
      },
      {
        kind: "command",
        step: false,
        emoji: "📝",
        data: ["Deschide negocierea."],
      },
    ],
  });

  it("identitate, mesaj, date — fără sintaxă KN", async () => {
    const { ws, rt } = await runtime();
    const magneto = ws.findAgent("magneto")!;
    const prompt = buildPrompt({
      ws,
      agent: magneto,
      message: message("KRK_AGT_AMBS"),
      to: { kind: "other", name: "Ambassador" },
      context: [ws.entities.get("KRK_FRG_DRUG")!],
      state: rt.stateOf(magneto.key),
    });
    const [identity, msg, known, drug] = prompt.split("\n\n");
    assert.equal(
      identity,
      [
        "Ești Magneto.",
        "Domeniile tale: Magnetism, Diplomat, Intimidation.",
        "Important: Înlocuitor pentru Xavier, prezență intimidantă.",
        "Atitudine: Pragmatic — Elegant, Ferm.",
        "Cum vorbești (exemple de replici, pentru stil; nu le repeta):",
        "- „Charles won't be joining us today, he is otherwise engaged... I admit, I'm a poor substitute, but hopefully I'll manage.”",
      ].join("\n"),
    );
    assert.equal(
      msg,
      [
        "Acum îi vorbești lui Ambassador.",
        INTERNAL_NAMES,
        OWN_VOICE,
        "Tipul mesajului: Call.",
        "Ton: stern.",
        "Instrucțiune: Deschide negocierea.",
      ].join("\n"),
    );
    assert.match(known!, /^Ce știi pentru mesajul acesta/);
    assert.match(drug!, /^## The Flower Drugs Offer\n1\. Prelungirea/);
    // secțiunile de cunoștințe sunt titluri markdown, nu sintaxă KN
    assert.doesNotMatch(prompt.replace(/^## /gm, ""), /[➡📌🔀⚓]|@KRK|#/u);
  });

  it("moștenirea 🔗 aduce identitatea template-ului", async () => {
    const { ws } = await runtime();
    const prompt = buildPrompt({
      ws,
      agent: ws.findAgent("wade")!, // un alias al lui Deadpool
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "user" },
      context: [],
      state: {},
    });
    assert.match(prompt, /^Ești Deadpool\./);
    assert.match(prompt, /Atitudine: Maximum Effort — Sarcastic/);
    // rolul din Kernel Grill nu face parte din identitate
    assert.doesNotMatch(prompt, /Operation BBQ|Eavesdrop|GRILL/);
  });

  it("o fațetă fără șablon primește forma generică", async () => {
    const { ws } = await runtime();
    const prompt = buildPrompt({
      ws,
      agent: ws.findAgent("professor")!,
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "global" },
      context: [],
      state: {},
    });
    assert.match(
      prompt,
      /Știi despre „The Cradle”: Spațiu de gestație și replicare\./,
    );
    assert.match(prompt, /Acum te adresezi tuturor\./);
  });
});

describe("trecutul are surse: agenții nu inventează", () => {
  it("răspunsul către utilizator numește sursele trecutului", async () => {
    const { ws, rt } = await runtime();
    const r = await rt.input(ws.findAgent("cypher")!, "Bună!");
    const prompt = r.prompts[0]!.messages[0]!.content;
    // Cypher face RECALL @JOURNAL: jurnalul e printre surse
    assert.match(
      prompt,
      /Ce s-a întâmplat înainte știi din Date\.journal și din conversația de mai sus/,
    );
    assert.match(prompt, /spune că nu-ți amintești, nu inventa/);
    // Anran n-are RECALL @JOURNAL, dar răspunsul către utilizator primește jurnalul
    // implicit: ce au spus alții, nu conversația cu ea (aceea e deja în mesaje)
    const anran = ws.findAgent("anran")!;
    const a = await rt.input(anran, "salut");
    const data = a.prompts[0]!.messages[0]!.content.split("Date:\n")[1]!;
    assert.match(data, /Cypher → utilizator/);
    assert.doesNotMatch(data, /utilizator → Anran/);
    // `jurnal: false` pe agent: doar conversația
    anran.cmd.attrs!.push({ key: "jurnal", value: false });
    const b = await rt.input(anran, "salut din nou");
    assert.match(
      b.prompts[0]!.messages[0]!.content,
      /știi din conversația de mai sus:/,
    );
  });
});

describe("replicile 📂 ca exemple de stil (few-shot)", () => {
  it("vin din mesajele agentului, inclusiv din reguli și ramuri", async () => {
    const { ws } = await runtime();
    assert.deepEqual(voiceLines(ws, ws.findAgent("code monkey")!), [
      "Poate vrei să scrii singur nenorocita aia de pagină de login!",
      "Puloverul tău arată bine. Vrei să-ți cumpăr un suc? Îți aduc pahar, îți aduc gheață.",
      "Code Monkey think maybe someday, somehow...",
      "Code Monkey like you a lot.", // din ramura care nu a rulat: tot e stilul lui
    ]);
    // 📂 din afara unui 💬 (rutina din 📑 Daily Cycle) e cunoaștere, nu replică
    assert.ok(
      !voiceLines(ws, ws.findAgent("code monkey")!).some((l) =>
        l.includes("08:00"),
      ),
    );
    assert.deepEqual(voiceLines(ws, ws.findAgent("cypher")!), []);
  });

  it("intră în prompt după identitate, ca exemple, nu ca text de repetat", async () => {
    const { ws } = await runtime();
    const prompt = buildPrompt({
      ws,
      agent: ws.findAgent("deadpool")!,
      message: { kind: "command", step: true, emoji: "💬" },
      to: { kind: "user" },
      context: [],
      state: {},
    });
    assert.match(
      prompt,
      /Cum vorbești \(exemple de replici, pentru stil; nu le repeta\):\n- „Arhitectule, nu te uita la bug-uri!/,
    );
  });
});

describe("hook-ul de frontmatter", () => {
  const NOTE = `---
concept: Porțile Krakoei
id: KRK_CON_PORTAL
keys: [Portal, Teleportare, porți krakoane]
summary: Rețeaua de porți care leagă Krakoa de habitate.
---
# Porțile Krakoei

Text.
`;

  it("frontmatter → intrare KN", () => {
    const entry = frontmatterToEntry(
      parseFrontmatter(NOTE).data,
      "notes/portal.md",
    );
    assert.equal(
      print({ file: "x", body: [entry] }),
      [
        '🧠(concept: "Porțile Krakoei", id: @KRK_CON_PORTAL, file: "notes/portal.md") {',
        "    🔑[ @Portal, @Teleportare, @PorțiKrakoane ]",
        '    📝[ "Rețeaua de porți care leagă Krakoa de habitate." ]',
        "}",
        "",
      ].join("\n"),
    );
  });

  it("refuză un frontmatter fără tip sau fără id", () => {
    assert.throws(() => frontmatterToEntry({ id: "X" }), /ce e intrarea/);
    assert.throws(() => frontmatterToEntry({ concept: "X" }), /id valid/);
  });

  it("indexNote: adaugă intrarea în index, păstrează comentariile, lasă doar id: în .md", async () => {
    const dir = copyExamples();
    const index = join(dir, "habitats/mutants/index.kn");
    const note = join(dir, "habitats/mutants/notes/portal.md");
    writeFileSync(note, NOTE);
    const before = readFileSync(index, "utf8");

    await indexNote(index, "HAB_MUTANTS", note);

    const after = readFileSync(index, "utf8");
    assert.ok(after.startsWith(before.slice(0, before.indexOf("📄"))));
    assert.match(
      after,
      /🧠\(concept: "Porțile Krakoei", id: @KRK_CON_PORTAL, file: "notes\/portal\.md"\)/,
    );
    assert.equal(print(parse(after)), after);
    assert.equal(
      readFileSync(note, "utf8"),
      withIdOnly(NOTE, "KRK_CON_PORTAL"),
    );
    assert.match(
      readFileSync(note, "utf8"),
      /^---\nid: KRK_CON_PORTAL\n---\n\n# Porțile/,
    );

    const { ws } = await runtime(dir);
    assert.deepEqual(ws.problems, []);
    assert.deepEqual(
      ws.findHabitat("mutants")!.glossary.match("Ce știi despre teleportare?"),
      ["KRK_CON_PORTAL"],
    );
  });

  it("linkKnFile: leagă un .kn de index.kn, o singură dată", async () => {
    const dir = copyExamples();
    const index = join(dir, "index.kn");
    mkdirSync(join(dir, "lenses"));
    const jean = join(dir, "lenses/jean.kn");
    writeFileSync(
      jean,
      `➡️ 👤(agent: "Jean", id: @GEN_AGT_JEAN) {\n    🧩(stance: "Empatică")\n}\n`,
    );
    assert.equal((await loadWorkspace(dir)).findAgent("jean"), undefined);

    await linkKnFile(index, jean);
    const after = readFileSync(index, "utf8");
    assert.match(
      after,
      / {4}📄\(paper: "Jean", file: "lenses\/jean\.kn"\)\n\}/,
    );
    assert.equal(print(parse(after)), after);
    const ws = await loadWorkspace(dir);
    assert.deepEqual(ws.problems, []);
    assert.ok(ws.findAgent("jean"));

    await assert.rejects(linkKnFile(index, jean), /deja legat/);
    writeFileSync(jean, "➡️ 👤(agent: ");
    const broken = join(dir, "lenses/broken.kn");
    writeFileSync(broken, "➡️ 👤(agent: ");
    await assert.rejects(linkKnFile(index, broken));
    assert.equal(readFileSync(index, "utf8"), after);
  });

  it("indexNote nu scrie nimic dacă id-ul există deja", async () => {
    const dir = copyExamples();
    const index = join(dir, "habitats/mutants/index.kn");
    const note = join(dir, "habitats/mutants/notes/dublura.md");
    writeFileSync(note, NOTE.replace("KRK_CON_PORTAL", "KRK_CON_KRAKOA"));
    const before = readFileSync(index, "utf8");
    await assert.rejects(
      indexNote(index, "HAB_MUTANTS", note),
      /deja în index/,
    );
    assert.equal(readFileSync(index, "utf8"), before);
  });
});

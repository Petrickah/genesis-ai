import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  loadWorkspace,
  MockProvider,
  Runtime,
  UsageMeter,
  type CompletionRequest,
  type LlmProvider,
} from "../src/index.ts";

/** Un workspace din fișiere: { "index.kn": "...", "agents/x.kn": "..." }. */
function workspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "genesis-fn-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

const INDEX = `📄(paper: "W", id: @W) {
    📄(paper: "Agenți", file: "agents/")
    📄(paper: "Ședința", file: "sedinta.kn")
}
`;

function agent(name: string, body = ""): string {
  return `👤(agent: "${name}", id: @T_AGT_${name.toUpperCase()}) {
    📝[ "${name}." ]
${body}}
`;
}

/** Ședința scrisă cu o funcție și un tabel, cu chei în română. */
const SEDINTA = `📄(paper: "Ședința", id: @T_PAP_SEDINTA) {
    🗂️(tabel: "Membrii", id: @T_TAB_MEMBRI) {
        🔹(cheie: @T_AGT_STORM, prag: "stres, haos", unghi: "Spune ce simt oamenii.")
        🔹(cheie: @T_AGT_KATE, stage: "termene, livrare", unghi: "Spune ce se poate livra.")
        🔹(cheie: @T_AGT_SHAW, prag: "bani, profit")
    }
    🛰️(canal: "Ședința", id: @T_LST_SEDINTA) [ @T_TAB_MEMBRI ]

    📑(fragment: "Membru", id: @T_FRG_MEMBRU) {
        📥(parametru: "prag") [ "threshold", "stage" ]
        📥(param: "unghi", valoare: "Din perspectiva ta.")
        ⚓️(eveniment: "COUNCIL", condiție: @INPUT ≈ @ARGS::@PRAG) {
            ➡️ 💬(tip: "Note", către: @T_AGT_CYPHER) {
                📝[ "Biletul tău, o frază.", @ARGS::@UNGHI ]
            }
        }
    }
    @T_FRG_MEMBRU(fiecare: @T_TAB_MEMBRI)

    👤(rol: @T_AGT_WADE) {
        ⚓️(eveniment: "COUNCIL_END") {
            ➡️ 💬(tip: "Reply", către: @USER) { 📂[ "gluma ședinței" ] }
        }
    }
}
`;

const CYPHER = `    🔀(la: "INPUT") {
        ⚓️(condiție: @INPUT ~ "ședință") {
            ➡️ 📡(eveniment: "COUNCIL", canal: @T_LST_SEDINTA, max: 2)
            ➡️ 💬(tip: "Reply", către: @USER) { 📝[ "Compilează biletele." ] }
            ➡️ 📡(eveniment: "COUNCIL_END")
        }
    }
`;

/** Trierea dă scorurile din `scores`; biletele spun cine le-a scris și ce unghi au primit. */
function llm(scores: Record<string, number>) {
  const calls: CompletionRequest[] = [];
  const provider: LlmProvider & { usage: UsageMeter } = {
    name: "test",
    usage: new UsageMeter(),
    async complete(req) {
      calls.push(req);
      const user = req.messages.at(-1)!.content;
      if (req.purpose === "triere") {
        const descriptions = [...user.matchAll(/^(\d+)\. (.+)$/gm)];
        return JSON.stringify({
          matches: descriptions.map((m) => ({
            i: Number(m[1]),
            score: scores[m[2]!] ?? 0,
          })),
        });
      }
      const system = req.messages[0]!.content;
      if (req.purpose === "bilet") {
        const who = /^Ești (.+)\.$/m.exec(system)?.[1];
        const angle = /Instrucțiune: (Spune .+|Din .+)$/m.exec(system)?.[1];
        return `${who}: ${angle}`;
      }
      return "sinteza";
    },
  };
  return { provider, calls };
}

describe("funcții și tabele", () => {
  it("ședința: o funcție aplicată pe fiecare rând al unui tabel, cu chei în română", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": INDEX,
        "sedinta.kn": SEDINTA,
        "agents/cypher.kn": agent("Cypher", CYPHER),
        "agents/storm.kn": agent("Storm"),
        "agents/kate.kn": agent("Kate"),
        "agents/shaw.kn": agent("Shaw"),
        "agents/wade.kn": agent("Wade"),
      }),
    );
    assert.deepEqual(ws.problems, []);
    // fiecare membru are regula lui, ca rol; canalul își ia abonații din tabel
    for (const name of ["storm", "kate", "shaw"])
      assert.deepEqual(ws.findAgent(name)!.events(ws), ["COUNCIL"]);

    const { provider, calls } = llm({
      "stres, haos": 0.7,
      "termene, livrare": 0.9,
      "bani, profit": 0.6,
    });
    const rt = new Runtime(ws, { llm: provider, defaultModel: "t" });
    const r = await rt.input(
      ws.findAgent("cypher")!,
      "ședință: lansarea e vineri",
    );
    assert.deepEqual(
      r.messages.map((m) => `${m.from} → ${m.to}: ${m.text}`),
      [
        "Cypher → utilizator: sinteza",
        "Storm → Cypher: Storm: Spune ce simt oamenii.",
        "Kate → Cypher: Kate: Spune ce se poate livra.",
        "Wade → utilizator: gluma ședinței",
      ],
    );
    // pragurile au ajuns în triere așa cum sunt în tabel (Kate: „stage”, alias pentru prag)
    const triage = calls.find((c) => c.purpose === "triere")!;
    const asked = triage.messages.at(-1)!.content;
    for (const prag of ["stres, haos", "termene, livrare", "bani, profit"])
      assert.ok(asked.includes(prag), prag);
    // fragmentul-șablon nu intră în identitatea nimănui
    const note = calls.find((c) => c.purpose === "bilet")!;
    assert.doesNotMatch(note.messages[0]!.content, /Membru/);
  });

  it("un apel cu ➡️ rulează pașii cu argumentele de acum; fiecare rând al cărui cheie e un agent vorbește el", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `📄(paper: "W", id: @W) {
    📄(paper: "Agenți", file: "agents/")
    📄(paper: "Scena", file: "scena.kn")
}
`,
        "scena.kn": `➡️ 📄(paper: "Scena", id: @T_PAP_SCENA) {
    🗂️(table: "Replici", id: @T_TAB_REPLICI) {
        🔹(key: @T_AGT_STORM, text: "fulger")
        🔹(key: @T_AGT_KATE, text: "prin perete")
    }
    📑(fragment: "Spune", id: @T_FRG_SPUNE) {
        ➡️ 💬(type: "Reply", to: @USER) { 📂[ @ARGS::@TEXT ] }
    }
    ➡️ @T_FRG_SPUNE(text: "început")
    ➡️ @T_FRG_SPUNE(each: @T_TAB_REPLICI)
}
`,
        "agents/storm.kn": agent("Storm"),
        "agents/kate.kn": agent("Kate"),
      }),
    );
    assert.deepEqual(ws.problems, []);
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    const r = await rt.run(ws.entities.get("T_PAP_SCENA")!);
    assert.deepEqual(
      r.messages.slice(1).map((m) => `${m.from}: ${m.text}`),
      ["Storm: fulger", "Kate: prin perete"],
    );
    assert.equal(r.messages[0]!.text, "început");
    assert.ok(
      r.trace.some((t) => t.includes('➡️ @T_FRG_SPUNE(text: "început")')),
    );
  });

  it("@TABEL::@CHEIE::@COLOANĂ citește un rând; cheia poate veni și din execuție", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `➡️ 📄(paper: "W", id: @W) {
    🗂️(tabel: "Ture", id: @T_TAB_TURE) {
        🔹(cheie: "dimineata", pas: "alergare")
        🔹(cheie: "seara", pas: "citit")
    }
    📌(variabilă: "MOMENT", valoare: "seara")
    ➡️ 📌(variabilă: "FIX", valoare: @T_TAB_TURE::@DIMINEATA::@PAS)
    ➡️ 📌(variabilă: "ACUM", valoare: @T_TAB_TURE::@SELF::@MOMENT::@PAS)
    ➡️ 📌(variabilă: "ARE", valoare: @T_TAB_TURE::@SEARA)
    ➡️ 📌(variabilă: "LIPSA", valoare: @T_TAB_TURE::@NOAPTEA::@PAS == "citit")
}
`,
      }),
    );
    // o cheie scrisă direct, care nu e în tabel: probabil o greșeală (dar nu oprește nimic)
    assert.deepEqual(ws.problems, [
      "index.kn:10: @T_TAB_TURE::@NOAPTEA::@PAS: «NOAPTEA» nu e în Ture (are: dimineata, seara)",
    ]);
    const rt = new Runtime(ws, { llm: new MockProvider(), defaultModel: "t" });
    await rt.run(ws.entities.get("W")!);
    assert.deepEqual(rt.stateOf("W"), {
      MOMENT: "seara",
      FIX: "alergare",
      ACUM: "citit",
      ARE: true,
      LIPSA: false,
    });
  });

  it("o legătură spre un id care nu există e o problemă la încărcare", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `📄(paper: "W", id: @W) {
    📄(paper: "Agenți", file: "agents/")
    🧠(concept: "Porți", id: @T_CON_PORTI) {
        🔗(tip: "Guvernat de") [ @T_AGT_STORM, @T_AGT_NIMENI ]
    }
    🗂️(tabel: "Sprijin", id: @T_TAB_SPRIJIN) {
        🔹(cheie: @LOCAL, sursa: @T_AGT_FANTOMA, prag: @INPUT)
    }
}
`,
        "agents/storm.kn": agent(
          "Storm",
          `    🔀(on: "INPUT") {
        ⚓️ { ➡️ 💬(type: "Reply", to: @T_AGT_LIPSA) { 📝[ "x" ] } }
    }
`,
        ),
      }),
    );
    assert.deepEqual(
      ws.problems.map((p) => p.replace(/^.*?: /, "")).sort(),
      [
        "sursa: @T_AGT_FANTOMA nu există (legătură ruptă)",
        "to: @T_AGT_LIPSA nu există (legătură ruptă)",
        "🔗 @T_AGT_NIMENI nu există (legătură ruptă)",
      ].sort(),
    );
  });

  it("pași într-o fațetă și ref-uri compuse care nu duc nicăieri sunt probleme", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `📄(paper: "W", id: @W) {
    📄(paper: "Agenți", file: "agents/")
}
`,
        "agents/storm.kn": agent(
          "Storm",
          `    📌(set: "RANG", value: "Gold")
    🔀(on: "INPUT") {
        ⚓️(condition: @REPLY::@FROM == @USER or @INPUT has @T_CON_NIMIC or @RANG == "Gold") {
            ➡️ 🔁(each: @W) {
                ➡️ 💬(type: "Reply", to: @USER) { 📝[ "x" ] }
            }
            ➡️ 🚀(action: "pas narativ, fără pași în el")
        }
    }
`,
        ),
      }),
    );
    assert.deepEqual(
      ws.problems.map((p) => p.replace(/^.*?:\d+: /, "")).sort(),
      [
        "condition: has @T_CON_NIMIC nu există (legătură ruptă)",
        "condition: în @REPLY::@FROM, @REPLY nu există (legătură ruptă)",
        "pașii ➡️ din 🔁 nu rulează: runtime-ul intră doar în 👤 📄 📑 🧠 📌 📡 💬 🧬 🔀 ⚓",
      ],
    );
  });

  it("RECALL aduce un tabel cu numele agenților, nu cu id-urile lor", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `📄(paper: "W", id: @W) {
    📄(paper: "Agenți", file: "agents/")
    🗂️(table: "Cine ce face", id: @T_TAB_ROLURI) {
        🔹(key: @T_AGT_STORM, rol_in_echipa: "liniștește")
    }
}
`,
        "agents/storm.kn": agent(
          "Storm",
          `    🔀(on: "INPUT") {
        ⚓️ {
            ➡️ 🧬(op: "RECALL", target: @T_TAB_ROLURI)
            ➡️ 💬(type: "Reply", to: @USER) { 📝[ "Spune." ] }
        }
    }
`,
        ),
      }),
    );
    const calls: CompletionRequest[] = [];
    const provider = new MockProvider();
    const complete = provider.complete.bind(provider);
    provider.complete = (req) => {
      calls.push(req);
      return complete(req);
    };
    const rt = new Runtime(ws, { llm: provider, defaultModel: "t" });
    await rt.input(ws.findAgent("storm")!, "cine ce face?");
    const system = calls[0]!.messages[0]!.content;
    assert.match(system, /Storm: rol_in_echipa: liniștește/);
  });

  it("pentru: @AGENT aplică funcția doar pentru el, cu argumentele date direct", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": INDEX,
        "sedinta.kn": `📄(paper: "Ședința", id: @T_PAP_SEDINTA) {
    📑(fragment: "Membru", id: @T_FRG_MEMBRU) {
        📥(parameter: "prag") [ "threshold" ]
        ⚓️(eveniment: "COUNCIL", condiție: @INPUT ≈ @ARGS::@PRAG) {
            ➡️ 📌(variabilă: "CINE", valoare: @ARGS::@KEY)
        }
    }
    @T_FRG_MEMBRU(pentru: @T_AGT_SHAW, threshold: "bani, profit")
    @T_FRG_MEMBRU(for: @T_AGT_KATE, prag: "termene")
    @T_FRG_MEMBRU(pentru: @T_PAP_SEDINTA, prag: "x")
}
`,
        "agents/shaw.kn": agent("Shaw"),
        "agents/kate.kn": agent("Kate"),
        "agents/storm.kn": agent("Storm"),
      }),
    );
    assert.deepEqual(ws.problems, [
      "sedinta.kn:10: for: @T_PAP_SEDINTA nu e un agent",
    ]);
    assert.deepEqual(ws.findAgent("shaw")!.events(ws), ["COUNCIL"]);
    assert.deepEqual(ws.findAgent("kate")!.events(ws), ["COUNCIL"]);
    assert.deepEqual(ws.findAgent("storm")!.events(ws), []);
    // regula e a lui Shaw: @ARGS::@KEY e chiar el
    const rule = ws.rolesOf(ws.findAgent("shaw")!)[0]!;
    assert.match(JSON.stringify(rule), /"T_AGT_SHAW"/);
    assert.match(JSON.stringify(rule), /bani, profit/);
  });

  it("problemele unui apel apar la încărcare", async () => {
    const ws = await loadWorkspace(
      workspace({
        "index.kn": `📄(paper: "W", id: @W) {
    🗂️(table: "T", id: @T_TAB) { 🔹(key: "a") }
    📑(fragment: "Cu parametri", id: @T_FRG_P) {
        📥(param: "prag")
        📝[ @ARGS::@PRAG ]
    }
    📑(fragment: "Fără declarații", id: @T_FRG_LIBER) {
        📝[ @ARGS::@CEVA ]
    }
    📑(fragment: "Buclă", id: @T_FRG_BUCLA) {
        @T_FRG_BUCLA(x: 1)
    }
    @T_FRG_P(prag: "a", altceva: "b")
    @T_FRG_P()
    @T_FRG_LIBER(nimic: 1)
    @W(x: 1)
    @T_FRG_P(each: @W)
    ⚓️(event: "A", eveniment: "B")
}
`,
      }),
    );
    const problems = ws.problems.join("\n");
    assert.match(problems, /@T_FRG_P nu are parametrul «altceva»/);
    assert.match(problems, /@T_FRG_P cere parametrul «prag»/);
    assert.match(problems, /lipsește argumentul «CEVA»/);
    assert.match(problems, /@W e un program 📄: se cheamă ca pas, ➡️ @W/);
    assert.match(problems, /each: @W nu e un tabel/);
    assert.match(problems, /@T_FRG_BUCLA se cheamă pe sine/);
    assert.match(problems, /«eveniment» spune același lucru ca altul/);
  });
});

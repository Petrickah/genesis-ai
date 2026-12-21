import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";
import {
  loadWorkspace,
  TYPES_FILE,
  workspaceTypes,
  writeWorkspaceTypes,
} from "../src/index.ts";

const ROOT = new URL("../../../", import.meta.url);

/** Un workspace cu fațete imbricate, o funcție, un zar și o operație, toate cu cod. */
const SCHEMAS = `📄(paper: "Workspace", id: @WORKSPACE) {
    🧱(facet: "Fișă", emoji: "⚙️", file: "cod.ts") {
        📝[ "Fișa unui document." ]
        📥(param: "title", type: "text", required: true, doc: "Titlul.")
        🧱(facet: "Pază", emoji: "🛡️", strict: true) {
            📥(param: "nivel", type: "text", required: true) {
                🔹(key: "common", doc: "Comun")
                🔹(key: "omega", doc: "Omega")
            }
            📥(data: "ref", doc: "Cine păzește")
        }
    }
    🧱(function: "modificator", file: "cod.ts") {
        📥(param: "scor", type: "number", required: true)
    }
    🧱(dice: "portal", file: "cod.ts")
    🧱(op: "OPEN_GATE", file: "cod.ts") {
        📥(param: "gate", type: "ref", required: true, doc: "Poarta.")
    }

    👤(agent: "Storm", id: @KRK_AGT_STORM)
    🧠(concept: "Porțile", id: @KRK_CON_PORTI) {
        ⚙️(title: "Porțile Krakoa") {
            🛡️(nivel: "omega")
        }
    }
}
`;

/** Codul, scris doar pe tipurile din genesis.d.ts. */
const CODE = `import type { Die, Facet, Fn, Op } from "./genesis.d.ts";

export const fisa: Facet<"Fișă"> = {
  check(f) {
    const paza = f.facets.paza;
    if (paza?.args.nivel === "omega" && !paza.data.length)
      return "un document omega are nevoie de cine îl păzește";
  },
  text(f) {
    return \`Fișa „\${f.args.title}”\`;
  },
  async run(ctx, f) {
    await f.set("VAZUT", ctx.turn);
    return "success";
  },
};

export const modificator: Fn<"modificator"> = (_ctx, scor) => Math.floor((scor - 10) / 2);
export const portal: Die<"portal"> = (ctx) => ({ total: ctx.die(6), tags: ["deschis"] });
export const openGate: Op<"OPEN_GATE"> = async (ctx, args) => {
  ctx.log(\`poarta \${args.gate}\`);
};
`;

/** Erorile compilatorului TypeScript pentru fișierele date. */
function compile(files: string[]): string[] {
  const program = ts.createProgram(files, {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    allowImportingTsExtensions: true,
    skipLibCheck: false,
    types: [],
  });
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}

describe("genesis.d.ts: tipurile pentru codul workspace-ului", () => {
  it("se generează din scheme, se compilează și prinde greșelile de formă", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-types-"));
    writeFileSync(join(dir, "index.kn"), SCHEMAS);
    writeFileSync(join(dir, "cod.ts"), CODE);
    const ws = await loadWorkspace(dir, { code: true });
    // fără genesis.d.ts: o sugestie
    assert.ok(
      ws.issues.some(
        (p) => p.severity === "hint" && /genesis types/.test(p.message),
      ),
    );
    const file = await writeWorkspaceTypes(ws);
    assert.equal(file, join(dir, TYPES_FILE));
    const text = readFileSync(file!, "utf8");
    assert.match(text, /export interface FisaFacet \{/);
    assert.match(text, /nivel: "common" \| "omega";/); // strict: doar valorile din 🔹
    assert.match(text, /title: string;/);
    assert.match(text, /paza: PazaFacet;/);
    assert.match(text, /modificator: \[scor: number\];/);
    assert.match(
      text,
      /OPEN_GATE: \{\n\s+\/\*\* Poarta\. \*\/\n\s+gate: string;/,
    );
    assert.deepEqual(compile([join(dir, "cod.ts")]), []);

    // o greșeală de formă: TypeScript o prinde înainte de rulare
    writeFileSync(
      join(dir, "gresit.ts"),
      `import type { Facet } from "./genesis.d.ts";
export const fisa: Facet<"Fișă"> = { text: (f) => f.facets.paza?.args.nivel === "secret" ? "" : f.args.titlu };
`,
    );
    const errors = compile([join(dir, "gresit.ts")]).join("\n");
    assert.match(errors, /"secret"/);
    assert.match(errors, /titlu/);
  });

  it("check(f) vede fațetele din corp; genesis check spune când tipurile au rămas în urmă", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-types-"));
    writeFileSync(join(dir, "index.kn"), SCHEMAS);
    writeFileSync(join(dir, "cod.ts"), CODE);
    const ws = await loadWorkspace(dir, { code: true });
    assert.ok(
      ws.issues.some((p) =>
        /un document omega are nevoie de cine îl păzește/.test(p.message),
      ),
      JSON.stringify(ws.issues),
    );
    await writeWorkspaceTypes(ws);
    const fresh = await loadWorkspace(dir);
    assert.ok(
      !fresh.issues.some(
        (p) => p.file === TYPES_FILE || /genesis types/.test(p.message),
      ),
    );
    // o schemă nouă: fișierul a rămas în urmă
    writeFileSync(
      join(dir, "index.kn"),
      SCHEMAS.replace(
        `📥(param: "title"`,
        `📥(param: "autor", type: "text")\n        📥(param: "title"`,
      ),
    );
    const stale = await loadWorkspace(dir);
    assert.ok(
      stale.issues.some(
        (p) => p.severity === "warning" && /a rămas în urmă/.test(p.message),
      ),
    );
  });

  it("un parametru numit ca un alias de limbaj e semnalat (date → data)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "genesis-types-"));
    writeFileSync(
      join(dir, "index.kn"),
      `🧱(facet: "Timp", emoji: "⏱️") {
    📥(param: "date", type: "text")
}
`,
    );
    const ws = await loadWorkspace(dir);
    assert.ok(
      ws.issues.some((p) =>
        /«date» e un alt nume al cheii de limbaj «data»/.test(p.message),
      ),
    );
  });

  it("genesis.d.ts din exemplele repo-ului e la zi (node packages/cli/src/main.ts types <dosar>)", async () => {
    for (const example of ["docs/examples", "docs/ttrpg"]) {
      const root = new URL(`${example}/`, ROOT).pathname;
      const ws = await loadWorkspace(root);
      assert.equal(
        readFileSync(join(root, TYPES_FILE), "utf8"),
        workspaceTypes(ws.language),
        `${example}/${TYPES_FILE}`,
      );
    }
  });
});

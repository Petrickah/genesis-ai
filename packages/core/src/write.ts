// WRITE: o notiță, din mijlocul conversației. Modul îl dă locul (`in:`):
//
//   memoria (implicit, sau `in:` habitatul cu memorie: true): o amintire 🧠 în memorie;
//   alt habitat (`in: @GAMING`, `in: @HABITAT` = cel activ): o notiță .md în dosarul lui,
//     cu frontmatter, pe care /index add (sau direct: true) o pune în indexul habitatului.
//
//   🧬(op: "WRITE")                     ciornă în drafts/memorie/ (o accepți cu /amintiri)
//   🧬(op: "WRITE", direct: true)       direct în memorie
//   🧬(op: "WRITE", grup: @MV_PAP_X)    în grupul ales de tine, nu de LLM
//   🧬(op: "WRITE", text: "...")        ce se notează (implicit: mesajul și ce s-a spus înainte)
//
// Unde se scrie decide codul (habitatul cu `memorie: true`), nu LLM-ul: el primește mesajul
// și răspunde doar cu JSON (titlu, text, chei, legături), iar codul face din JSON KN valid,
// la fel ca la propunerile de la salvarea sesiunii (memory.ts).
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getId } from "@genesis/kn-dsl";
import { indexNote } from "./frontmatter.ts";
import { DryRunProvider, type ChatMessage } from "./llm.ts";
import {
  acceptMemoryDrafts,
  draftPoint,
  listMemoryDrafts,
  memorySlug,
  openMemory,
  RELATIONS,
  type Memory,
  type ProposedPoint,
} from "./memory.ts";
import type { StateValue } from "./prompt.ts";
import type { OpContext, OpHandler, Status } from "./runtime.ts";
import { titleOf } from "./workspace.ts";

/** Marcajul cererii, după care o recunoaște și mock-ul. */
export const WRITE_FORMAT = "Format: răspunde doar cu JSON, o notiță:";

/** Câte rânduri din jurnal primește LLM-ul, ca să știe despre ce e vorba. */
const RECENT = 8;

export const write: OpHandler = async (ctx, args) => {
  const ws = ctx.workspace;
  const memory = await openMemory(ws);
  const target =
    args.in === undefined ? undefined : String(args.in).replace(/^@/, "");
  if (target && (!memory || target !== getRootId(memory)))
    return writeNote(ctx, args, target);
  if (!memory) {
    ctx.log("✍️ WRITE: workspace-ul n-are memorie (un 📄 cu memorie: true)");
    return "failure";
  }
  const direct = args.direct === true || args.direct === "true";
  const groups = memory.groups.filter((g) => !g.digests);
  const fixed =
    args.grup === undefined && args.group === undefined
      ? undefined
      : groups.findIndex(
          (g) => g.id === String(args.grup ?? args.group).replace(/^@/, ""),
        );
  if (fixed === -1) {
    ctx.log(
      `✍️ WRITE: grupul ${String(args.grup ?? args.group)} nu e în memorie`,
    );
    return "failure";
  }
  const what =
    args.text === undefined ? ctx.input : String(args.text) || ctx.input;
  if (!what.trim()) {
    ctx.log("✍️ WRITE: n-am ce nota (niciun mesaj și niciun text:)");
    return "failure";
  }
  if (ctx.llm instanceof DryRunProvider) {
    ctx.log(
      `✍️ WRITE: ar scrie ${direct ? "direct în memorie" : "o ciornă în drafts/memorie/"} (simulare: nu scrie nimic)`,
    );
    return "success";
  }

  const messages = writeRequest(
    memory,
    what,
    ctx.recent(RECENT),
    fixed === undefined,
  );
  const ask = async (temperature: number) =>
    parsePoint(
      await ctx.llm.complete({
        model: ctx.model,
        temperature,
        purpose: "memorie",
        messages,
      }),
    );
  const point = (await ask(0.2)) ?? (await ask(0));
  if (!point) {
    ctx.log("✍️ WRITE: LLM-ul n-a răspuns cu JSON valid (de două ori)");
    return "failure";
  }
  if (fixed !== undefined) point.group = fixed + 1;
  // un slug care are deja o ciornă primește un număr
  const taken = new Set((await listMemoryDrafts(ws)).map((d) => d.slug));
  const base = typeof point.slug === "string" ? point.slug.trim() : "";
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  point.slug = slug;

  const day = new Date().toISOString().slice(0, 10);
  const who = ctx.self ? (ws.agents.get(ctx.self)?.name ?? ctx.self) : "";
  const draft = await draftPoint(
    ws,
    memory,
    point,
    day,
    who ? `notată de ${who}` : "notată de un program",
  );
  if (typeof draft === "string") {
    ctx.log(`✍️ WRITE: ${draft}`);
    return "failure";
  }
  ctx.log(`✍️ WRITE: ${draft.title} → ${ws.rel(draft.file)}`);
  await ctx.set("NOTITA", draft.title);

  if (!direct) {
    ctx.say(
      `✍️ Ciornă: „${draft.title}”. /amintiri accept ${draft.slug} o pune în memorie, /amintiri respinge ${draft.slug} o aruncă.`,
    );
    return "success";
  }
  const { accepted, failed } = await acceptMemoryDrafts(ws, [draft.slug]);
  if (!accepted.length) {
    ctx.say(
      `✍️ N-am putut-o pune direct în memorie (${failed.join("; ")}); a rămas ciornă: /amintiri accept ${draft.slug}.`,
    );
    return "success";
  }
  ctx.say(
    `✍️ Notat în memorie: „${draft.title}” (@${draft.id}${draft.update ? ", actualizată" : ""}). O găsesc după sens de la următorul /reload.`,
  );
  return "success";
};

// ── Notițe .md într-un habitat ───────────────────────────────────────────

/** Marcajul cererii pentru o notiță de habitat (și pentru mock). */
export const NOTE_FORMAT =
  "Format: răspunde doar cu JSON, o notiță de habitat:";

async function writeNote(
  ctx: OpContext,
  args: Record<string, StateValue>,
  id: string,
): Promise<Status> {
  const ws = ctx.workspace;
  const habitat = ws.habitats.get(id);
  if (!habitat) {
    ctx.log(`✍️ WRITE: in: @${id} nu e un habitat (un 📄 cu index propriu)`);
    return "failure";
  }
  const direct = args.direct === true || args.direct === "true";
  const what =
    args.text === undefined ? ctx.input : String(args.text) || ctx.input;
  if (!what.trim()) {
    ctx.log("✍️ WRITE: n-am ce nota (niciun mesaj și niciun text:)");
    return "failure";
  }
  if (ctx.llm instanceof DryRunProvider) {
    ctx.log(
      `✍️ WRITE: ar scrie o notiță .md în ${habitat.name}${direct ? ", legată în index" : ", nelegată (ciornă)"} (simulare: nu scrie nimic)`,
    );
    return "success";
  }
  const messages = noteRequest(habitat.name, what, ctx.recent(RECENT));
  const ask = async (temperature: number) =>
    parseNote(
      await ctx.llm.complete({
        model: ctx.model,
        temperature,
        purpose: "notiță",
        messages,
      }),
    );
  const note = (await ask(0.2)) ?? (await ask(0));
  if (!note) {
    ctx.log("✍️ WRITE: LLM-ul n-a răspuns cu JSON valid (de două ori)");
    return "failure";
  }
  // id și fișier unice: un număr la coadă, dacă e nevoie
  const dir = dirname(habitat.file);
  let slug = note.slug;
  for (
    let i = 2;
    existsSync(join(dir, `${slug}.md`)) || ws.entities.has(noteId(slug));
    i++
  )
    slug = `${note.slug}-${i}`;
  const file = join(dir, `${slug}.md`);
  const clean = (t: string) => t.replace(/[\r\n]+/g, " ").trim();
  const md = [
    "---",
    `concept: ${clean(note.title)}`,
    `id: ${noteId(slug)}`,
    `keys: [${note.keys.map((k) => clean(k).replace(/,/g, " ")).join(", ")}]`,
    `summary: ${clean(note.summary)}`,
    "---",
    `# ${clean(note.title)}`,
    "",
    note.text.trim(),
    "",
  ].join("\n");
  await mkdir(dir, { recursive: true });
  await writeFile(file, md);
  ctx.log(`✍️ WRITE: ${note.title} → ${ws.rel(file)}`);
  await ctx.set("NOTITA", note.title);
  if (!direct) {
    ctx.say(
      `✍️ Ciornă de notiță în ${habitat.name}: ${ws.rel(file)}. /index add ${ws.rel(file)} o pune în indexul habitatului; dacă n-o vrei, șterge fișierul.`,
    );
    return "success";
  }
  try {
    await indexNote(habitat.file, habitat.id, file);
  } catch (err) {
    ctx.say(
      `✍️ Am scris ${ws.rel(file)}, dar n-am putut-o pune în index (${(err as Error).message}); /index add ${ws.rel(file)}.`,
    );
    return "success";
  }
  ctx.say(
    `✍️ Notiță în ${habitat.name}: „${note.title}” (${ws.rel(file)}, @${noteId(slug)}). O găsesc de la următorul /reload.`,
  );
  return "success";
}

/** `porti-arakko` → `GEN_NOT_PORTI_ARAKKO`. */
function noteId(slug: string): string {
  return `GEN_NOT_${slug.toUpperCase().replace(/-/g, "_")}`;
}

interface Note {
  slug: string;
  title: string;
  keys: string[];
  summary: string;
  text: string;
}

export function noteRequest(
  habitat: string,
  what: string,
  recent: string[],
): ChatMessage[] {
  return [
    {
      role: "system",
      content: [
        `Scrii o notiță pentru habitatul „${habitat}” al unui vault personal: un fișier markdown citit mai târziu de om și de agenți.`,
        "Scrii în limba în care vorbește omul. Textul: markdown, cu ce e de reținut (fapte, pași, decizii), de sine stătător, fără să repovestești conversația.",
        "Titlul: scurt, după el se caută notița. Cheile (keys): 2–5 cuvinte după care ar căuta-o. Rezumatul (summary): o frază.",
        `${NOTE_FORMAT} {"slug":"kebab-case","title":"...","keys":["..."],"summary":"...","text":"markdown"}`,
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        "Ce s-a spus înainte:",
        ...(recent.length ? recent : ["(nimic)"]),
        "",
        `De notat: ${what}`,
      ].join("\n"),
    },
  ];
}

function parseNote(answer: string): Note | null {
  const json = /\{[\s\S]*\}/.exec(answer)?.[0];
  if (!json) return null;
  try {
    const n = JSON.parse(json) as Record<string, unknown>;
    const slug = typeof n.slug === "string" ? n.slug.trim() : "";
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
    if (typeof n.title !== "string" || typeof n.text !== "string") return null;
    return {
      slug,
      title: n.title,
      keys: Array.isArray(n.keys) ? n.keys.map(String) : [],
      summary: typeof n.summary === "string" ? n.summary : n.title,
      text: n.text,
    };
  } catch {
    return null;
  }
}

function getRootId(memory: Memory): string {
  return getId(memory.root) ?? "";
}

/** Cererea pentru LLM: ce e de notat, ce s-a spus înainte, grupurile și ce există deja. */
export function writeRequest(
  memory: Memory,
  what: string,
  recent: string[],
  chooseGroup: boolean,
): ChatMessage[] {
  const groups = memory.groups.filter((g) => !g.digests);
  return [
    {
      role: "system",
      content: [
        "Ții memoria pe termen lung a unui om. Ți-a cerut să notezi ceva: scrii o singură amintire.",
        "Scrii în limba amintirilor existente. Textul: faptul de ținut minte, dens și de sine stătător (se citește fără conversație), fără citate lungi.",
        "Titlul: scurt, ca să fie găsit după sens. Cheile (tags): 2–5 cuvinte după care l-ar căuta.",
        "Dacă e o schimbare a unei amintiri existente, folosește slug-ul ei: devine o actualizare.",
        `relations = legături spre slug-uri existente, de tip ${Object.keys(RELATIONS).join(", ")}; de obicei niciuna.`,
        ...(chooseGroup ? ["group = numărul grupului potrivit."] : []),
        `${WRITE_FORMAT} {"slug":"kebab-case","title":"...","text":"...",${chooseGroup ? '"group":1,' : ""}"tags":["..."],"relations":[{"type":"derived_from","target":"slug"}]}`,
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        ...(chooseGroup
          ? ["Grupurile:", ...groups.map((g, i) => `${i + 1}. ${g.title}`), ""]
          : []),
        "Memoria (slug: titlu):",
        ...[...memory.items.entries()]
          .filter(([, v]) => !v.group.digests)
          .map(([id, v]) => `${memorySlug(memory, id)}: ${titleOf(v.cmd)}`),
        "",
        "Ce s-a spus înainte:",
        ...(recent.length ? recent : ["(nimic)"]),
        "",
        `De notat: ${what}`,
      ].join("\n"),
    },
  ];
}

function parsePoint(answer: string): ProposedPoint | null {
  const json = /\{[\s\S]*\}/.exec(answer)?.[0];
  if (!json) return null;
  try {
    const p = JSON.parse(json) as ProposedPoint;
    return typeof p === "object" && p ? p : null;
  } catch {
    return null;
  }
}

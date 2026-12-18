// WRITE: o notiță în memoria pe termen lung, din mijlocul conversației.
//
//   🧬(op: "WRITE")                     ciornă în drafts/memorie/ (o accepți cu /amintiri)
//   🧬(op: "WRITE", direct: true)       direct în memorie
//   🧬(op: "WRITE", grup: @MV_PAP_X)    în grupul ales de tine, nu de LLM
//   🧬(op: "WRITE", text: "...")        ce se notează (implicit: mesajul și ce s-a spus înainte)
//
// Unde se scrie decide codul (habitatul cu `memorie: true`), nu LLM-ul: el primește mesajul
// și răspunde doar cu JSON (titlu, text, chei, legături), iar codul face din JSON KN valid,
// la fel ca la propunerile de la salvarea sesiunii (memory.ts).
import { getId } from "@genesis/kn-dsl";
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
import type { OpHandler } from "./runtime.ts";
import { titleOf } from "./workspace.ts";

/** Marcajul cererii, după care o recunoaște și mock-ul. */
export const WRITE_FORMAT = "Format: răspunde doar cu JSON, o notiță:";

/** Câte rânduri din jurnal primește LLM-ul, ca să știe despre ce e vorba. */
const RECENT = 8;

export const write: OpHandler = async (ctx, args) => {
  const ws = ctx.workspace;
  const memory = await openMemory(ws);
  if (!memory) {
    ctx.log("✍️ WRITE: workspace-ul n-are memorie (un 📄 cu memorie: true)");
    return "failure";
  }
  const target = args.in === undefined ? undefined : String(args.in);
  if (target && target.replace(/^@/, "") !== getRootId(memory)) {
    ctx.log(
      `✍️ WRITE: scrie doar în memorie (@${getRootId(memory)}), nu în ${target}`,
    );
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

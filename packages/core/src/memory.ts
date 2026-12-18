// Memoria pe termen lung: un habitat marcat cu `memorie: true`, în care fiecare amintire e un
// 🧠 cu legături 🔗. LLM-ul nu scrie KN: la salvarea sesiunii propune, în JSON, rezumatul
// sesiunii și cel mult câteva amintiri noi (MEMORY_FORMAT). Codul scrie rezumatul direct în
// memorie, iar amintirile ca ciorne în drafts/memorie/, pe care le accepți sau le respingi.
// Redenumirea și ștergerea lucrează pe AST și țin legăturile celorlalte amintiri în ordine.
import { existsSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import {
  canonicalKey,
  getAttr,
  getId,
  isRef,
  parse,
  print,
  type Command,
  type Node,
  type Program,
  type Value,
} from "@genesis/kn-dsl";
import type { LlmProvider } from "./llm.ts";
import type { Runtime } from "./runtime.ts";
import {
  MATCH_THRESHOLD,
  matchRequest,
  parseMatches,
  type Match,
} from "./semantic.ts";
import { commandsOf, E, keysOf, titleOf, type Workspace } from "./workspace.ts";

export const MEMORY_DRAFTS = join("drafts", "memorie");
const REJECTED = "respinse";
/** Ce cere LLM-ul: marcajul după care îl recunoaște și mock-ul. */
export const MEMORY_FORMAT = "Format: răspunde doar cu JSON, memoria:";
/** Câte amintiri noi poate propune o sesiune. */
export const MEMORY_PROPOSE_MAX = 2;
/** De la câte mesaje ale utilizatorului are o sesiune ce lăsa în memorie. */
export const MEMORY_MIN_TURNS = 4;
const MAX_TRANSCRIPT = 16000;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Relațiile, cu numele lor din KN (și din Qdrant, de unde au venit). */
export const RELATIONS: Record<string, string> = {
  triggered_by: "Declanșat de",
  mitigated_by: "Atenuat de",
  derived_from: "Derivat din",
  contextual_anchor: "Ancorat în",
};
const LENSES = "Lentile";

/** Memoria, citită din fișierul ei: AST-ul de scris înapoi și ce e în el. */
export interface Memory {
  file: string;
  program: Program;
  root: Command;
  /** Prefixul id-urilor: `MV` în `@MV_CTX_X`. */
  prefix: string;
  groups: Group[];
  /** Amintirile, după id. */
  items: Map<string, { cmd: Command; group: Group }>;
}

export interface Group {
  id: string;
  title: string;
  cmd: Command;
  /** Aici stau rezumatele de sesiune (`rezumate: true`). */
  digests: boolean;
}

/** O ciornă din drafts/memorie/. */
export interface MemoryDraft {
  file: string;
  slug: string;
  id: string;
  title: string;
  /** Înlocuiește o amintire care există. */
  update: boolean;
}

/** Ce a rămas după o sesiune: rezumatul scris și ciornele propuse. */
export interface MemoryProposal {
  digest?: { id: string; title: string; update: boolean };
  drafts: MemoryDraft[];
  /** Propuneri lăsate deoparte și de ce. */
  skipped: string[];
}

const truthy = (v: unknown) => v === true || v === "true";

/** Memoria workspace-ului: habitatul cu `memorie: true` (sau `memory: true`), dacă există. */
export async function openMemory(ws: Workspace): Promise<Memory | null> {
  const entity = [...ws.entities.values()].find(
    (e) => e.cmd.emoji === E.paper && truthy(getAttr(e.cmd, "memory")),
  );
  if (!entity) return null;
  const file = ws.fileOf(entity.cmd);
  const program = parse(await readFile(file, "utf8"), ws.rel(file));
  const root = findById(program.body, entity.id);
  if (!root) return null;
  const prefix =
    typeof getAttr(root, "prefix") === "string"
      ? String(getAttr(root, "prefix"))
      : "MEM";
  const groups: Group[] = [];
  const items = new Map<string, { cmd: Command; group: Group }>();
  const visit = (nodes: Node[], group: Group | null) => {
    for (const cmd of commandsOf(nodes)) {
      if (cmd.emoji === E.paper) {
        const g: Group = {
          id: getId(cmd) ?? "",
          title: titleOf(cmd),
          cmd,
          digests: truthy(getAttr(cmd, "digests")),
        };
        groups.push(g);
        visit(cmd.body ?? [], g);
      } else if (cmd.emoji === E.concept && group) {
        const id = getId(cmd);
        if (id) items.set(id, { cmd, group });
      }
    }
  };
  visit(root.body ?? [], null);
  return { file, program, root, prefix, groups, items };
}

function findById(nodes: Node[], id: string): Command | undefined {
  for (const cmd of commandsOf(nodes)) {
    if (getId(cmd) === id) return cmd;
    const inner = findById(cmd.body ?? [], id);
    if (inner) return inner;
  }
  return undefined;
}

/** `ctx-gram-engine` → `MV_CTX_GRAM_ENGINE`. */
export function memoryId(memory: Memory, slug: string): string {
  return `${memory.prefix}_${slug.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`;
}

/** `MV_CTX_GRAM_ENGINE` → `ctx-gram-engine`. */
export function memorySlug(memory: Memory, id: string): string {
  return id
    .replace(new RegExp(`^${memory.prefix}_`), "")
    .toLowerCase()
    .replace(/_/g, "-");
}

/** O amintire după slug sau id (`ctx-x`, `MV_CTX_X`, `@MV_CTX_X`). */
export function resolveMemory(
  memory: Memory,
  name: string,
): string | undefined {
  const bare = name.replace(/^@/, "");
  if (memory.items.has(bare)) return bare;
  const id = memoryId(memory, bare.toLowerCase());
  return memory.items.has(id) ? id : undefined;
}

async function save(memory: Memory): Promise<void> {
  const text = print(memory.program);
  parse(text, memory.file); // trebuie să se poată citi înapoi
  await writeFile(memory.file, text);
}

// ── Căutare ──────────────────────────────────────────────────────────────

/** Amintirile despre un text, după sens (ca `RECALL ... sens: true`), cu scor. */
export async function searchMemory(
  memory: Memory,
  text: string,
  llm: LlmProvider,
  model: string,
): Promise<{ id: string; title: string; match: Match }[]> {
  const ids = [...memory.items.keys()];
  const titles = ids.map((id) => {
    const cmd = memory.items.get(id)!.cmd;
    const keys = keysOf(cmd);
    return `${titleOf(cmd)}${keys.length ? ` (${keys.join(", ")})` : ""}`;
  });
  const answer = await llm.complete({
    model,
    messages: matchRequest(text, titles, "recall"),
    temperature: 0,
    purpose: "triere",
  });
  return parseMatches(answer, ids.length)
    .map((match, i) => ({ id: ids[i]!, title: titles[i]!, match }))
    .filter((x) => x.match.score >= MATCH_THRESHOLD)
    .sort((a, b) => b.match.score - a.match.score);
}

// ── Propunerea de la finalul sesiunii ────────────────────────────────────

/**
 * O amintire propusă (JSON de la LLM) devine ciornă în drafts/memorie/. Întoarce ciorna,
 * sau de ce n-a putut (slug invalid, fără text). `origin` apare în antetul ciornei.
 */
export async function draftPoint(
  ws: Workspace,
  memory: Memory,
  p: ProposedPoint,
  day: string,
  origin: string,
): Promise<MemoryDraft | string> {
  const slug = typeof p.slug === "string" ? p.slug.trim() : "";
  if (!SLUG.test(slug)) return `slug invalid: ${String(p.slug)}`;
  if (typeof p.title !== "string" || typeof p.text !== "string")
    return `${slug}: fără titlu sau text`;
  const groups = memory.groups.filter((g) => !g.digests);
  const id = memoryId(memory, slug);
  const existing = memory.items.get(id);
  const group =
    groups[Number(p.group) - 1] ?? existing?.group ?? groups[0] ?? null;
  const relations = Array.isArray(p.relations) ? p.relations : [];
  const links = new Map<string, Value[]>();
  for (const r of relations as { type?: unknown; target?: unknown }[]) {
    const label = RELATIONS[String(r.type)];
    const target = resolveMemory(memory, String(r.target ?? ""));
    if (!label || !target || target === id) continue;
    links.set(label, [...(links.get(label) ?? []), { ref: [target] }]);
  }
  const lenses = (Array.isArray(p.lenses) ? p.lenses : [])
    .map((name) => ws.findAgent(String(name))?.key)
    .filter((k): k is string => !!k)
    .map((k): Value => ({ ref: [k] }));
  const tags = (Array.isArray(p.tags) ? p.tags : []).map(String).join(", ");
  const cmd = memoryCommand({
    title: p.title.trim(),
    id,
    text: p.text.trim(),
    day,
    attrs: [
      ...(group?.id ? [{ key: "grup", value: { ref: [group.id] } }] : []),
      ...(tags ? [{ key: "etichete", value: tags }] : []),
    ],
    links: [...links, ...(lenses.length ? [[LENSES, lenses] as const] : [])],
  });
  const file = await writeDraft(ws, slug, cmd, origin, !!existing);
  return { file, slug, id, title: p.title.trim(), update: !!existing };
}

export interface ProposedPoint {
  slug?: unknown;
  title?: unknown;
  text?: unknown;
  group?: unknown;
  tags?: unknown;
  lenses?: unknown;
  relations?: unknown;
}

/** Câte mesaje a scris utilizatorul în sesiune. */
export function userTurns(rt: Runtime): number {
  return rt.journal.filter((j) => /^utilizator → /.test(j.text)).length;
}

export function memoryRequest(
  memory: Memory,
  transcript: string,
  previousDigest: string | undefined,
  pending: string[],
  rejected: string[],
): { role: "system" | "user"; content: string }[] {
  const groups = memory.groups.filter((g) => !g.digests);
  return [
    {
      role: "system",
      content: [
        "Ții memoria pe termen lung a unui om. Primești jurnalul unei sesiuni și ce știi deja despre el.",
        "Scrii totul în limba amintirilor existente, chiar dacă sesiunea e în altă limbă.",
        "1. Rezumatul sesiunii: un titlu scurt și 3–8 fraze despre ce s-a discutat, ce s-a decis și ce a rămas deschis. Dacă există un rezumat de dinainte al aceleiași sesiuni, îl completezi.",
        `2. Cel mult ${MEMORY_PROPOSE_MAX} amintiri noi: fapte durabile despre om (decizii, proiecte, preferințe, tipare), nu conversația. De obicei nicio amintire nouă.`,
        "   Nu propune ce e deja în memorie, în ciorne sau printre cele respinse. Ca să schimbi o amintire existentă, folosește slug-ul ei: devine o actualizare.",
        "   Textul: dens, de sine stătător, fără citate lungi.",
        `   group = numărul grupului; relations = legături spre slug-uri existente, de tip ${Object.keys(RELATIONS).join(", ")}; lenses = membrii Consiliului potriviți (nume).`,
        "Dacă sesiunea n-a avut nimic de ținut minte (un salut, un test), digest e null.",
        `${MEMORY_FORMAT} {"digest":{"title":"...","text":"..."}|null,"points":[{"slug":"kebab-case","title":"...","text":"...","group":1,"tags":["..."],"lenses":["Beast"],"relations":[{"type":"derived_from","target":"slug"}]}]}`,
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        "Grupurile:",
        ...groups.map((g, i) => `${i + 1}. ${g.title}`),
        "",
        "Memoria (slug: titlu):",
        ...[...memory.items.entries()]
          .filter(([, v]) => !v.group.digests)
          .map(([id, v]) => `${memorySlug(memory, id)}: ${titleOf(v.cmd)}`),
        ...(pending.length ? ["", "Ciorne care așteaptă:", ...pending] : []),
        ...(rejected.length ? ["", "Respinse:", ...rejected] : []),
        ...(previousDigest
          ? ["", "Rezumatul de dinainte al sesiunii:", previousDigest]
          : []),
        "",
        "Jurnalul sesiunii:",
        transcript || "(gol)",
      ].join("\n"),
    },
  ];
}

/**
 * La salvarea sesiunii: rezumatul intră direct în memorie (aceeași amintire pentru aceeași
 * sesiune), iar amintirile propuse ajung ciorne în drafts/memorie/.
 */
export async function proposeMemories(
  ws: Workspace,
  rt: Runtime,
  session: string,
  llm: LlmProvider,
  model: string,
  now = new Date(),
): Promise<MemoryProposal | null> {
  const memory = await openMemory(ws);
  if (!memory) return null;
  const digestGroup = memory.groups.find((g) => g.digests);
  const digestId = memoryId(memory, `digest-${session}`);
  const previous = memory.items.get(digestId);
  const drafts = await listMemoryDrafts(ws);
  const rejected = await rejectedTitles(ws);
  const transcript = rt.journal
    .map((j) => `[${j.where}] ${j.text}`)
    .join("\n")
    .slice(-MAX_TRANSCRIPT);
  const messages = memoryRequest(
    memory,
    transcript,
    previous && describeText(previous.cmd),
    drafts.map((x) => `${x.slug}: ${x.title}`),
    rejected,
  );
  // un model mic greșește uneori JSON-ul: încă o încercare, la temperatura 0
  const ask = async (temperature: number) =>
    parseProposal(
      await llm.complete({ model, temperature, purpose: "memorie", messages }),
    );
  const parsed = (await ask(0.2)) ?? (await ask(0));
  if (!parsed)
    throw new Error("LLM-ul n-a răspuns cu JSON valid (de două ori)");
  const day = now.toISOString().slice(0, 10);
  const result: MemoryProposal = { drafts: [], skipped: [] };

  const d = parsed.digest;
  if (
    digestGroup &&
    d &&
    typeof d.title === "string" &&
    typeof d.text === "string" &&
    d.text.trim()
  ) {
    const cmd = memoryCommand({
      title: d.title.trim(),
      id: digestId,
      text: d.text.trim(),
      day,
      attrs: [{ key: "sesiune", value: session }],
    });
    if (previous) replaceNode(previous.cmd, cmd);
    else
      digestGroup.cmd.body = [
        ...(digestGroup.cmd.body ?? []),
        withComment(cmd, `digest-${session} · sesiunea ${session}`),
      ];
    await save(memory);
    result.digest = { id: digestId, title: d.title.trim(), update: !!previous };
  }

  const taken = new Set(drafts.map((x) => x.slug));
  for (const p of (parsed.points ?? []).slice(0, MEMORY_PROPOSE_MAX)) {
    const slug = typeof p.slug === "string" ? p.slug.trim() : "";
    if (taken.has(slug)) {
      result.skipped.push(`${slug}: are deja o ciornă`);
      continue;
    }
    const draft = await draftPoint(
      ws,
      memory,
      p,
      day,
      `din sesiunea ${session}`,
    );
    if (typeof draft === "string") {
      result.skipped.push(draft);
      continue;
    }
    taken.add(slug);
    result.drafts.push(draft);
  }
  return result;
}

interface Proposal {
  digest?: { title?: unknown; text?: unknown } | null;
  points?: ProposedPoint[];
}

function parseProposal(answer: string): Proposal | null {
  const json = /\{[\s\S]*\}/.exec(answer)?.[0];
  if (!json) return null;
  try {
    return JSON.parse(json) as Proposal;
  } catch {
    return null;
  }
}

function memoryCommand(m: {
  title: string;
  id: string;
  text: string;
  day: string;
  attrs?: { key: string; value: Value }[];
  links?: (readonly [string, Value[]])[];
}): Command {
  return {
    kind: "command",
    step: false,
    emoji: E.concept,
    attrs: [
      { key: "concept", value: m.title },
      { key: "id", value: { ref: [m.id] } },
      ...(m.attrs ?? []),
      { key: "actualizat", value: m.day },
    ],
    body: [
      ...(m.links ?? []).map(([label, refs]): Command => ({
        kind: "command",
        step: false,
        emoji: E.link,
        attrs: [{ key: "tip", value: label }],
        data: refs,
      })),
      { kind: "command", step: false, emoji: E.note, data: [m.text] },
    ],
  };
}

function withComment(cmd: Command, comment: string): Command {
  return { ...cmd, comments: { before: [comment] }, blankBefore: true };
}

/** Pune `next` în locul lui `cmd`, păstrând comentariile și locul. */
function replaceNode(cmd: Command, next: Command): void {
  const { comments, blankBefore } = cmd;
  Object.assign(cmd, next, { comments, blankBefore });
}

function describeText(cmd: Command): string {
  return commandsOf(cmd.body ?? [])
    .filter((c) => c.emoji === E.note)
    .flatMap((c) => c.data ?? [])
    .map(String)
    .join(" ");
}

// ── Ciornele ─────────────────────────────────────────────────────────────

async function writeDraft(
  ws: Workspace,
  slug: string,
  cmd: Command,
  origin: string,
  update: boolean,
): Promise<string> {
  const dir = join(ws.root, MEMORY_DRAFTS);
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${slug}.kn`);
  const id = getId(cmd)!;
  const text = print({
    file,
    header: [
      `Ciornă de amintire, ${origin}: ${update ? `actualizează @${id}` : "nouă"}.`,
      `O poți edita. /amintiri accept ${slug} o pune în memorie, /amintiri respinge ${slug} o aruncă.`,
    ],
    body: [cmd],
  });
  parse(text, file);
  await writeFile(file, text);
  return file;
}

/** Ciornele care așteaptă. */
export async function listMemoryDrafts(ws: Workspace): Promise<MemoryDraft[]> {
  const dir = join(ws.root, MEMORY_DRAFTS);
  if (!existsSync(dir)) return [];
  const memory = await openMemory(ws);
  const out: MemoryDraft[] = [];
  for (const name of (await readdir(dir))
    .filter((n) => n.endsWith(".kn"))
    .sort()) {
    const file = join(dir, name);
    const cmd = draftCommand(parse(await readFile(file, "utf8"), file));
    const id = cmd && getId(cmd);
    if (!cmd || !id) continue;
    out.push({
      file,
      slug: basename(name, ".kn"),
      id,
      title: titleOf(cmd),
      update: !!memory?.items.has(id),
    });
  }
  return out;
}

async function rejectedTitles(ws: Workspace): Promise<string[]> {
  const dir = join(ws.root, MEMORY_DRAFTS, REJECTED);
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of (await readdir(dir)).filter((n) => n.endsWith(".kn"))) {
    try {
      const file = join(dir, name);
      const cmd = draftCommand(parse(await readFile(file, "utf8"), file));
      if (cmd) out.push(`${basename(name, ".kn")}: ${titleOf(cmd)}`);
    } catch {
      // o ciornă respinsă stricată nu oprește nimic
    }
  }
  return out;
}

function draftCommand(program: Program): Command | undefined {
  return commandsOf(program.body).find((c) => c.emoji === E.concept);
}

/** Pune ciornele în memorie. Legăturile trebuie să ducă la ceva ce există. */
export async function acceptMemoryDrafts(
  ws: Workspace,
  slugs: string[] | "all",
): Promise<{ accepted: MemoryDraft[]; failed: string[] }> {
  const memory = await openMemory(ws);
  if (!memory)
    throw new Error("workspace-ul n-are memorie (📄 cu memorie: true)");
  const drafts = await listMemoryDrafts(ws);
  const chosen =
    slugs === "all" ? drafts : drafts.filter((d) => slugs.includes(d.slug));
  const failed =
    slugs === "all"
      ? []
      : slugs
          .filter((s) => !drafts.some((d) => d.slug === s))
          .map((s) => `${s}: nu e nicio ciornă cu numele ăsta`);
  const batch = new Set(chosen.map((d) => d.id));
  const accepted: MemoryDraft[] = [];
  const ready: { draft: MemoryDraft; cmd: Command; group: Group }[] = [];
  for (const draft of chosen) {
    const cmd = draftCommand(
      parse(await readFile(draft.file, "utf8"), draft.file),
    )!;
    const missing = commandsOf(cmd.body ?? [])
      .filter((c) => c.emoji === E.link)
      .flatMap((c) => c.data ?? [])
      .filter(isRef)
      .map((r) => r.ref.at(-1)!)
      .filter(
        (id) => !memory.items.has(id) && !batch.has(id) && !ws.entities.has(id),
      );
    if (missing.length) {
      failed.push(
        `${draft.slug}: legături spre ce nu există: ${missing.map((m) => `@${m}`).join(", ")}`,
      );
      continue;
    }
    const groupAttr = cmd.attrs?.find((a) => canonicalKey(a.key) === "grup");
    const groupId =
      groupAttr && isRef(groupAttr.value)
        ? groupAttr.value.ref.at(-1)
        : undefined;
    cmd.attrs = cmd.attrs?.filter((a) => a !== groupAttr);
    const existing = memory.items.get(draft.id);
    const group =
      memory.groups.find((g) => g.id === groupId) ??
      existing?.group ??
      memory.groups.find((g) => !g.digests);
    if (!group) {
      failed.push(
        `${draft.slug}: memoria n-are niciun grup (📄) pentru amintiri`,
      );
      continue;
    }
    ready.push({ draft, cmd, group });
  }
  for (const { draft, cmd, group } of ready) {
    const existing = memory.items.get(draft.id);
    if (existing && existing.group === group) replaceNode(existing.cmd, cmd);
    else {
      if (existing) removeNode(memory, draft.id);
      group.cmd.body = [
        ...(group.cmd.body ?? []),
        withComment(cmd, `${draft.slug} · /amintiri accept`),
      ];
    }
    memory.items.set(draft.id, { cmd, group });
  }
  if (ready.length) await save(memory);
  for (const { draft } of ready) {
    await unlink(draft.file);
    accepted.push(draft);
  }
  return { accepted, failed };
}

/** Ciornele respinse se mută în drafts/memorie/respinse/: nu mai sunt propuse. */
export async function rejectMemoryDrafts(
  ws: Workspace,
  slugs: string[] | "all",
): Promise<MemoryDraft[]> {
  const drafts = (await listMemoryDrafts(ws)).filter(
    (d) => slugs === "all" || slugs.includes(d.slug),
  );
  const dir = join(ws.root, MEMORY_DRAFTS, REJECTED);
  await mkdir(dir, { recursive: true });
  for (const d of drafts) await rename(d.file, join(dir, basename(d.file)));
  return drafts;
}

// ── Redenumire și ștergere ───────────────────────────────────────────────

function removeNode(memory: Memory, id: string): boolean {
  const item = memory.items.get(id);
  if (!item) return false;
  item.group.cmd.body = (item.group.cmd.body ?? []).filter(
    (n) => n !== item.cmd,
  );
  memory.items.delete(id);
  return true;
}

/**
 * Șterge o amintire și legăturile spre ea din celelalte amintiri. Întoarce amintirile
 * care trimiteau la ea.
 */
export async function deleteMemory(
  ws: Workspace,
  name: string,
): Promise<{ id: string; unlinked: string[] }> {
  const memory = await openMemory(ws);
  if (!memory) throw new Error("workspace-ul n-are memorie");
  const id = resolveMemory(memory, name);
  if (!id) throw new Error(`nu există amintirea ${name}`);
  removeNode(memory, id);
  const unlinked: string[] = [];
  for (const [other, { cmd }] of memory.items) {
    let touched = false;
    for (const link of commandsOf(cmd.body ?? []).filter(
      (c) => c.emoji === E.link,
    )) {
      const kept = (link.data ?? []).filter(
        (v) => !(isRef(v) && v.ref.at(-1) === id),
      );
      if (kept.length !== (link.data ?? []).length) {
        link.data = kept;
        touched = true;
      }
    }
    if (touched) {
      cmd.body = (cmd.body ?? []).filter(
        (n) =>
          !(
            n.kind === "command" &&
            n.emoji === E.link &&
            !(n.data ?? []).length
          ),
      );
      unlinked.push(other);
    }
  }
  await save(memory);
  return { id, unlinked };
}

/**
 * Redenumește o amintire: id-ul nou peste tot unde e pomenit în workspace (memorie,
 * agenți, ciorne), nu doar în memorie. Arhiva și sesiunile rămân cum erau.
 */
export async function renameMemory(
  ws: Workspace,
  from: string,
  to: string,
): Promise<{ from: string; to: string; files: string[] }> {
  const memory = await openMemory(ws);
  if (!memory) throw new Error("workspace-ul n-are memorie");
  const oldId = resolveMemory(memory, from);
  if (!oldId) throw new Error(`nu există amintirea ${from}`);
  const slug = to.replace(/^@/, "").toLowerCase();
  const newId =
    /^[a-z0-9-]+$/.test(slug) && SLUG.test(slug)
      ? memoryId(memory, slug)
      : to.replace(/^@/, "");
  if (!/^[A-Z][A-Z0-9_]*$/.test(newId)) throw new Error(`nume nevalid: ${to}`);
  if (memory.items.has(newId) || ws.entities.has(newId))
    throw new Error(`@${newId} există deja`);
  const pattern = new RegExp(`@${oldId}(?![A-Za-z0-9_])`, "g");
  const files: string[] = [];
  const entries = await readdir(ws.root, {
    recursive: true,
    withFileTypes: true,
  });
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith(".kn")) continue;
    const file = join(e.parentPath, e.name);
    if (/(^|\/)(archive|sessions|node_modules|\.[^/]+)\//.test(ws.rel(file)))
      continue;
    const text = await readFile(file, "utf8");
    if (!pattern.test(text)) continue;
    pattern.lastIndex = 0;
    const next = text.replace(pattern, `@${newId}`);
    parse(next, file);
    await writeFile(file, next);
    files.push(file);
  }
  // ciorna cu slug-ul vechi își schimbă și numele de fișier
  const oldDraft = join(
    ws.root,
    MEMORY_DRAFTS,
    `${memorySlug(memory, oldId)}.kn`,
  );
  if (existsSync(oldDraft))
    await rename(
      oldDraft,
      join(ws.root, MEMORY_DRAFTS, `${memorySlug(memory, newId)}.kn`),
    );
  return { from: oldId, to: newId, files };
}

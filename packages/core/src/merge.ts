// `/card merge <ciornă>`: o completare (ciorna cu doar ce lipsește dintr-o fișă existentă)
// intră în fișa existentă. Codul lucrează pe AST, nu pe text: fiecare nod nou ajunge lângă
// cele de același fel, cu comentariul lui de sursă și marcajul „+ /card”; regulile noi intră
// în arborele existent, înaintea ramurii „altfel”. Fișa e verificată (parsată din nou)
// înainte de a fi scrisă, iar ciorna se șterge abia după.
import { readFile, unlink, writeFile } from "node:fs/promises";
import {
  canonicalKey,
  getAttr,
  getId,
  isRef,
  normalizeEmoji,
  parse,
  print,
  type Call,
  type Command,
  type Node,
  type Program,
} from "@genesis/kn-dsl";
import type { Workspace } from "./workspace.ts";

/** Marcajul de deasupra fiecărui nod adăugat (îl găsești cu o căutare). */
export const MERGE_MARK = "+ /card";

export interface MergeResult {
  /** Fișa în care a intrat ciorna. */
  file: string;
  id: string;
  /** Câte elemente au intrat. */
  added: number;
}

/** Pune ciorna în fișa subiectului existent și șterge ciorna. */
export async function mergeDraft(
  ws: Workspace,
  draftFile: string,
): Promise<MergeResult> {
  const draft = parse(await readFile(draftFile, "utf8"), ws.rel(draftFile));
  const source = draft.body.find(
    (n): n is Command => n.kind === "command" && !!getId(n),
  );
  const id = source && getId(source);
  if (!source || !id) throw new Error("ciorna n-are un subiect cu id");
  const entity = ws.entities.get(id);
  if (!entity)
    throw new Error(
      `@${id} nu există încă: ciorna e un subiect nou, nu o completare. Mut-o în agents/ sau într-un habitat.`,
    );

  const program = parse(await readFile(entity.file, "utf8"), entity.file);
  const target = findById(program.body, id);
  if (!target)
    throw new Error(
      `@${id} e declarat în ${ws.rel(entity.file)} printr-un import; pune ciorna de mână`,
    );

  // tabelele de tactici ale ciornei (după subiect): intră odată cu apelul lor
  const tables = new Map(
    draft.body
      .filter(
        (n): n is Command =>
          n.kind === "command" && normalizeEmoji(n.emoji) === "🗂" && !!getId(n),
      )
      .map((t) => [getId(t)!, t]),
  );
  const tactics: TacticMerge = { tables, program, placed: new Set() };

  let added = 0;
  // alias-urile: în datele comenzii (👤 [ "..." ])
  for (const v of source.data ?? [])
    if (!(target.data ?? []).some((x) => same(x, v))) {
      target.data = [...(target.data ?? []), v];
      added++;
    }

  target.body ??= [];
  for (const node of source.body ?? []) {
    if (node.kind !== "command") continue;
    const emoji = normalizeEmoji(node.emoji);
    if (emoji === "🔀") {
      added += mergeTree(target.body, node, tactics);
      continue;
    }
    // chei și fapte: în lista existentă (un singur „Domeniile tale” în prompt), cu
    // sursele deasupra ei
    if (!node.step && (emoji === "🔑" || emoji === "📝")) {
      const list = target.body.find(
        (n): n is Command =>
          n.kind === "command" &&
          !n.step &&
          normalizeEmoji(n.emoji) === emoji &&
          !!n.data,
      );
      if (list) {
        const fresh = (node.data ?? []).filter(
          (v) => !list.data!.some((x) => same(x, v)),
        );
        if (!fresh.length) continue;
        list.data = [...list.data!, ...fresh];
        list.comments = {
          ...list.comments,
          before: [
            ...(list.comments?.before ?? []),
            `${MERGE_MARK}: ${fresh.map(show).join(", ")}`,
            ...(node.comments?.before ?? []),
          ],
        };
        added += fresh.length;
        continue;
      }
    }
    // un pas identic (de exemplu RECALL pe sine) nu se repetă
    if (node.step && target.body.some((n) => printed(n) === printed(node)))
      continue;
    mark(node);
    insert(target.body, node);
    added++;
  }
  // funcția de tactici, dacă workspace-ul n-o are încă: intră odată cu apelul
  if (tactics.placed.size)
    for (const n of draft.body) {
      const fid =
        n.kind === "command" && normalizeEmoji(n.emoji) === "📑" && getId(n);
      if (fid && !ws.entities.has(fid) && n.kind === "command") {
        mark(n);
        program.body.push(n);
      }
    }
  if (!added) throw new Error("ciorna n-are nimic de adăugat");

  const text = print(program);
  parse(text, entity.file); // o fișă stricată nu se salvează
  await writeFile(entity.file, text);
  await unlink(draftFile);
  return { file: entity.file, id, added };
}

interface TacticMerge {
  tables: Map<string, Command>;
  program: Program;
  /** Tabelele ciornei puse deja în fișă. */
  placed: Set<string>;
}

/** Tabelul unui apel `@FUNCȚIE(fiecare: @TAB)`. */
function eachTable(call: Call): string | undefined {
  const each = call.args?.find((a) => canonicalKey(a.key) === "each")?.value;
  return isRef(each) ? each.ref.at(-1) : undefined;
}

/** Tabelul ciornei intră în fișă, la final (o singură dată). */
function placeTable(id: string, tactics: TacticMerge): number {
  const table = tactics.tables.get(id);
  if (!table || tactics.placed.has(id)) return 0;
  tactics.placed.add(id);
  mark(table);
  tactics.program.body.push(table);
  return 1;
}

/**
 * Apelul de tactici al ciornei: dacă fișa cheamă deja aceeași funcție, rândurile noi intră
 * în tabelul ei (din același fișier); altfel apelul intră înaintea lui „altfel”, iar
 * tabelul ciornei la finalul fișei.
 */
function mergeTactics(
  existing: Command,
  call: Call,
  fallback: Command | undefined,
  tactics: TacticMerge,
): number {
  const fn = call.target.ref.join("::");
  const draftTable = eachTable(call);
  const mine = (existing.body ?? []).find(
    (n): n is Call => n.kind === "call" && n.target.ref.join("::") === fn,
  );
  const tableId = mine && eachTable(mine);
  if (!mine || !tableId) {
    mark(call);
    const at = fallback ? existing.body!.indexOf(fallback) : -1;
    if (at >= 0) existing.body!.splice(at, 0, call);
    else existing.body!.push(call);
    return 1 + (draftTable ? placeTable(draftTable, tactics) : 0);
  }
  const table = findById(tactics.program.body, tableId);
  if (!table)
    throw new Error(
      `tabelul @${tableId} nu e în același fișier cu fișa; pune rândurile de mână`,
    );
  const rows = draftTable ? (tactics.tables.get(draftTable)?.body ?? []) : [];
  const signals = new Set(
    (table.body ?? []).map((r) =>
      r.kind === "command" ? String(getAttr(r, "semnal") ?? "") : "",
    ),
  );
  let added = 0;
  for (const row of rows) {
    if (row.kind !== "command") continue;
    if (signals.has(String(getAttr(row, "semnal") ?? ""))) continue;
    mark(row);
    (table.body ??= []).push(row);
    added++;
  }
  if (draftTable) tactics.placed.add(draftTable);
  return added;
}

/**
 * Regulile unui 🔀 din ciornă intră în 🔀-ul la fel din fișă (același `on:`, sau pasul
 * `➡️ 🔀` al unui protocol), înaintea ramurii „altfel”. Instrucțiunile noi din „altfel”
 * intră în răspunsul ramurii „altfel” existente. Fără 🔀 în fișă, intră tot.
 */
function mergeTree(body: Node[], tree: Command, tactics: TacticMerge): number {
  const on = getAttr(tree, "on");
  const existing = body.find(
    (n): n is Command =>
      n.kind === "command" &&
      normalizeEmoji(n.emoji) === "🔀" &&
      n.step === tree.step &&
      getAttr(n, "on") === on,
  );
  if (!existing) {
    mark(tree);
    insert(body, tree);
    let added = 1;
    for (const n of tree.body ?? [])
      if (n.kind === "call") {
        const t = eachTable(n);
        if (t) added += placeTable(t, tactics);
      }
    return added;
  }
  existing.body ??= [];
  let added = 0;
  const isFallback = (n: Node): n is Command =>
    n.kind === "command" &&
    normalizeEmoji(n.emoji) === "⚓" &&
    getAttr(n, "condition") === undefined &&
    getAttr(n, "event") === undefined;
  const fallback = existing.body.find(isFallback);
  for (const branch of tree.body ?? []) {
    if (branch.kind === "call") {
      added += mergeTactics(existing, branch, fallback, tactics);
      continue;
    }
    if (!isFallback(branch)) {
      mark(branch);
      const at = fallback ? existing.body.indexOf(fallback) : -1;
      if (at >= 0) existing.body.splice(at, 0, branch);
      else existing.body.push(branch);
      added++;
      continue;
    }
    // „altfel”: doar instrucțiunile (📝 din 💬) intră în răspunsul existent
    const notes = replyNotes(branch);
    if (!notes.length) continue;
    const reply = fallback && firstReply(fallback);
    if (reply) {
      for (const note of notes) {
        mark(note);
        (reply.body ??= []).push(note);
        added++;
      }
    } else {
      mark(branch);
      existing.body.push(branch);
      added++;
    }
  }
  return added;
}

function replyNotes(branch: Command): Command[] {
  const reply = firstReply(branch);
  return (reply?.body ?? []).filter(
    (n): n is Command =>
      n.kind === "command" &&
      normalizeEmoji(n.emoji) === "📝" &&
      (n.data ?? []).length > 0,
  );
}

function firstReply(branch: Command): Command | undefined {
  return (branch.body ?? []).find(
    (n): n is Command =>
      n.kind === "command" && normalizeEmoji(n.emoji) === "💬",
  );
}

/**
 * Un nod nou ajunge după ultimul de același fel; altfel înaintea primului pas sau
 * arbore (declarațiile stau sus), altfel la final.
 */
function insert(body: Node[], node: Command): void {
  const emoji = normalizeEmoji(node.emoji);
  let at = -1;
  body.forEach((n, i) => {
    if (
      n.kind === "command" &&
      normalizeEmoji(n.emoji) === emoji &&
      n.step === node.step
    )
      at = i + 1;
  });
  if (at < 0 && !node.step)
    at = body.findIndex(
      (n) =>
        n.kind === "call" ||
        n.step ||
        normalizeEmoji(n.emoji) === "🔀" ||
        normalizeEmoji(n.emoji) === "⚓",
    );
  if (at < 0) body.push(node);
  else body.splice(at, 0, node);
}

function mark(node: Command | Call): void {
  node.comments = {
    ...node.comments,
    before: [MERGE_MARK, ...(node.comments?.before ?? [])],
  };
}

function printed(node: Node): string {
  return print({ file: "", body: [{ ...node, comments: {} }] });
}

function show(v: unknown): string {
  return isRef(v) ? `@${v.ref.join("::")}` : `„${String(v)}”`;
}

function same(a: unknown, b: unknown): boolean {
  if (isRef(a) && isRef(b)) return a.ref.join("::") === b.ref.join("::");
  return a === b;
}

function findById(nodes: Node[], id: string): Command | undefined {
  for (const node of nodes) {
    if (node.kind !== "command") continue;
    if (getId(node) === id) return node;
    const inner = findById(node.body ?? [], id);
    if (inner) return inner;
  }
  return undefined;
}

// `/card merge <ciornă>`: o completare (ciorna cu doar ce lipsește dintr-o fișă existentă)
// intră în fișa existentă. Codul lucrează pe AST, nu pe text: fiecare nod nou ajunge lângă
// cele de același fel, cu comentariul lui de sursă și marcajul „+ /card”; regulile noi intră
// în arborele existent, înaintea ramurii „altfel”. Fișa e verificată (parsată din nou)
// înainte de a fi scrisă, iar ciorna se șterge abia după.
import { readFile, unlink, writeFile } from "node:fs/promises";
import {
  getAttr,
  getId,
  isRef,
  normalizeEmoji,
  parse,
  print,
  type Command,
  type Node,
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
      added += mergeTree(target.body, node);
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
  if (!added) throw new Error("ciorna n-are nimic de adăugat");

  const text = print(program);
  parse(text, entity.file); // o fișă stricată nu se salvează
  await writeFile(entity.file, text);
  await unlink(draftFile);
  return { file: entity.file, id, added };
}

/**
 * Regulile unui 🔀 din ciornă intră în 🔀-ul la fel din fișă (același `on:`, sau pasul
 * `➡️ 🔀` al unui protocol), înaintea ramurii „altfel”. Instrucțiunile noi din „altfel”
 * intră în răspunsul ramurii „altfel” existente. Fără 🔀 în fișă, intră tot.
 */
function mergeTree(body: Node[], tree: Command): number {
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
    return 1;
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
    if (branch.kind !== "command") continue;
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

function mark(node: Command): void {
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

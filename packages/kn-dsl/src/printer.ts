import {
  isImplicitStep,
  isRef,
  type Call,
  type Command,
  type Expr,
  type Node,
  type Program,
  type Ref,
  type Value,
} from "./ast.ts";

// Printerul: AST → text KN. Ieșirea se parsează înapoi în același AST
// (fără poziții), deci orice nod construit din cod devine KN valid prin construcție.

const INDENT = "    ";
const MAX_LINE = 100;

/** Scrie un program întreg ca text KN, cu comentariile și rândurile goale păstrate. */
export function print(program: Program): string {
  const out: string[] = [];
  if (program.header?.length) {
    out.push(...program.header.map((c) => comment(c, "")), "");
  }
  out.push(...printNodes(program.body, ""));
  if (program.footer?.length) {
    out.push("", ...program.footer.map((c) => comment(c, "")));
  }
  return `${out.join("\n")}\n`;
}

/** Scrie un singur nod, cu indentarea dată (pentru inserare într-un fișier existent). */
export function printNode(node: Node, indent = ""): string {
  return nodeLines(node, indent).join("\n");
}

function printNodes(nodes: Node[], indent: string, parent?: Command): string[] {
  const out: string[] = [];
  nodes.forEach((node, i) => {
    if (i > 0 && node.blankBefore) out.push("");
    out.push(...nodeLines(node, indent, parent));
  });
  return out;
}

function nodeLines(node: Node, indent: string, parent?: Command): string[] {
  const before = (node.comments?.before ?? []).map((c) => comment(c, indent));
  // în corpul unei ⚓️, acțiunile sunt pași și fără ➡️: forma scurtă
  const implicit = !!parent && isImplicitStep(parent, node);
  const lines =
    node.kind === "call"
      ? [indent + callText(node, indent)]
      : commandLines(node, indent, implicit);
  const after = node.comments?.after;
  if (after !== undefined) {
    const last = lines.length - 1;
    lines[last] = `${lines[last]}  ${after ? `# ${after}` : "#"}`;
  }
  return [...before, ...lines];
}

/** `➡️ @F(a: 1)` sau `@F(a: 1)`. */
function callText(call: Call, indent: string): string {
  const args = call.args
    ? `(${call.args.map((a) => `${a.key}: ${expr(a.value, indent)}`).join(", ")})`
    : "";
  return `${call.step ? "➡️ " : ""}${ref(call.target)}${args}`;
}

function commandLines(
  cmd: Command,
  indent: string,
  implicit = false,
): string[] {
  const arrow = cmd.step && !implicit ? "➡️ " : "";
  let first = `${indent}${arrow}${displayEmoji(cmd.emoji)}`;
  if (cmd.attrs) {
    const attrs = cmd.attrs.map((a) => `${a.key}: ${expr(a.value, indent)}`);
    first += `(${attrs.join(", ")})`;
  }
  const lines = [first];

  if (cmd.data) {
    // 🔑[ ... ] fără spațiu; 📂(...) [ ... ] cu spațiu după atribute
    const sep = cmd.attrs ? " " : "";
    const items = cmd.data.map((v) => value(v, indent + INDENT));
    const inline = items.length ? `${sep}[ ${items.join(", ")} ]` : `${sep}[]`;
    const multiline = items.some((s) => s.includes("\n"));
    if (!multiline && (first + inline).length <= MAX_LINE) {
      lines[0] += inline;
    } else {
      lines[0] += `${sep}[`;
      items.forEach((s, i) => {
        const comma = i < items.length - 1 ? "," : "";
        lines.push(...`${indent}${INDENT}${s}${comma}`.split("\n"));
      });
      lines.push(`${indent}]`);
    }
  }

  if (cmd.body) {
    const inner = printNodes(cmd.body, indent + INDENT, cmd);
    const end = (cmd.comments?.end ?? []).map((c) =>
      comment(c, indent + INDENT),
    );
    const last = lines.length - 1;
    if (inner.length === 0 && end.length === 0) {
      lines[last] += " {}";
    } else {
      lines[last] += " {";
      lines.push(...inner, ...end, `${indent}}`);
    }
  }
  return lines;
}

// ── Valori și expresii ────────────────────────────────────────────────────

/** Precedența operatorilor, ca parantezele să apară doar unde sunt necesare. */
const PRECEDENCE = {
  or: 1,
  and: 2,
  not: 3,
  compare: 4,
  sum: 5,
  product: 6,
  value: 7,
};

/** Scrie o expresie; `min` e precedența minimă cerută de părinte. */
export function expr(e: Expr, indent = "", min = 0): string {
  if (typeof e !== "object" || isRef(e)) return value(e, indent);
  let text: string;
  let prec: number;
  switch (e.op) {
    case "or":
    case "and":
      prec = PRECEDENCE[e.op];
      // un `and` într-un `or` primește paranteze, deși nu-i trebuie: se citește mai ușor
      text = e.args
        .map((a) =>
          expr(a, indent, e.op === "or" ? PRECEDENCE.and + 1 : prec + 1),
        )
        .join(` ${e.op} `);
      break;
    case "not":
      prec = PRECEDENCE.not;
      text = `not ${expr(e.arg, indent, prec)}`;
      break;
    case "call":
      prec = PRECEDENCE.value;
      text = `${e.name}(${e.args.map((a) => expr(a, indent)).join(", ")})`;
      break;
    case "+":
    case "-":
    case "*":
    case "/":
      // la stânga merge și aceeași precedență (a - b - c), la dreapta nu (a - (b - c))
      prec = e.op === "+" || e.op === "-" ? PRECEDENCE.sum : PRECEDENCE.product;
      text = `${expr(e.left, indent, prec)} ${e.op} ${expr(e.right, indent, prec + 1)}`;
      break;
    default:
      prec = PRECEDENCE.compare;
      text = `${expr(e.left, indent, prec + 1)} ${e.op} ${expr(e.right, indent, prec + 1)}`;
  }
  return prec < min ? `(${text})` : text;
}

/** Scrie o valoare. Un șir pe mai multe rânduri devine text `"""..."""`. */
export function value(v: Value, indent = ""): string {
  if (typeof v === "string") {
    if (v.includes("\n") && !v.includes('"""')) {
      const body = v
        .split("\n")
        .map((l) => (l ? indent + l : ""))
        .join("\n");
      return `"""\n${body}\n${indent}"""`;
    }
    const escaped = v
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\n/g, "\\n")
      .replace(/\t/g, "\\t");
    return `"${escaped}"`;
  }
  if (typeof v === "object") return ref(v);
  return String(v);
}

function ref(r: Ref): string {
  return r.ref.map((part) => `@${part}`).join("::");
}

function comment(text: string | null, indent: string): string {
  if (text === null) return "";
  return text ? `${indent}# ${text}` : `${indent}#`;
}

/**
 * Forma afișată a unui emoji: cele dintr-un singur caracter din blocurile vechi
 * Unicode (⚓, ☢, ⚖, …) sau fără prezentare emoji implicită (🛰, 🛡) primesc
 * variation selector, ca să apară colorate: ⚓ → ⚓️.
 */
export function displayEmoji(emoji: string): string {
  if (Array.from(emoji).length !== 1) return emoji;
  const needsSelector =
    emoji.codePointAt(0)! < 0x1f000 || !/\p{Emoji_Presentation}/u.test(emoji);
  return needsSelector ? `${emoji}️` : emoji;
}

// ── Outline (pentru /parse) ───────────────────────────────────────────────

/** Arborele unui program, pe scurt: un rând pe nod, fără comentarii. */
export function outline(program: Program): string {
  return program.body
    .flatMap((node, i, all) => {
      const last = i === all.length - 1;
      return outlineNode(node, last ? "└─ " : "├─ ", last ? "   " : "│  ");
    })
    .join("\n");
}

function outlineNode(node: Node, first: string, rest: string): string[] {
  if (node.kind === "call") return [first + short(callText(node, ""), 72)];
  const parts = [`${node.step ? "➡️ " : ""}${displayEmoji(node.emoji)}`];
  for (const a of node.attrs ?? [])
    parts.push(`${a.key}: ${short(expr(a.value))}`);
  if (node.data?.length) {
    parts.push(`[${short(node.data.map((v) => value(v)).join(", "))}]`);
  }
  const lines = [first + parts.join(" ")];
  const children = node.body ?? [];
  children.forEach((child, i) => {
    const last = i === children.length - 1;
    lines.push(
      ...outlineNode(
        child,
        rest + (last ? "└─ " : "├─ "),
        rest + (last ? "   " : "│  "),
      ),
    );
  });
  return lines;
}

function short(text: string, max = 48): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

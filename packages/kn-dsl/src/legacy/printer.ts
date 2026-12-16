import type {
  Attribute,
  BehaviorNode,
  Declaration,
  Program,
  Value,
} from "./ast.ts";

/**
 * Emoji-ul canonic al fiecărui cuvânt cheie, folosit la afișare (`/parse`, trace).
 * Sintaxa propriu-zisă e definită în grammar/kn.peggy.
 */
export const KEYWORD_EMOJI: Readonly<Record<string, string>> = {
  concept: "💡",
  paper: "📄",
  agent: "🧬",
  persona: "📜",
  select: "🔀",
  sequence: "➡️",
  when: "❓",
  do: "⚡",
};

/** Afișează un program ca arbore lizibil (folosit de comanda `/parse`). */
export function printProgram(program: Program): string {
  return program.declarations.map(printDeclaration).join("\n\n");
}

export function printDeclaration(decl: Declaration): string {
  const lines = [`${KEYWORD_EMOJI[decl.kind]} ${decl.kind} ${decl.name}`];
  for (const attr of decl.attributes) lines.push(`├─ ${printAttribute(attr)}`);
  if (decl.kind === "agent") {
    if (decl.persona)
      lines.push(
        `├─ ${KEYWORD_EMOJI.persona} persona: ${preview(decl.persona)}`,
      );
    if (decl.behavior) lines.push(...printNode(decl.behavior, "└─ ", "   "));
  } else if (decl.text) {
    lines.push(`└─ “${preview(decl.text)}”`);
  }
  return lines.join("\n");
}

export function printNode(
  node: BehaviorNode,
  first: string,
  rest: string,
): string[] {
  switch (node.kind) {
    case "select":
    case "sequence": {
      const out = [`${first}${KEYWORD_EMOJI[node.kind]} ${node.kind}`];
      node.children.forEach((child, i) => {
        const last = i === node.children.length - 1;
        out.push(
          ...printNode(
            child,
            rest + (last ? "└─ " : "├─ "),
            rest + (last ? "   " : "│  "),
          ),
        );
      });
      return out;
    }
    case "condition":
      return [
        `${first}${KEYWORD_EMOJI.when} ${node.subject} ${node.op} ${printValue(node.value)}`,
      ];
    case "action":
      return [
        `${first}${KEYWORD_EMOJI.do} ${node.verb} ${node.args.map(printValue).join(" ")}`.trimEnd(),
      ];
  }
}

function printAttribute(attr: Attribute): string {
  return `@${attr.name} ${attr.values.map(printValue).join(", ")}`;
}

export function printValue(v: Value): string {
  switch (v.kind) {
    case "string":
      return JSON.stringify(preview(v.value));
    case "ref":
      return `${KEYWORD_EMOJI[v.refKind]}${v.id}`;
    default:
      return String(v.value);
  }
}

function preview(text: string, max = 60): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

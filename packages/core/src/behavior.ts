import {
  printValue,
  valueToString,
  type ActionNode,
  type BehaviorNode,
  type ConceptDecl,
  type ConditionNode,
  type PaperDecl,
} from "@genesis/kn-dsl";
import type { Habitat } from "./habitat.ts";
import { normalize } from "./glossary.ts";
import type { ChatMessage, LlmProvider } from "./llm/index.ts";

export type Status = "success" | "failure";

/** Starea comună a unei rulări: ce a primit agentul și ce a produs. */
export interface Blackboard {
  input: string;
  habitat: Habitat | null;
  /** Concepte / papers aduse în context cu `recall`. */
  context: (ConceptDecl | PaperDecl)[];
  outputs: string[];
  trace: string[];
}

export interface RunEnv {
  llm: LlmProvider;
  model: string;
  persona: string;
  /** Istoricul conversației (fără mesajul curent). */
  history: ChatMessage[];
}

export type ActionHandler = (
  node: ActionNode,
  bb: Blackboard,
  env: RunEnv,
) => Promise<Status>;

/** Acțiunile disponibile în `⚡`. Se pot înregistra altele noi. */
export const actions = new Map<string, ActionHandler>([
  [
    "say",
    async (node, bb) => {
      bb.outputs.push(node.args.map(valueToString).join(" "));
      return "success";
    },
  ],
  [
    "recall",
    async (node, bb) => {
      let ok = node.args.length > 0;
      for (const arg of node.args) {
        const id = valueToString(arg);
        const item = bb.habitat?.concepts.get(id) ?? bb.habitat?.papers.get(id);
        if (item) {
          if (!bb.context.includes(item)) bb.context.push(item);
        } else {
          bb.trace.push(`  ⚠ recall: «${id}» nu există în habitatul curent`);
          ok = false;
        }
      }
      return ok ? "success" : "failure";
    },
  ],
  [
    "ask",
    async (node, bb, env) => {
      const task = node.args.map(valueToString).join(" ");
      const messages: ChatMessage[] = [];
      if (env.persona) messages.push({ role: "system", content: env.persona });
      if (task) messages.push({ role: "system", content: `Sarcina: ${task}` });
      if (bb.context.length) {
        const lines = bb.context.map(
          (c) => `- [${c.kind} ${c.name}] ${c.text}`,
        );
        messages.push({
          role: "system",
          content: `Context:\n${lines.join("\n")}`,
        });
      }
      messages.push(...env.history, { role: "user", content: bb.input });
      bb.outputs.push(await env.llm.complete({ model: env.model, messages }));
      return "success";
    },
  ],
]);

/** Execută un nod al arborelui de comportament. */
export async function tick(
  node: BehaviorNode,
  bb: Blackboard,
  env: RunEnv,
  depth = 0,
): Promise<Status> {
  const indent = "  ".repeat(depth);
  switch (node.kind) {
    case "select": {
      bb.trace.push(`${indent}🔀 select`);
      for (const child of node.children) {
        if ((await tick(child, bb, env, depth + 1)) === "success")
          return "success";
      }
      return "failure";
    }
    case "sequence": {
      bb.trace.push(`${indent}➡️ sequence`);
      for (const child of node.children) {
        if ((await tick(child, bb, env, depth + 1)) === "failure")
          return "failure";
      }
      return "success";
    }
    case "condition": {
      const status = evaluate(node, bb) ? "success" : "failure";
      bb.trace.push(
        `${indent}❓ ${node.subject} ${node.op} ${printValue(node.value)} → ${mark(status)}`,
      );
      return status;
    }
    case "action": {
      const handler = actions.get(node.verb);
      if (!handler) {
        bb.trace.push(`${indent}⚡ ${node.verb} → ✗ (acțiune necunoscută)`);
        return "failure";
      }
      const status = await handler(node, bb, env);
      const args = node.args
        .map((a) => (a.kind === "ref" ? printValue(a) : "…"))
        .join(" ");
      bb.trace.push(
        `${indent}⚡ ${node.verb}${args ? ` ${args}` : ""} → ${mark(status)}`,
      );
      return status;
    }
  }
}

function evaluate(node: ConditionNode, bb: Blackboard): boolean {
  const subject = resolveSubject(node.subject, bb);
  const target = valueToString(node.value);
  switch (node.op) {
    case "~":
      return new RegExp(target, "iu").test(subject);
    case "=":
      return normalize(subject) === normalize(target);
    case "has":
      if (
        node.value.kind === "ref" &&
        node.value.refKind === "concept" &&
        bb.habitat
      ) {
        return bb.habitat.glossary.mentions(subject, target);
      }
      return normalize(subject).includes(normalize(target));
  }
}

function resolveSubject(subject: string, bb: Blackboard): string {
  switch (subject) {
    case "input":
      return bb.input;
    case "habitat":
      return bb.habitat?.name ?? "";
    default:
      return "";
  }
}

const mark = (s: Status) => (s === "success" ? "✓" : "✗");

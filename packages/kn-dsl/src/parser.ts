import type {
  ActionNode,
  AgentDecl,
  Attribute,
  BehaviorNode,
  ConceptDecl,
  ConditionNode,
  ConditionOp,
  Declaration,
  PaperDecl,
  Program,
  Value,
} from "./ast.ts";
import { KnSyntaxError } from "./errors.ts";
import { tokenize } from "./lexer.ts";
import {
  EMOJI_KEYWORDS,
  REF_SIGILS,
  type Span,
  type Token,
  type TokenKind,
} from "./tokens.ts";

const DECLARATION_KEYWORDS = new Set(["concept", "paper", "agent"]);
const NODE_KEYWORDS = new Set(["select", "sequence", "when", "do"]);

/** Parsează un fișier KN-DSL într-un `Program`. Aruncă `KnSyntaxError`. */
export function parse(source: string, file = "<input>"): Program {
  return new Parser(tokenize(source, file), file, source).parseProgram();
}

interface Head {
  keyword: string;
  span: Span;
}

class Parser {
  private readonly tokens: Token[];
  private readonly file: string;
  private readonly source: string;
  private pos = 0;

  constructor(tokens: Token[], file: string, source: string) {
    this.tokens = tokens;
    this.file = file;
    this.source = source;
  }

  parseProgram(): Program {
    const declarations: Declaration[] = [];
    while (!this.at("eof")) declarations.push(this.parseDeclaration());
    return { file: this.file, declarations };
  }

  // ── Declarații ────────────────────────────────────────────────────────

  private parseDeclaration(): Declaration {
    const head = this.readHead();
    if (!head || !DECLARATION_KEYWORDS.has(head.keyword)) {
      this.fail(
        "Așteptam o declarație: 💡 concept, 📄 paper sau 🧬 agent",
        this.peek().span,
      );
    }
    const name = this.expect(
      "ident",
      `Așteptam un nume după «${head.keyword}»`,
    ).value;
    this.expect("lbrace", "Așteptam «{»");

    if (head.keyword === "agent") return this.parseAgentBody(name, head.span);
    return this.parseDocumentBody(
      head.keyword as "concept" | "paper",
      name,
      head.span,
    );
  }

  /** Corpul unui concept / paper: atribute + text. */
  private parseDocumentBody(
    kind: "concept" | "paper",
    name: string,
    span: Span,
  ): ConceptDecl | PaperDecl {
    const attributes: Attribute[] = [];
    const texts: string[] = [];
    while (!this.at("rbrace")) {
      const tok = this.peek();
      if (tok.kind === "eof")
        this.fail(`Declarația «${name}» nu e închisă (lipsește «}»)`, span);
      if (tok.kind === "attr") attributes.push(this.parseAttribute());
      else if (tok.kind === "text" || tok.kind === "string")
        texts.push(this.next().value);
      else
        this.fail(
          `Neașteptat în ${kind}: așteptam @atribut sau text`,
          tok.span,
        );
    }
    this.expect("rbrace", "Așteptam «}»");
    return { kind, name, attributes, text: texts.join("\n\n"), span };
  }

  /** Corpul unui agent: atribute, persona și noduri de comportament. */
  private parseAgentBody(name: string, span: Span): AgentDecl {
    const attributes: Attribute[] = [];
    const personas: string[] = [];
    const nodes: BehaviorNode[] = [];

    while (!this.at("rbrace")) {
      if (this.at("eof"))
        this.fail(`Agentul «${name}» nu e închis (lipsește «}»)`, span);
      if (this.at("attr")) {
        attributes.push(this.parseAttribute());
        continue;
      }
      const save = this.pos;
      const head = this.readHead();
      if (head?.keyword === "persona") {
        const tok = this.peek();
        if (tok.kind !== "text" && tok.kind !== "string")
          this.fail("Așteptam textul persona-ei", tok.span);
        personas.push(this.next().value);
        continue;
      }
      this.pos = save;
      nodes.push(this.parseNode());
    }
    this.expect("rbrace", "Așteptam «}»");

    const behavior: BehaviorNode | null =
      nodes.length === 0
        ? null
        : nodes.length === 1
          ? nodes[0]!
          : { kind: "sequence", children: nodes, span: nodes[0]!.span };

    return {
      kind: "agent",
      name,
      attributes,
      persona: personas.join("\n\n"),
      behavior,
      span,
    };
  }

  private parseAttribute(): Attribute {
    const tok = this.next();
    const values = [this.parseValue(`Așteptam o valoare pentru @${tok.value}`)];
    while (this.at("comma")) {
      this.next();
      values.push(this.parseValue("Așteptam o valoare după «,»"));
    }
    return { name: tok.value, values, span: tok.span };
  }

  // ── Behavior tree ─────────────────────────────────────────────────────

  private parseNode(): BehaviorNode {
    const head = this.readHead();
    if (!head || !NODE_KEYWORDS.has(head.keyword)) {
      this.fail(
        "Așteptam un nod: 🔀 select, ➡️ sequence, ❓ condiție sau ⚡ acțiune",
        this.peek().span,
      );
    }
    switch (head.keyword) {
      case "select":
      case "sequence":
        return {
          kind: head.keyword,
          children: this.parseNodeBlock(),
          span: head.span,
        };
      case "when":
        return this.parseCondition(head.span);
      default:
        return this.parseAction(head.span);
    }
  }

  private parseNodeBlock(): BehaviorNode[] {
    this.expect("lbrace", "Așteptam «{»");
    const children: BehaviorNode[] = [];
    while (!this.at("rbrace")) {
      if (this.at("eof"))
        this.fail("Bloc neînchis (lipsește «}»)", this.peek().span);
      children.push(this.parseNode());
    }
    this.next();
    if (children.length === 0)
      this.fail("Un bloc de comportament nu poate fi gol", this.peek().span);
    return children;
  }

  private parseCondition(span: Span): ConditionNode {
    const subject = this.expect(
      "ident",
      "Așteptam subiectul condiției (ex: input)",
    ).value;
    const opTok = this.peek();
    let op: ConditionOp;
    if (opTok.kind === "op") op = opTok.value as ConditionOp;
    else if (opTok.kind === "ident" && opTok.value === "has") op = "has";
    else return this.fail("Așteptam un operator: ~, = sau has", opTok.span);
    this.next();
    const value = this.parseValue("Așteptam valoarea condiției");
    return { kind: "condition", subject, op, value, span };
  }

  private parseAction(span: Span): ActionNode {
    const verb = this.expect(
      "ident",
      "Așteptam numele acțiunii (ex: ask, say, recall)",
    ).value;
    const args: Value[] = [];
    while (this.atAny("string", "text", "ref", "number"))
      args.push(this.parseValue(""));
    return { kind: "action", verb, args, span };
  }

  // ── Primitive ─────────────────────────────────────────────────────────

  /**
   * Citește un „cap” de comandă: emoji, cuvânt cheie sau emoji + cuvânt cheie
   * (`🔀 select`, `🔀`, `select`). Returnează null dacă nu e un cap.
   */
  private readHead(): Head | null {
    const tok = this.peek();
    if (tok.kind === "emoji") {
      const keyword = EMOJI_KEYWORDS[tok.value];
      if (!keyword) this.fail(`Emoji necunoscut «${tok.value}»`, tok.span);
      this.next();
      const after = this.peek();
      if (after.kind === "ident" && after.value === keyword) this.next();
      return { keyword, span: tok.span };
    }
    if (
      tok.kind === "ident" &&
      (DECLARATION_KEYWORDS.has(tok.value) ||
        NODE_KEYWORDS.has(tok.value) ||
        tok.value === "persona")
    ) {
      this.next();
      return { keyword: tok.value, span: tok.span };
    }
    return null;
  }

  private parseValue(message: string): Value {
    const tok = this.peek();
    switch (tok.kind) {
      case "string":
      case "text":
        this.next();
        return { kind: "string", value: tok.value, span: tok.span };
      case "ident":
        this.next();
        return { kind: "ident", value: tok.value, span: tok.span };
      case "number":
        this.next();
        return { kind: "number", value: Number(tok.value), span: tok.span };
      case "ref":
        this.next();
        return {
          kind: "ref",
          refKind: REF_SIGILS[tok.sigil!]!,
          id: tok.value,
          span: tok.span,
        };
      default:
        return this.fail(message, tok.span);
    }
  }

  private peek(): Token {
    return this.tokens[this.pos]!;
  }

  private next(): Token {
    const tok = this.tokens[this.pos]!;
    if (tok.kind !== "eof") this.pos++;
    return tok;
  }

  private at(kind: TokenKind): boolean {
    return this.peek().kind === kind;
  }

  private atAny(...kinds: TokenKind[]): boolean {
    return kinds.includes(this.peek().kind);
  }

  private expect(kind: TokenKind, message: string): Token {
    if (!this.at(kind)) this.fail(message, this.peek().span);
    return this.next();
  }

  private fail(message: string, span: Span): never {
    throw new KnSyntaxError(message, span, this.file, this.source);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Krakoa Nexus DSL (KN-DSL) — gramatica Peggy
//
// Parserul se generează din acest fișier la pornire (și la `/reload` în consolă),
// deci o modificare aici se vede imediat, fără pas de build.
//
// Cum adaugi o comandă nouă (ex. un nod 🔁 repeat):
//   1. o regulă de cuvânt cheie în secțiunea „Cuvinte cheie” (RepeatKw);
//   2. o regulă de nod care construiește obiectul AST (Repeat);
//   3. o alternativă în `Node`;
//   4. tipul în src/ast.ts și emoji-ul în src/keywords.ts (pentru afișare);
//   5. execuția în packages/core/src/behavior.ts.
// O acțiune nouă (⚡ summarize ...) nu cere nimic aici: doar un handler în core.
// ─────────────────────────────────────────────────────────────────────────────

{{
  /** Elimină indentarea comună și liniile goale de la capete dintr-un """text""". */
  function dedent(text) {
    const lines = text.replace(/\r/g, "").split("\n");
    while (lines.length && lines[0].trim() === "") lines.shift();
    while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
    const indents = lines
      .filter((l) => l.trim() !== "")
      .map((l) => l.match(/^[ \t]*/)[0].length);
    const min = indents.length ? Math.min(...indents) : 0;
    return lines.map((l) => l.slice(min)).join("\n");
  }

  const REF_KINDS = { "💡": "concept", "📄": "paper", "🧬": "agent" };
}}

{
  const file = options.grammarSource ?? "<input>";

  // Poziții în code point-uri (un emoji = o coloană), ca în mesajele de eroare.
  const lineStarts = [0];
  for (let i = 0; i < input.length; i++) if (input[i] === "\n") lineStarts.push(i + 1);

  function spanAt(offset) {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    return { line: lo + 1, col: Array.from(input.slice(lineStarts[lo], offset)).length + 1 };
  }

  function span() {
    return spanAt(location().start.offset);
  }

  function attrs(items) {
    return items.filter((i) => i.type === "attribute").map((i) => i.attribute);
  }

  function document(kind, name, items, s) {
    const text = items.filter((i) => i.type === "text").map((i) => i.text).join("\n\n");
    return { kind, name, attributes: attrs(items), text, span: s };
  }
}

// ── Program și declarații ───────────────────────────────────────────────────

Program
  = _ declarations:(@Declaration _)* {
      return { file, declarations };
    }

Declaration
  = Concept
  / Paper
  / Agent

Concept
  = s:Pos ConceptKw _ name:Ident _ "{" _ items:(@DocumentItem _)* Close {
      return document("concept", name, items, s);
    }

Paper
  = s:Pos PaperKw _ name:Ident _ "{" _ items:(@DocumentItem _)* Close {
      return document("paper", name, items, s);
    }

DocumentItem
  = attribute:Attribute { return { type: "attribute", attribute }; }
  / text:StringValue    { return { type: "text", text: text.value }; }

Agent
  = s:Pos AgentKw _ name:Ident _ "{" _ items:(@AgentItem _)* Close {
      const nodes = items.filter((i) => i.type === "node").map((i) => i.node);
      const behavior =
        nodes.length === 0 ? null
        : nodes.length === 1 ? nodes[0]
        : { kind: "sequence", children: nodes, span: nodes[0].span };
      const persona = items.filter((i) => i.type === "persona").map((i) => i.text).join("\n\n");
      return { kind: "agent", name, attributes: attrs(items), persona, behavior, span: s };
    }

AgentItem
  = attribute:Attribute { return { type: "attribute", attribute }; }
  / text:Persona        { return { type: "persona", text }; }
  / node:Node           { return { type: "node", node }; }

Persona
  = PersonaKw _ text:StringValue { return text.value; }

// ── Behavior tree ───────────────────────────────────────────────────────────

Node
  = Select
  / Sequence
  / Condition
  / Action

Select
  = s:Pos SelectKw _ children:Block { return { kind: "select", children, span: s }; }

Sequence
  = s:Pos SequenceKw _ children:Block { return { kind: "sequence", children, span: s }; }

Block
  = "{" _ children:(@Node _)* Close {
      if (children.length === 0) error("Un bloc de comportament nu poate fi gol");
      return children;
    }

Condition
  = s:Pos WhenKw _ subject:Ident _ op:Operator _ value:Value {
      return { kind: "condition", subject, op, value, span: s };
    }

Operator "operator (~, = sau has)"
  = "~"
  / "="
  / @"has" !IdentPart

Action
  = s:Pos DoKw _ verb:Ident args:(_ @ActionArg)* {
      return { kind: "action", verb, args, span: s };
    }

// Argumentele unei acțiuni nu pot fi identificatori simpli (s-ar confunda cu
// următoarea comandă scrisă fără emoji).
ActionArg
  = StringValue
  / RefValue
  / NumberValue

// ── Atribute și valori ──────────────────────────────────────────────────────

Attribute
  = s:Pos "@" name:Ident _ first:Value rest:(_ "," _ @Value)* {
      return { name, values: [first, ...rest], span: s };
    }

Value
  = StringValue
  / RefValue
  / NumberValue
  / IdentValue

StringValue
  = s:Pos value:(Text / String) { return { kind: "string", value, span: s }; }

RefValue "referință (💡id, 📄id, 🧬Nume)"
  = s:Pos sigil:$("💡" / "📄" / "🧬") VS? id:Ident {
      return { kind: "ref", refKind: REF_KINDS[sigil], id, span: s };
    }

NumberValue "număr"
  = s:Pos n:$([0-9]+ ("." [0-9]+)?) !IdentPart { return { kind: "number", value: Number(n), span: s }; }

IdentValue
  = s:Pos value:Ident { return { kind: "ident", value, span: s }; }

// Notă: dă nume (ex. `Ident "identificator"`) doar regulilor mici. Peggy raportează
// o regulă cu nume ca un întreg, la poziția unde începe, deci un nume pe o regulă
// mare (Declaration, Node) ar ascunde locul exact al erorii.

// ── Cuvinte cheie ───────────────────────────────────────────────────────────
// Emoji, cuvânt sau ambele: `🔀 select`, `🔀`, `select`.

ConceptKw  "💡 concept"  = "💡" VS? (_ "concept"  !IdentPart)? / "concept"  !IdentPart
PaperKw    "📄 paper"    = "📄" VS? (_ "paper"    !IdentPart)? / "paper"    !IdentPart
AgentKw    "🧬 agent"    = "🧬" VS? (_ "agent"    !IdentPart)? / "agent"    !IdentPart
PersonaKw  "📜 persona"  = "📜" VS? (_ "persona"  !IdentPart)? / "persona"  !IdentPart
SelectKw   "🔀 select"   = "🔀" VS? (_ "select"   !IdentPart)? / "select"   !IdentPart
SequenceKw "➡️ sequence" = "➡" VS? (_ "sequence" !IdentPart)? / "sequence" !IdentPart
WhenKw     "❓ when"     = "❓" VS? (_ "when"     !IdentPart)? / "when"     !IdentPart
DoKw       "⚡ do"       = "⚡" VS? (_ "do"       !IdentPart)? / "do"       !IdentPart

// ── Lexical ─────────────────────────────────────────────────────────────────

Ident "identificator"
  = $(IdentStart (IdentPart / "." &IdentPart)*)

IdentStart = [\p{L}_]u
IdentPart  = [\p{L}\p{N}_-]u

String "șir"
  = '"' chars:(Escape / [^"\\\n])* '"' { return chars.join(""); }
  / '"' { error('Șir neînchis (lipsește " pe aceeași linie)'); }

Escape
  = "\\" c:. { return c === "n" ? "\n" : c === "t" ? "\t" : c; }

Text "text \"\"\"...\"\"\""
  = '"""' body:$(!'"""' .)* '"""' { return dedent(body); }
  / '"""' { error('Text neînchis (lipsește """)'); }

Close "«}»"
  = "}"

Pos = "" { return span(); }

VS = "️"

_ "spațiu"
  = ([ \t\r\n] / Comment)*

Comment
  = "#" [^\n]*

// ─────────────────────────────────────────────────────────────────────────────
// Krakoa Nexus DSL (KN-DSL) v0.2 — gramatica Peggy. Specificația: docs/kn-dsl.md
//
// O singură formă de comandă:   [➡️] EMOJI(cheie: valoare, ...) [ date ] { corp }
//
// Gramatica nu cunoaște emoji-urile: orice emoji e o comandă validă. Ce *înseamnă*
// fiecare emoji decide runtime-ul. De aceea o fațetă nouă (🧩, 🎭, ...) nu cere
// nicio modificare aici.
//
// Parserul se generează din acest fișier la pornire și la `/reload` în consolă.
//
// Notă: dă nume (ex. `Ident "identificator"`) doar regulilor mici. Peggy raportează
// o regulă cu nume ca un întreg, la poziția unde începe, deci un nume pe o regulă
// mare (Command, Expr) ar ascunde locul exact al erorii.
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

  /**
   * Analizează spațiul dintre două noduri. Întoarce rândurile de comentariu
   * (`null` = rând gol, comasat) și dacă spațiul începe cu un rând gol.
   */
  function gap(raw) {
    const out = [];
    raw.split("\n").forEach((line, i, lines) => {
      const t = line.trim();
      if (t.startsWith("#")) out.push(t.replace(/^#\s?/, "").trimEnd());
      else if (t === "" && i > 0 && i < lines.length - 1 && out.at(-1) !== null) out.push(null);
    });
    let leadingBlank = false;
    while (out[0] === null) {
      out.shift();
      leadingBlank = true;
    }
    return { lines: out, leadingBlank };
  }

  function trimBlank(lines) {
    const out = [...lines];
    while (out.at(-1) === null) out.pop();
    return out;
  }
}}

{
  const file = options.grammarSource ?? "<input>";

  // Poziții în code point-uri (un emoji = o coloană), ca în mesajele de eroare.
  const lineStarts = [0];
  for (let i = 0; i < input.length; i++) if (input[i] === "\n") lineStarts.push(i + 1);

  function span() {
    const { start, end } = location();
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= start.offset) lo = mid; else hi = mid - 1;
    }
    const col = Array.from(input.slice(lineStarts[lo], start.offset)).length + 1;
    return { line: lo + 1, col, start: start.offset, end: end.offset };
  }

  /** Atașează de un nod comentariile de deasupra, comentariul de pe rând și rândul gol. */
  function decorate(node, before, after) {
    const comments = { ...node.comments };
    if (before.length) comments.before = before;
    if (after !== null) comments.after = after;
    if (Object.keys(comments).length) node.comments = comments;
    return node;
  }

  /** Transformă `[g0, [nod, comentariu, g1], ...]` în noduri decorate + comentariile de final. */
  function sequence(first, rest, isProgram) {
    let g = gap(first);
    let header = [];
    if (isProgram && rest.length) {
      // comentariile despărțite de prima comandă printr-un rând gol = antetul fișierului
      const split = g.lines.lastIndexOf(null);
      if (split > 0) {
        header = g.lines.slice(0, split);
        g = { lines: g.lines.slice(split + 1), leadingBlank: false };
      }
    }
    const nodes = rest.map(([node, after, next], i) => {
      decorate(node, g.lines, after);
      if (g.leadingBlank && i > 0) node.blankBefore = true;
      g = gap(next);
      return node;
    });
    return { nodes, header, end: trimBlank(g.lines) };
  }
}

// ── Program ─────────────────────────────────────────────────────────────────

Program
  = first:Gap rest:(@Node @Trailing? @Gap)* {
      const { nodes, header, end } = sequence(first, rest, true);
      const program = { file, body: nodes };
      if (header.length) program.header = header;
      if (end.length) program.footer = end;
      return program;
    }

Node
  = Command
  / Call

// ── Comenzi ─────────────────────────────────────────────────────────────────

Command
  = step:Step? emoji:Emoji attrs:(_ @Attrs)? data:(_ @Data)? body:(_ @Body)? {
      const node = { kind: "command", step: step !== null, emoji };
      if (attrs !== null) node.attrs = attrs;
      if (data !== null) node.data = data;
      if (body !== null) {
        node.body = body.nodes;
        if (body.end.length) node.comments = { end: body.end };
      }
      node.span = span();
      return node;
    }

// `➡️ @ID(arg: valoare)`: rulează un fragment; fără ➡️, `@ID(arg: valoare)` îl desface pe loc
Call
  = step:Step? target:Path args:(_ @Attrs)? &{ return step !== null || args !== null; } {
      const node = { kind: "call", step: step !== null, target };
      if (args !== null) node.args = args;
      node.span = span();
      return node;
    }

Step
  = "➡" VS? _

Attrs
  = "(" _ list:(@Attribute|.., _ "," _|) _ ","? _ ")" {
      const seen = new Set();
      for (const a of list) {
        if (seen.has(a.key)) error(`Atributul «${a.key}» apare de două ori`);
        seen.add(a.key);
      }
      return list;
    }

Attribute
  = key:Ident _ ":" _ value:Expr {
      return { key: key.toLowerCase(), value, span: span() };
    }

Data
  = "[" _ list:(@Value|.., _ "," _|) _ ","? _ "]" { return list; }

Body
  = "{" first:Gap rest:(@Node @Trailing? @Gap)* "}" {
      const { nodes, end } = sequence(first, rest, false);
      return { nodes, end };
    }

// ── Expresii ────────────────────────────────────────────────────────────────
// Precedență: not > comparații > and > or. Parantezele schimbă ordinea.

Expr
  = head:And tail:(_ "or" !IdentPart _ @And)* {
      return tail.length ? { op: "or", args: [head, ...tail] } : head;
    }

And
  = head:Not tail:(_ "and" !IdentPart _ @Not)* {
      return tail.length ? { op: "and", args: [head, ...tail] } : head;
    }

Not
  = "not" !IdentPart _ arg:Not { return { op: "not", arg }; }
  / Compare

Compare
  = left:Sum right:(_ @Operator _ @Sum)? {
      return right ? { op: right[0], left, right: right[1] } : left;
    }

// Aritmetică: `@TURN + 3`, `@HP - roll("1d6")`, `@NIVEL * 2`. `+` cu un text lipește textele.
// Minusul cere spații: `@A-1` e un id (cratima face parte din nume).
Sum
  = head:Product tail:(_ @("+" / "-") _ @Product)* {
      return tail.reduce((left, [op, right]) => ({ op, left, right }), head);
    }

Product
  = head:Primary tail:(_ @("*" / "/") _ @Primary)* {
      return tail.reduce((left, [op, right]) => ({ op, left, right }), head);
    }

Primary
  = "(" _ @Expr _ ")"
  / FnCall
  / Value

// Un apel de funcție: `roll("1d20+4")`, `max(@A, 3)`, o funcție sau un zar din workspace.
FnCall "apel de funcție"
  = name:Ident "(" _ args:(@Expr|.., _ "," _|) _ ","? _ ")" {
      return { op: "call", name, args };
    }

Operator "operator (==, !=, >, <, >=, <=, ~, ≈, has)"
  = "==" / "!=" / ">=" / "<=" / ">" / "<" / "~" / "≈" / @"has" !IdentPart

// ── Valori ──────────────────────────────────────────────────────────────────

Value
  = Text
  / String
  / Number
  / Boolean
  / Path

Path "referință (@ID)"
  = "@" head:Ident tail:("::" "@" @Ident)* { return { ref: [head, ...tail] }; }

Boolean
  = value:("true" / "false") !IdentPart { return value === "true"; }

Number "număr"
  = n:$("-"? [0-9]+ ("." [0-9]+)?) !IdentPart { return Number(n); }

String "șir"
  = '"' chars:(Escape / [^"\\\n])* '"' { return chars.join(""); }
  / '"' { error('Șir neînchis (lipsește " pe aceeași linie)'); }

Escape
  = "\\" c:. { return c === "n" ? "\n" : c === "t" ? "\t" : c; }

Text "text \"\"\"...\"\"\""
  = '"""' body:$(!'"""' .)* '"""' { return dedent(body); }
  / '"""' { error('Text neînchis (lipsește """)'); }

// ── Lexical ─────────────────────────────────────────────────────────────────

Emoji "emoji"
  = e:$(!"➡" Pictographic VS? ("‍" Pictographic VS?)*) {
      return e.replace(/️/g, "");
    }

Pictographic = [\p{Extended_Pictographic}]u

Ident "identificator"
  = $([\p{L}_]u IdentPart*)

IdentPart = [\p{L}\p{N}_-]u

VS = "️"

// Spațiul dintre noduri: comentariile de aici se atașează de nodul următor.
// Liniile `%%` (notițe Obsidian) sunt ignorate.
Gap
  = $([ \t\r\n] / Comment / "%%")*

// Comentariul de pe același rând cu un nod.
Trailing
  = [ \t]* "#" text:$[^\n]* { return text.replace(/^\s/, "").trimEnd(); }

// Spațiul din interiorul unei comenzi (comentariile de aici se pierd la rescriere).
_ "spațiu"
  = ([ \t\r\n] / Comment)*

Comment
  = "#" [^\n]*

// Language server-ul KN-DSL: încarcă workspace-ul fișierului deschis (cu textul
// nesalvat din editor), ca `genesis`, și răspunde editorului din language.ts.
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  CodeActionKind,
  CompletionItemKind,
  createConnection,
  DiagnosticSeverity,
  InsertTextFormat,
  ProposedFeatures,
  SymbolKind,
  TextDocuments,
  TextDocumentSyncKind,
  type CodeAction,
  type CompletionItem,
  type Diagnostic as LspDiagnostic,
} from "vscode-languageserver/node";
import { TextDocument } from "vscode-languageserver-textdocument";
import { loadWorkspace, type Workspace } from "@genesis/core";
import {
  complete,
  definition,
  diagnostics,
  findRoot,
  hover,
  readFromDisk,
  references,
  symbols,
  type CompletionKind,
  type Location,
  type ReadText,
} from "./language.ts";

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);

/** Ultimul workspace încărcat, după rădăcină (și ce diagnostice a publicat). */
const loaded = new Map<string, { ws: Workspace; published: Set<string> }>();
const timers = new Map<string, NodeJS.Timeout>();

const pathOf = (uri: string) => fileURLToPath(uri);
const uriOf = (file: string) => pathToFileURL(file).href;

/** Textul unui fișier: din editor, dacă e deschis, altfel de pe disc. */
const read: ReadText = (file) =>
  documents.get(uriOf(file))?.getText() ?? readFromDisk(file);

async function reload(root: string): Promise<Workspace> {
  const overlay = new Map(
    documents
      .all()
      .filter((d) => d.uri.startsWith("file:"))
      .map((d) => [pathOf(d.uri), d.getText()] as const),
  );
  const ws = await loadWorkspace(root, { overlay });
  const previous = loaded.get(root)?.published ?? new Set<string>();
  const byFile = new Map<string, LspDiagnostic[]>();
  for (const d of diagnostics(ws, read)) {
    const list = byFile.get(d.file) ?? [];
    list.push({
      range: d.range,
      message: d.message,
      source: "kn",
      severity: {
        error: DiagnosticSeverity.Error,
        warning: DiagnosticSeverity.Warning,
        hint: DiagnosticSeverity.Hint,
      }[d.severity],
      ...(d.fix && { data: d.fix }),
    });
    byFile.set(d.file, list);
  }
  for (const [file, list] of byFile)
    void connection.sendDiagnostics({ uri: uriOf(file), diagnostics: list });
  // fișierele care nu mai au probleme: golite
  for (const file of previous)
    if (!byFile.has(file))
      void connection.sendDiagnostics({ uri: uriOf(file), diagnostics: [] });
  loaded.set(root, { ws, published: new Set(byFile.keys()) });
  return ws;
}

/** Workspace-ul unui document: cel încărcat, sau îl încarcă acum. */
async function workspaceOf(uri: string): Promise<Workspace | undefined> {
  if (!uri.startsWith("file:")) return undefined;
  const root = findRoot(pathOf(uri));
  if (!root) return undefined;
  return loaded.get(root)?.ws ?? (await reload(root));
}

function schedule(uri: string): void {
  if (!uri.startsWith("file:")) return;
  const root = findRoot(pathOf(uri));
  if (!root) return;
  clearTimeout(timers.get(root));
  timers.set(
    root,
    setTimeout(() => {
      timers.delete(root);
      reload(root).catch((err: unknown) =>
        connection.console.error(String(err)),
      );
    }, 250),
  );
}

connection.onInitialize(() => ({
  capabilities: {
    textDocumentSync: TextDocumentSyncKind.Incremental,
    completionProvider: {
      triggerCharacters: ["@", ":", "(", ",", '"', " ", "\\"],
    },
    hoverProvider: true,
    definitionProvider: true,
    referencesProvider: true,
    documentSymbolProvider: true,
    codeActionProvider: { codeActionKinds: [CodeActionKind.QuickFix] },
  },
}));

documents.onDidOpen((e) => schedule(e.document.uri));
documents.onDidChangeContent((e) => schedule(e.document.uri));
documents.onDidSave((e) => schedule(e.document.uri));

// iconița fiecărui fel de completare (vezi CompletionKind în language.ts)
const KIND: Record<CompletionKind, CompletionItemKind> = {
  command: CompletionItemKind.Snippet,
  symbol: CompletionItemKind.Operator,
  reserved: CompletionItemKind.Constant,
  agent: CompletionItemKind.Class,
  concept: CompletionItemKind.Interface,
  paper: CompletionItemKind.Module,
  fragment: CompletionItemKind.Function,
  table: CompletionItemKind.Enum,
  struct: CompletionItemKind.Struct,
  entity: CompletionItemKind.Reference,
  field: CompletionItemKind.Field,
  attr: CompletionItemKind.Property,
  facet: CompletionItemKind.Color,
  row: CompletionItemKind.EnumMember,
  column: CompletionItemKind.Field,
  key: CompletionItemKind.Property,
  param: CompletionItemKind.TypeParameter,
  event: CompletionItemKind.Event,
  op: CompletionItemKind.Method,
  function: CompletionItemKind.Function,
  value: CompletionItemKind.Value,
};

connection.onCompletion(async ({ textDocument, position }) => {
  const doc = documents.get(textDocument.uri);
  const ws = await workspaceOf(textDocument.uri);
  if (!doc || !ws) return [];
  return complete(ws, doc.getText(), position, pathOf(doc.uri)).map(
    (c): CompletionItem => ({
      label: c.label,
      kind: KIND[c.kind],
      detail: c.detail,
      documentation: c.doc,
      sortText: c.sort,
      filterText: c.label,
      insertTextFormat:
        c.kind === "command" || c.snippet
          ? InsertTextFormat.Snippet
          : InsertTextFormat.PlainText,
      textEdit: {
        range: {
          start: { line: position.line, character: c.from },
          end: position,
        },
        newText: c.insert,
      },
    }),
  );
});

connection.onHover(async ({ textDocument, position }) => {
  const doc = documents.get(textDocument.uri);
  const ws = await workspaceOf(textDocument.uri);
  if (!doc || !ws) return null;
  const value = hover(ws, doc.getText(), position, pathOf(doc.uri));
  return value ? { contents: { kind: "markdown", value } } : null;
});

/** Locul unei declarații, cu coloana convertită la UTF-16. */
function lspLocation(loc: Location) {
  const lineText = (read(loc.file) ?? "").split("\n")[loc.line - 1] ?? "";
  const character = Array.from(lineText)
    .slice(0, loc.col - 1)
    .join("").length;
  const start = { line: loc.line - 1, character };
  return { uri: uriOf(loc.file), range: { start, end: start } };
}

connection.onDefinition(async ({ textDocument, position }) => {
  const doc = documents.get(textDocument.uri);
  const ws = await workspaceOf(textDocument.uri);
  if (!doc || !ws) return null;
  const loc = definition(ws, doc.getText(), position, pathOf(doc.uri));
  return loc ? lspLocation(loc) : null;
});

connection.onReferences(async ({ textDocument, position }) => {
  const doc = documents.get(textDocument.uri);
  const ws = await workspaceOf(textDocument.uri);
  if (!doc || !ws) return [];
  return references(ws, doc.getText(), position, read).map((r) => ({
    uri: uriOf(r.file),
    range: r.range,
  }));
});

const SYMBOL: Record<string, SymbolKind> = {
  paper: SymbolKind.Namespace,
  concept: SymbolKind.Object,
  agent: SymbolKind.Class,
  fragment: SymbolKind.Function,
  struct: SymbolKind.Struct,
  table: SymbolKind.Array,
  channel: SymbolKind.Event,
};

connection.onDocumentSymbol(async ({ textDocument }) => {
  const ws = await workspaceOf(textDocument.uri);
  if (!ws) return [];
  return symbols(ws, pathOf(textDocument.uri)).map((s) => {
    const range = {
      start: { line: s.line, character: 0 },
      end: { line: s.line, character: 0 },
    };
    return {
      name: s.name,
      detail: s.detail,
      kind: SYMBOL[s.kind] ?? SymbolKind.Property,
      range,
      selectionRange: range,
    };
  });
});

// sugestiile cu reparație: aliasul românesc → numele limbajului
connection.onCodeAction(({ textDocument, context }) =>
  context.diagnostics
    .filter((d) => d.data && typeof d.data === "object")
    .map((d): CodeAction => {
      const fix = d.data as { from: string; to: string };
      return {
        title: `Folosește «${fix.to}» în loc de «${fix.from}»`,
        kind: CodeActionKind.QuickFix,
        diagnostics: [d],
        isPreferred: true,
        edit: {
          changes: {
            [textDocument.uri]: [{ range: d.range, newText: fix.to }],
          },
        },
      };
    }),
);

documents.listen(connection);
connection.listen();

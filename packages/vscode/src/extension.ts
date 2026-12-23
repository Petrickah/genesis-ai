// Extensia VS Code: pornește language server-ul KN-DSL (dist/server.cjs) pentru fișierele .kn.
// Serverul rulează cu `node` din PATH (setarea genesis.nodePath), ca să poată încărca
// codul .ts al schemelor; dacă nu-l găsește, rulează cu Node-ul din VS Code, fără cod.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { window, workspace, type ExtensionContext } from "vscode";
import { registerDebugging } from "./debugging.ts";
import {
  LanguageClient,
  TransportKind,
  type LanguageClientOptions,
  type NodeModule,
  type ServerOptions,
} from "vscode-languageclient/node";

let client: LanguageClient | undefined;

/** Node-ul din setare, dacă rulează (versiunea), altfel `undefined`. */
function nodeRuntime(): string | undefined {
  const node = workspace
    .getConfiguration("genesis")
    .get<string>("nodePath", "node");
  if (!node) return undefined;
  try {
    execFileSync(node, ["--version"], { timeout: 5000, stdio: "ignore" });
    return node;
  } catch {
    void window.showWarningMessage(
      `KN-DSL: nu găsesc «${node}» (genesis.nodePath). Editorul merge, dar fără codul .ts al schemelor.`,
    );
    return undefined;
  }
}

export async function activate(context: ExtensionContext): Promise<void> {
  const module = context.asAbsolutePath(join("dist", "server.cjs"));
  const runtime = nodeRuntime();
  const node: NodeModule = {
    module,
    transport: TransportKind.ipc,
    ...(runtime && { runtime }),
  };
  const server: ServerOptions = { run: node, debug: node };
  const options: LanguageClientOptions = {
    documentSelector: [{ scheme: "file", language: "kn" }],
    // codul .ts din workspace rulează doar dacă ai spus că ai încredere în dosar
    initializationOptions: { trusted: workspace.isTrusted },
  };
  client = new LanguageClient("kn", "KN-DSL", server, options);
  registerDebugging(
    context,
    () => client,
    () => runtime,
  );
  await client.start();
  context.subscriptions.push(
    workspace.onDidGrantWorkspaceTrust(() => void client?.restart()),
    workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("genesis.nodePath"))
        void window.showInformationMessage(
          "KN-DSL: genesis.nodePath se aplică după Reload Window.",
        );
    }),
  );
}

export async function deactivate(): Promise<void> {
  await client?.stop();
}

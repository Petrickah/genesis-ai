// Extensia VS Code: pornește language server-ul KN-DSL (dist/server.cjs) pentru fișierele .kn.
import { join } from "node:path";
import type { ExtensionContext } from "vscode";
import {
  LanguageClient,
  TransportKind,
  type LanguageClientOptions,
  type ServerOptions,
} from "vscode-languageclient/node";

let client: LanguageClient | undefined;

export async function activate(context: ExtensionContext): Promise<void> {
  const module = context.asAbsolutePath(join("dist", "server.cjs"));
  const server: ServerOptions = {
    run: { module, transport: TransportKind.ipc },
    debug: { module, transport: TransportKind.ipc },
  };
  const options: LanguageClientOptions = {
    documentSelector: [{ scheme: "file", language: "kn" }],
  };
  client = new LanguageClient("kn", "KN-DSL", server, options);
  await client.start();
}

export async function deactivate(): Promise<void> {
  await client?.stop();
}

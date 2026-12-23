// Depanarea în VS Code: tipul `genesis` (package.json, contributes.debuggers). Adaptorul
// (dist/debug.cjs) pornește printr-o sesiune Node (js-debug), ca breakpoint-urile din codul
// .ts al schemelor să meargă în același proces; sesiunea KN i se conectează pe un port.
import { createConnection, createServer } from "node:net";
import {
  commands,
  debug,
  DebugAdapterExecutable,
  DebugAdapterServer,
  window,
  workspace,
  type DebugAdapterDescriptor,
  type DebugConfiguration,
  type DebugSession,
  type ExtensionContext,
  type QuickPickItem,
  type WorkspaceFolder,
} from "vscode";
import type { LanguageClient } from "vscode-languageclient/node";

const RECENT = "genesis.debug.inputs";
const MAX_RECENT = 12;

/** Un port liber pe 127.0.0.1. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address
          ? resolve(address.port)
          : reject(new Error("niciun port liber")),
      );
    });
  });
}

/** Așteaptă ca adaptorul să asculte pe port. */
async function waitForPort(port: number, ms = 15000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const ok = await new Promise<boolean>((resolve) => {
      const socket = createConnection(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
}

export function registerDebugging(
  context: ExtensionContext,
  client: () => LanguageClient | undefined,
  node: () => string | undefined,
): void {
  const program = context.asAbsolutePath("dist/debug.cjs");
  /** Sesiunile Node pornite pentru o sesiune KN, ca să le opresc împreună. */
  const children = new Map<string, DebugSession>();
  const parents = new Map<string, string>();

  /** Workspace-ul fișierului deschis (îl știe language server-ul) și țintele lui. */
  const targets = async (): Promise<
    { workspace: string; targets: { id: string; label: string }[] } | undefined
  > => {
    const uri = window.activeTextEditor?.document.uri;
    if (!uri || !client()) return undefined;
    return client()!.sendRequest("genesis/targets", { uri: uri.toString() });
  };

  /** Inputul de test: ultimul, plus cele recente; gol = fără input, Esc = renunț. */
  const askInput = async (): Promise<string | undefined> => {
    const recent = context.workspaceState.get<string[]>(RECENT, []);
    const pick = window.createQuickPick<QuickPickItem>();
    pick.title = "Genesis: inputul de test";
    pick.placeholder =
      "Mesajul de test (@INPUT). Enter cu gol: pornește fără input.";
    pick.value = recent[0] ?? "";
    pick.items = recent.map((label) => ({ label }));
    const value = await new Promise<string | undefined>((resolve) => {
      pick.onDidAccept(() => {
        resolve(pick.selectedItems[0]?.label ?? pick.value);
        pick.hide();
      });
      pick.onDidHide(() => resolve(undefined));
      pick.show();
    });
    pick.dispose();
    if (value === undefined) return undefined;
    if (value.trim())
      await context.workspaceState.update(
        RECENT,
        [value, ...recent.filter((r) => r !== value)].slice(0, MAX_RECENT),
      );
    return value;
  };

  const start = async (args: { target?: string; workspace?: string } = {}) => {
    let root = args.workspace;
    let target = args.target;
    if (!target) {
      const found = await targets();
      if (!found) {
        void window.showWarningMessage(
          "Genesis: deschide un fișier .kn din workspace-ul de depanat.",
        );
        return;
      }
      root = found.workspace;
      const chosen = await window.showQuickPick(
        [
          { label: "💬 Un mesaj către agentul principal", id: "" },
          ...found.targets.map((t) => ({ label: t.label, id: t.id })),
        ],
        { title: "Genesis: ce depanezi?" },
      );
      if (!chosen) return;
      target = chosen.id ? `@${chosen.id}` : undefined;
    }
    const input = await askInput();
    if (input === undefined) return;
    await debug.startDebugging(workspace.workspaceFolders?.[0], {
      type: "genesis",
      request: "launch",
      name: `Genesis: ${target ?? "mesaj"}`,
      workspace: root,
      ...(target && { run: target }),
      input,
    });
  };

  context.subscriptions.push(
    debug.registerDebugConfigurationProvider("genesis", {
      async resolveDebugConfiguration(
        _folder: WorkspaceFolder | undefined,
        config: DebugConfiguration,
      ) {
        // F5 fără launch.json: configurarea implicită, cu inputul cerut acum
        if (!config.type) {
          config.type = "genesis";
          config.request = "launch";
          config.name = "Genesis: depanează";
          config.input = "${command:genesis.askInput}";
        }
        if (!config.workspace) {
          const found = await targets();
          if (!found) {
            void window.showWarningMessage(
              "Genesis: deschide un fișier .kn sau pune «workspace» în launch.json.",
            );
            return undefined;
          }
          config.workspace = found.workspace;
        }
        return config;
      },
    }),
    debug.registerDebugAdapterDescriptorFactory("genesis", {
      async createDebugAdapterDescriptor(
        session: DebugSession,
      ): Promise<DebugAdapterDescriptor> {
        const runtime = node();
        if (session.configuration.typescript === false || !runtime)
          return new DebugAdapterExecutable(runtime ?? process.execPath, [
            program,
          ]);
        const port = await freePort();
        await debug.startDebugging(session.workspaceFolder, {
          type: "node",
          request: "launch",
          name: "Genesis · TypeScript",
          runtimeExecutable: runtime,
          program,
          args: ["--port", String(port)],
          console: "internalConsole",
          skipFiles: ["<node_internals>/**", program],
          __genesisParent: session.id,
        });
        if (!(await waitForPort(port)))
          throw new Error("adaptorul Genesis n-a pornit (vezi Debug Console)");
        return new DebugAdapterServer(port);
      },
    }),
    debug.onDidStartDebugSession((s) => {
      const parent = s.configuration.__genesisParent as string | undefined;
      if (parent) {
        children.set(parent, s);
        parents.set(s.id, parent);
      }
    }),
    debug.onDidTerminateDebugSession((s) => {
      const child = children.get(s.id);
      if (child) {
        children.delete(s.id);
        void debug.stopDebugging(child);
      }
      const parent = parents.get(s.id);
      if (parent) {
        parents.delete(s.id);
        children.delete(parent);
        const session = debug.activeDebugSession;
        if (session?.id === parent) void debug.stopDebugging(session);
      }
    }),
  );
  context.subscriptions.push(
    // ${command:genesis.askInput} într-un launch.json: inputul cerut la F5
    commands.registerCommand("genesis.askInput", askInput),
    commands.registerCommand("genesis.debug", start),
  );
}

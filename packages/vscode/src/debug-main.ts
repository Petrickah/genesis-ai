// Pornește adaptorul de depanare: pe un port TCP (`--port P`, când îl pornește o sesiune
// Node, ca breakpoint-urile din .ts să meargă în același proces), altfel pe stdin/stdout.
import { createServer } from "node:net";
import { GenesisDebugSession } from "./debug.ts";

const at = process.argv.indexOf("--port");
const port = at >= 0 ? Number(process.argv[at + 1]) : undefined;

if (port === undefined) {
  const session = new GenesisDebugSession();
  session.start(process.stdin, process.stdout);
} else {
  // o singură sesiune: procesul e al ei. Sesiunea e prima conexiune care trimite ceva;
  // cele care se închid fără date (proba extensiei că portul e deschis) nu contează.
  const server = createServer((socket) => {
    socket.on("error", () => {});
    socket.once("data", (chunk) => {
      server.close();
      socket.pause();
      socket.unshift(chunk);
      const session = new GenesisDebugSession();
      session.setRunAsServer(true);
      session.start(socket, socket);
      socket.resume();
    });
  });
  server.listen(port, "127.0.0.1");
}

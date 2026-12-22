// The server's desktop entry: the desktop app's shell runs it on the native runtime's Node.js with no arguments, and the two talk over
// its standard input and output, one JSON object per line. Its first line says where its environment came from, and only then does it
// load the server's modules, which take their variables from the environment as they load.

process.stdout.write(`${JSON.stringify({ type: "environment", source: "inherited" })}\n`);

const { runDesktopEntry } = await import("./desktop/desktop-entry-server.mjs");
await runDesktopEntry();

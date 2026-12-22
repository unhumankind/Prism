import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { RELEASE, control, hello, project, startApp, stateFolder } from "./fixtures/personal-server.mjs";
import { launch, openPage, settle, skip } from "./fixtures/kit-browser.mjs";

// About Prism shows the person the personal server's release, who started it, and each connected session of another release with how to align it.

const OLDER = "0.0.1";
const updatePlugin = `To align them, update the Prism plugin of this harness to release ${RELEASE} and start a new session: in Claude Code run /plugin marketplace update prism and then /plugin update prism@prism, in Codex run codex plugin marketplace upgrade prism, and in Antigravity update Prism from Settings -> Harnesses or run agy plugin install <path>.`;
const restartAt = (plugin, root) => `To align them, run node "${path.join(root, "dist", "server", "cli.mjs")}" restart-server, which restarts your personal Prism server at release ${plugin} once its calls in progress end, and update the Prism plugin of your other harnesses to release ${plugin}.`;
const page = (discovery, route = "") => `http://127.0.0.1:${discovery.port}/session/${discovery.viewerToken}/${route}`;

async function sessions(context, env = {}) {
  const { root } = await project(context);
  const discovery = await startApp(await stateFolder(context), env);
  const open = async (fields, extra = {}) => {
    const answer = await control(discovery, "/control/sessions", { method: "POST", body: hello({ cwd: root, projectDir: root, ...extra }, fields) });
    assert.equal(answer.status, 200, answer.raw);
  };
  await open({});
  await open({ release: OLDER, client: { name: "codex-mcp-client", version: "0.147.0" } });
  await open({ release: "999.0.0", client: null, pluginRoot: path.join(root, "newer") }, { projectDir: null });
  return { root, discovery };
}

test("§7 the releases route names the server's release and starter and each session of another release with its alignment", async (context) => {
  const { root, discovery } = await sessions(context);
  const answer = await fetch(page(discovery, "api/releases"));
  assert.equal(answer.status, 200);
  assert.deepEqual(await answer.json(), {
    release: RELEASE,
    startedBy: "plugin",
    sessions: [
      { client: { name: "codex-mcp-client", version: "0.147.0" }, projectDir: root, release: OLDER, alignment: updatePlugin },
      { client: null, projectDir: null, release: "999.0.0", alignment: restartAt("999.0.0", path.join(root, "newer")) }
    ]
  });
  assert.equal((await fetch(`http://127.0.0.1:${discovery.port}/session/not-the-token/api/releases`)).status, 404, "the route needs the viewer token");
});

test("§7 the releases route of a server that the desktop app started says so and lists no session of its own release", async (context) => {
  const { root } = await project(context);
  const discovery = await startApp(await stateFolder(context), { PRISM_STARTED_BY: "desktop" });
  await control(discovery, "/control/sessions", { method: "POST", body: hello({ cwd: root, projectDir: root }) });
  assert.deepEqual(await (await fetch(page(discovery, "api/releases"))).json(), { release: RELEASE, startedBy: "desktop", sessions: [] });
});

test("§8 About Prism shows who started the server and each session of another release with how to align it", { skip, timeout: 120000 }, async (context) => {
  const { root, discovery } = await sessions(context);
  const browser = await launch(context);
  const shown = await openPage(browser, page(discovery));
  await shown.locator("#statusbar").getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = shown.getByRole("dialog", { name: "Settings" });
  await dialog.waitFor();
  await dialog.getByRole("treeitem", { name: "About Prism" }).click();
  await settle(shown);
  const about = dialog.getByRole("region", { name: "About Prism" });
  assert.equal((await about.locator("#about-version").innerText()).trim(), RELEASE);
  assert.equal((await about.getByText("Started by a Prism plugin", { exact: true }).count()), 1);
  const list = about.getByRole("list", { name: "Sessions on another release" });
  const rows = await list.getByRole("listitem").allInnerTexts();
  assert.equal(rows.length, 2);
  assert.ok(rows[0].includes("codex-mcp-client 0.147.0") && rows[0].includes(root) && rows[0].includes(`Plugin release ${OLDER}`) && rows[0].includes(updatePlugin), rows[0]);
  assert.ok(rows[1].includes("Unknown client") && rows[1].includes("No project") && rows[1].includes("Plugin release 999.0.0"), rows[1]);
});

test("§8 About Prism shows no session list when every session runs the server's release", { skip, timeout: 120000 }, async (context) => {
  const { root } = await project(context);
  const discovery = await startApp(await stateFolder(context), { PRISM_STARTED_BY: "desktop" });
  await control(discovery, "/control/sessions", { method: "POST", body: hello({ cwd: root, projectDir: root }) });
  const browser = await launch(context);
  const shown = await openPage(browser, page(discovery));
  await shown.locator("#statusbar").getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = shown.getByRole("dialog", { name: "Settings" });
  await dialog.getByRole("treeitem", { name: "About Prism" }).click();
  await settle(shown);
  const about = dialog.getByRole("region", { name: "About Prism" });
  assert.equal((await about.getByText("Started by the Prism desktop app", { exact: true }).count()), 1);
  assert.equal(await about.getByRole("list", { name: "Sessions on another release" }).count(), 0);
});

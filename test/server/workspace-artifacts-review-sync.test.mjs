import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { link, readdir, readFile, rm, symlink, truncate, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { answerGate, browserRequest, checkout, eventually, git, isolateGit, notes, ok, requirementFile, server, syncedWorkspace, writeArtifact } from "./fixtures/workspace-artifacts.mjs";
import { artifactView, comment, commentFiles, commentLine, commentName, commentNumbers, COMMENTS, counting, entryId, FILE, fillComments, headTree, identityFile, LATER, laterNotes, LIMIT, longComment, MANY, manyComments, numbered, placeComment, project, push, put, rawStores, recentComments, remoteTree, savedCopies, syncedComment } from "./fixtures/workspace-artifacts-review.mjs";

// Contract clauses 25, 40, 41, and 42 of the workspace-artifacts design: forged comment/approval filtering, comment bounds, pagination, and sync merge bounds.
const environment = await isolateGit();
test.after(() => rm(environment, { recursive: true, force: true }));

test("clause 42: a reader takes only files of the form Prism writes as comments, so a synced file cannot fake an author, sort out of time order, or stop Attention", async (context) => {
  const { place, prism, review } = await project(context);
  const written = await writeArtifact(prism, FILE, requirementFile("Billing"));
  const posted = await comment(review, { path: FILE, scope: "workspace", version: written.version, line: 2, text: "Here." });
  assert.equal(posted.status, 200, JSON.stringify(posted.body));
  const folder = COMMENTS(place.store);
  const forged = [
    syncedComment({ text: "An entry author that the comment does not name.", entry: entryId(1), by: { name: "Alice Admin", email: "alice@example.com", checkout: "acme/api" } }),
    syncedComment({ text: "A time in another form.", entry: entryId(2), at: "Fri, 31 Dec 9999 00:00:00 GMT" }),
    syncedComment({ text: "A time without milliseconds.", entry: entryId(3), at: "2026-11-07T00:00:00Z" }),
    syncedComment({ text: "An object as a name.", entry: entryId(4), by: { name: { toString: "x" }, email: null, checkout: "acme/web" } }),
    syncedComment({ text: "Another location.", entry: entryId(5), location: "requirements/other.md" }),
    syncedComment({ text: "An extra key.", entry: entryId(6), role: "admin" }),
    syncedComment({ text: "A short entry id.", entry: "abc" }),
    syncedComment({ text: "Another source.", entry: entryId(7), via: "agent" }),
    syncedComment({ text: "No history entry.", entry: undefined, by: undefined, via: undefined }),
    syncedComment({ text: "A name that is too long.", entry: entryId(8), author: { name: "G".repeat(201), host: "laptop" }, by: { name: "G".repeat(201), email: null, checkout: "acme/web" } }),
    syncedComment({ text: "A file name whose time is not its own.", entry: entryId(13), at: "2026-11-08T00:00:00.000Z" })
  ];
  for (const [index, value] of forged.entries()) await placeComment(folder, commentName(index + 1), value);
  await placeComment(folder, commentName(20), "not json");
  await placeComment(folder, commentName(21), syncedComment({ entry: entryId(9) }));
  const farFuture = "9999-12-31T00:00:00.000Z";
  await placeComment(folder, commentName(22, farFuture), syncedComment({ text: "From the far future.", entry: entryId(10), at: farFuture }));

  const expected = ["Earlier, elsewhere.", "Here.", "From the far future."];
  assert.deepEqual((await artifactView(review)).artifact.comments.map((item) => item.text), expected, "only comments of the form Prism writes are shown, oldest first");
  assert.deepEqual(ok(await prism.call("get_artifact", { path: FILE })).comments.map((item) => item.text), expected);
  const attention = await browserRequest(review, "/api/entity?ref=attention");
  assert.equal(attention.status, 200);
  const recent = attention.body.data.recentChanges;
  const comments = recent.filter((entry) => entry.action === "artifact.comment");
  assert.deepEqual(comments.map((entry) => entry.id), [posted.body.applied.id, entryId(9)], "a time far ahead of the clock does not pin a comment to the top of Recent changes, and no file whose name gives another time than its own is listed");
  assert.deepEqual([comments[1].by, comments[1].at, comments[1].via], [{ name: "Grace", email: null, checkout: "acme/web" }, "2026-11-07T00:00:00.000Z", "review-app"]);
  assert.deepEqual(recent.map((entry) => entry.at), recent.map((entry) => entry.at).sort().reverse(), "Recent changes stays newest first");
});

test("clause 42: Recent changes lists an approval from a status record's history only in the form Prism writes", async (context) => {
  const { place, prism, review } = await project(context);
  await writeArtifact(prism, FILE, requirementFile("Billing"));
  const asked = ok(await prism.call("update_artifact", { operations: [{ op: "ask_approval", path: FILE, context: "Billing." }] }));
  const answered = await answerGate(review, { id: asked.artifacts[0].gate, choice: "approve" });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  const genuine = answered.body.applied.id;
  const statusFile = path.join(place.store, "artifact-status", "requirements", "billing.md", "status.json");
  const record = JSON.parse(await readFile(statusFile, "utf8"));
  const item = record.history.find((candidate) => candidate.entry?.id === genuine);
  assert.ok(item, "the status record keeps the approval's history entry");
  const forge = (number, change) => {
    const copy = structuredClone(item);
    copy.entry.id = entryId(number);
    change(copy);
    return copy;
  };
  record.history.push(
    forge(1, (copy) => { copy.entry.by = { ...copy.entry.by, name: "Alice Admin" }; }),
    forge(2, (copy) => { copy.at = copy.entry.at = "Fri, 31 Dec 9999 00:00:00 GMT"; }),
    forge(3, (copy) => { copy.entry.by = { ...copy.entry.by, name: { toString: "x" } }; }),
    forge(4, (copy) => { copy.entry.target = "approval:000000000000"; }),
    forge(5, (copy) => { copy.entry.extra = true; }),
    forge(6, (copy) => { copy.entry.at = "2026-11-07T00:00:00.000Z"; }),
    forge(7, (copy) => { copy.entry.after = { choice: "request-changes", note: "Not like this." }; }),
    forge(8, (copy) => { copy.entry.action = "setting.set"; }),
    forge(9, (copy) => { copy.entry.via = "agent"; }),
    forge(10, (copy) => { copy.at = copy.entry.at = "9999-12-31T00:00:00.000Z"; })
  );
  await writeFile(statusFile, `${JSON.stringify(record)}\n`);
  const attention = await browserRequest(review, "/api/entity?ref=attention");
  assert.equal(attention.status, 200);
  const recent = attention.body.data.recentChanges;
  assert.deepEqual(recent.filter((entry) => entry.artifact?.path === FILE).map((entry) => entry.id), [genuine], "only the approval Prism wrote is listed");
  assert.deepEqual(recent.map((entry) => entry.at), recent.map((entry) => entry.at).sort().reverse(), "Recent changes stays newest first");
});

test("clause 42: a comment file is read only after its size is checked from the opened file, and never through a link", { skip: process.platform === "win32" ? "symbolic links need privileges on Windows" : false }, async (context) => {
  const { place, prism, review } = await project(context);
  const written = await writeArtifact(prism, FILE, requirementFile("Billing"));
  const posted = await comment(review, { path: FILE, scope: "workspace", version: written.version, line: 2, text: "Here." });
  assert.equal(posted.status, 200, JSON.stringify(posted.body));
  const folder = COMMENTS(place.store);
  // A file far above 64 KiB, sparse so that it takes no disk space, which a reader must leave out without reading it.
  const large = path.join(folder, commentName(1));
  await writeFile(large, "");
  await truncate(large, 256 * 1024 * 1024);
  const outside = path.join(place.parent, "outside");
  await placeComment(outside, "comment.json", syncedComment({ text: "Through a file link.", entry: entryId(11) }));
  await symlink(path.join(outside, "comment.json"), path.join(folder, commentName(2)));
  const growth = async (request) => {
    const start = process.memoryUsage().arrayBuffers;
    let peak = start;
    const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().arrayBuffers); }, 1);
    try { return { response: await request(), grown: peak - start }; }
    finally { clearInterval(timer); }
  };
  const limit = 32 * 1024 * 1024;
  await eventually(async () => (await artifactView(review)).artifact, 30000, "the artifact to show");
  const viewed = await growth(() => artifactView(review));
  assert.deepEqual(viewed.response.artifact.comments.map((item) => item.text), ["Here."]);
  assert.ok(viewed.grown < limit, `reading the artifact allocated ${Math.round(viewed.grown / 1048576)} MiB`);
  const attention = await growth(() => recentComments(review));
  assert.deepEqual(attention.response.map((entry) => entry.id), [posted.body.applied.id]);
  assert.ok(attention.grown < limit, `Attention allocated ${Math.round(attention.grown / 1048576)} MiB`);
  assert.deepEqual(ok(await prism.call("get_artifact", { path: FILE })).comments.map((item) => item.text), ["Here."]);

  // A folder of comments that a link puts outside the store is not followed either.
  const elsewhere = path.join(outside, "requirements");
  await placeComment(path.join(elsewhere, "billing.md"), commentName(3), syncedComment({ text: "Through a folder link.", entry: entryId(12) }));
  await rm(path.join(place.store, "artifact-comments", "requirements"), { recursive: true, force: true });
  await symlink(elsewhere, path.join(place.store, "artifact-comments", "requirements"));
  // A hand edit reaches a warm server only through its next write or sync below that folder, or a restart.
  // A comment through the review app is such a write, which the link refuses, and it writes nothing outside the store.
  const linkedBefore = (await readdir(path.join(elsewhere, "billing.md"))).sort();
  const through = await comment(review, { path: FILE, scope: "workspace", version: written.version, line: 2, text: "Through the link." });
  assert.equal(through.status, null, JSON.stringify(through.body));
  assert.equal(through.body.code, "invalid_path", JSON.stringify(through.body));
  assert.deepEqual((await readdir(path.join(elsewhere, "billing.md"))).sort(), linkedBefore, "the refused comment writes nothing through the link");
  assert.deepEqual((await artifactView(review)).artifact.comments, []);
  assert.deepEqual(ok(await prism.call("get_artifact", { path: FILE })).comments, []);
  assert.deepEqual(await recentComments(review), []);
});

test("clause 40: the user guide says where the person reads the number of a line to comment on", async () => {
  const guide = await readFile(new URL("../../docs/user-guide/review-app/documents-and-notes.md", import.meta.url), "utf8");
  const start = guide.indexOf("## Review a file in the record store");
  assert.ok(start >= 0, "the user guide has a section on reviewing a file in the record store");
  const end = guide.indexOf("\n## ", start + 3);
  const section = guide.slice(start, end === -1 ? undefined : end);
  assert.match(section, /Lines of the current version/, "the guide names where every line's number shows");
  assert.doesNotMatch(section, /as the changes show it/, "the guide no longer sends the person to the changes for a number they may not show");
});

test("clause 42: get_artifact returns at most 20 comments in one read, with their total and the offset of the next, and reads from that offset give every comment once", async (context) => {
  const { prism } = await manyComments(context);
  const response = await prism.call("get_artifact", { path: FILE });
  const first = ok(response);
  assert.deepEqual([first.comments.length, first.totalComments, first.nextCommentOffset], [20, MANY, 21], "the first read carries the first 20 comments and says where the next begin");
  // The same read also carries these comments as carried-over notes, at most 20 of them, so its bound covers both pages.
  assert.ok(JSON.stringify(response).length < 600000, `one read holds ${JSON.stringify(response).length} characters`);
  // A page of lines carries a page of comments too, from the comment offset it names.
  const seen = [...first.comments];
  let next = first.nextCommentOffset;
  while (next !== null) {
    const read = ok(await prism.call("get_artifact", { path: FILE, offset: 1, limit: 1, commentOffset: next }));
    assert.ok(read.comments.length <= 20, `a read carries ${read.comments.length} comments`);
    assert.equal(read.totalComments, MANY);
    seen.push(...read.comments);
    next = read.nextCommentOffset;
  }
  assert.deepEqual(commentNumbers(seen), counting(MANY), "the reads joined in order give every comment once, oldest first");
  const past = ok(await prism.call("get_artifact", { path: FILE, commentOffset: MANY + 1 }));
  assert.deepEqual([past.comments, past.totalComments, past.nextCommentOffset], [[], MANY, null], "a read from past the last comment gives none");
  for (const commentOffset of [0, -1, 1.5]) assert.ok((await prism.call("get_artifact", { path: FILE, commentOffset })).error, `commentOffset ${commentOffset} is refused`);
  assert.ok((await prism.call("get_artifact", { path: FILE, offset: 0 })).error, "as an offset of 0 is");
});

test("clause 42: /api/artifact returns at most 20 comments in one read, takes commentOffset as a query parameter, and refuses one that is no whole number of at least 1", async (context) => {
  const { review } = await manyComments(context);
  const view = async (query) => browserRequest(review, `/api/artifact?path=${encodeURIComponent(FILE)}${query}`);
  const first = (await view("")).body.artifact;
  assert.deepEqual([first.comments.length, first.totalComments, first.nextCommentOffset], [20, MANY, 21]);
  const seen = [...first.comments];
  for (let next = first.nextCommentOffset; next !== null;) {
    const page = await view(`&commentOffset=${next}`);
    assert.equal(page.status, 200);
    assert.ok(page.body.artifact.comments.length <= 20);
    seen.push(...page.body.artifact.comments);
    next = page.body.artifact.nextCommentOffset;
  }
  assert.deepEqual(commentNumbers(seen), counting(MANY), "the reads joined in order give every comment once");
  const past = (await view(`&commentOffset=${MANY + 1}`)).body.artifact;
  assert.deepEqual([past.comments, past.nextCommentOffset], [[], null]);
  for (const value of ["0", "-1", "abc", "1.5", "%EF%BC%93", ""]) assert.equal((await view(`&commentOffset=${value}`)).status, 400, `commentOffset=${value} is refused`);
});

test("clause 25: the notes that name saved files hold at most 32 KiB, count what they leave out, and name the sync folder that holds every saved copy", { timeout: 240000 }, async (context) => {
  const place = await syncedWorkspace(context);
  const onA = await server(context, place.a, await checkout(place.a, "api"));
  const onB = await server(context, place.b, await checkout(place.b, "web"));
  const plan = "docs/plans/foo/slice.md";
  const first = await writeArtifact(onA, plan, "# Foo\n\nLine one.\n");
  await eventually(async () => (await onB.call("get_artifact", { path: plan })).result?.structuredContent?.version === first.version, 90000, "machine b pulling the artifact");
  // Another clone of the store's remote plants comments of the form Prism writes at a location that holds no artifact, so a merge saves each one aside.
  const location = "plans/gone/slice.md";
  const planted = path.join(place.parent, "planted");
  execFileSync("git", ["clone", "-q", place.remote, planted]);
  for (const number of counting(MANY)) await placeComment(path.join(planted, "artifact-comments", ...location.split("/")), commentName(number), longComment(number, location));
  git(planted, "add", ".");
  git(planted, "commit", "-q", "-m", "plant");
  git(planted, "push", "-q", "origin", "main");
  ok(await onB.call("update_artifact", { operations: [{ op: "edit", path: plan, expectedVersion: first.version, edits: [{ oldText: "Line one.", newText: "Line one from b." }] }] }));
  const said = await eventually(async () => {
    const text = notes(await onB.call("get_artifact", {}));
    return /Prism left \d+ more saved files? out of this note/.test(text) || text.includes(commentName(MANY)) ? text : null;
  }, 90000, "machine b naming the saved comments");
  assert.ok(Buffer.byteLength(said, "utf8") <= 32 * 1024, `the notes hold ${Buffer.byteLength(said, "utf8")} bytes`);
  const named = counting(MANY).filter((number) => said.includes(commentName(number))).length;
  const left = Number(/Prism left (\d+) more saved files? out of this note/.exec(said)?.[1] ?? 0);
  assert.ok(left > 0, "the notes leave entries out and count them");
  assert.equal(named + left, MANY, "every saved comment is named or counted");
  assert.ok(said.includes(".prism-sync"), "the notes name the sync folder that holds every saved copy");
  assert.equal((await savedCopies(place.storeB)).filter((file) => file.includes(path.join("artifact-comments", ...location.split("/")))).length, MANY, "every comment is saved");
});

test("clause 25: where this machine removed a file and wrote another at its path while the upstream only commented on the first, the removal stands, the later file keeps the path, and the comment is saved and named with its text", async (context) => {
  const { syncRecordStoreNow } = await import("../../dist/server/workflow/record-store-sync.mjs");
  const [OLD_ID, LATER_ID] = ["0123456789abcdef0123456789abcdef", "fedcba9876543210fedcba9876543210"];
  const original = requirementFile("Billing");
  const { remote, a, b } = await rawStores(context, { "artifacts/requirements/billing.md": original, "artifact-identity/requirements/billing.md": identityFile(OLD_ID) });
  // The upstream comments on the file, which leaves its bytes as they were; this machine removed it on purpose and wrote other text at its path, with an identity of its own.
  const commented = `artifact-comments/requirements/billing.md/${commentName(1)}`;
  await put(a, { [commented]: `${JSON.stringify(syncedComment({ text: "On the first file." }))}\n` });
  push(a, "comment");
  await put(b, { "artifacts/requirements/billing.md": LATER, "artifact-identity/requirements/billing.md": identityFile(LATER_ID) });
  const synced = await syncRecordStoreNow(b);
  assert.notEqual(synced.state, "merge_failed", synced.message);
  const atHead = (file) => { try { return git(b, "show", `HEAD:${file}`); } catch { return null; } };
  assert.equal(atHead("artifacts/requirements/billing.md"), LATER.trimEnd(), "this machine's later file keeps the path");
  assert.deepEqual(JSON.parse(atHead("artifact-identity/requirements/billing.md") ?? "null"), { id: LATER_ID }, "with its own identity");
  assert.equal(atHead(commented), null, "and without the comment made on the removed file");
  const saved = await savedCopies(b);
  const comment = saved.find((file) => file.endsWith(path.join("artifact-comments", "requirements", "billing.md", commentName(1))));
  assert.ok(comment, "the comment is saved");
  assert.equal(JSON.parse(await readFile(comment, "utf8")).text, "On the first file.");
  assert.equal(saved.some((file) => file.endsWith(path.join("artifacts", "requirements", "billing.md"))), false, "and nothing of the later file is saved");
  assert.equal(git(remote, "show", "main:artifacts/requirements/billing.md"), LATER.trimEnd(), "the remote holds the later file");
  assert.equal(remoteTree(remote).some((file) => file.startsWith("artifact-comments/")), false, "and no comment");
  const [first, second] = await laterNotes(context, b);
  assert.ok(first.includes(comment), "the next result names the saved comment");
  assert.ok(first.includes(FILE), "and the path it was made on");
  assert.match(first, /workspace/, "and its scope");
  assert.ok(first.includes("On the first file."), "and quotes its text");
  assert.doesNotMatch(first, /Store sync undid this machine's/, "and names nothing of this machine's as undone");
  assert.equal(second.includes(comment), false, "a later result does not name it again");
});

test("clause 42: a merge rewrites location only in a comment of the form Prism writes, so no bytes of a file in a comment folder stop it", async (context) => {
  const { syncRecordStoreNow } = await import("../../dist/server/workflow/record-store-sync.mjs");
  const ID = "0123456789abcdef0123456789abcdef";
  const [from, to] = ["plans/foo/slice.md", "repositories/api/plans/foo/slice.md"];
  // A file named like a comment whose JSON names the artifact's location and nests 6000 arrays deep, which JSON.parse reads and JSON.stringify cannot write.
  const deep = `{"location":"${from}","x":${"[".repeat(6000)}${"]".repeat(6000)}}\n`;
  const planted = `artifact-comments/${from}/${commentName(1)}`;
  const { remote, a, b } = await rawStores(context, { [`artifacts/${from}`]: "# Foo\n", [`artifact-identity/${from}`]: identityFile(ID), "artifacts/plans/bar/slice.md": "# Bar\n", [planted]: deep });
  // The upstream moves the artifact to the repository scope as move_scope does, and this machine comments on another artifact, so its sync merges.
  await put(a, { [`artifacts/${from}`]: null, [`artifact-identity/${from}`]: null, [planted]: null, [`artifacts/${to}`]: "# Foo\n", [`artifact-identity/${to}`]: identityFile(ID) });
  push(a, "move");
  const own = `artifact-comments/plans/bar/slice.md/${commentName(2)}`;
  await put(b, { [own]: `${JSON.stringify(syncedComment({ location: "plans/bar/slice.md", text: "On bar." }))}\n` });
  const synced = await syncRecordStoreNow(b);
  assert.ok(["ok", "conflicts"].includes(synced.state), `${synced.state}: ${synced.message}`);
  assert.ok(remoteTree(remote).includes(own), "this machine's comment reaches the remote");
  assert.equal(git(remote, "show", `main:artifacts/${to}`), "# Foo", "the moved artifact stays where the upstream moved it");
  const again = await syncRecordStoreNow(b);
  assert.equal(again.state, "ok", again.message);
});

test("clause 41: a comment on an artifact whose comment folder already holds 1000 entries is refused with comment_limit and stores nothing", async (context) => {
  const { place, prism, review } = await project(context);
  const written = await writeArtifact(prism, FILE, requirementFile("Billing"));
  await fillComments(COMMENTS(place.store), 1, LIMIT - 1);
  const last = await comment(review, { path: FILE, scope: "workspace", version: written.version, line: 1, text: "The thousandth." });
  assert.equal(last.status, 200, JSON.stringify(last.body));
  assert.equal((await commentFiles(place.store)).length, LIMIT);
  const refusedComment = await comment(review, { path: FILE, scope: "workspace", version: written.version, line: 1, text: "One too many." });
  assert.equal(refusedComment.body.code, "comment_limit", JSON.stringify(refusedComment.body));
  assert.equal((await commentFiles(place.store)).length, LIMIT, "the refused comment stores nothing");
  const read = ok(await prism.call("get_artifact", { path: FILE }));
  assert.equal(read.totalComments, LIMIT, "every one of the 1000 comments is read");
});

test("clause 42: a reader takes no comment from a comment folder of more than 1000 entries, as from a damaged file, and Attention lists none of them", async (context) => {
  const { place, prism, review } = await project(context);
  await writeArtifact(prism, FILE, requirementFile("Billing"));
  const folder = COMMENTS(place.store);
  await fillComments(folder, 1, 1);
  // The other entries are links to the first file, as one blob that a sync writes under many names.
  for (let number = 2; number <= LIMIT + 1; number += 1) await link(path.join(folder, commentName(1)), path.join(folder, commentName(number)));
  const read = ok(await prism.call("get_artifact", { path: FILE }));
  assert.deepEqual([read.comments, read.totalComments, read.nextCommentOffset], [[], 0, null], "get_artifact takes no comment from a folder of 1001 entries");
  const view = (await artifactView(review)).artifact;
  assert.deepEqual([view.comments, view.totalComments], [[], 0], "nor does /api/artifact");
  assert.deepEqual(await recentComments(review), [], "and Attention lists none of them");
  await rm(path.join(folder, commentName(LIMIT + 1)));
  assert.equal(ok(await prism.call("get_artifact", { path: FILE })).totalComments, LIMIT, "a folder of 1000 entries is read again");
});

test("clause 42: Attention's recent changes read only the comment folders of artifacts that the checkout sees", async (context) => {
  const { place, prism, review } = await project(context);
  const written = await writeArtifact(prism, FILE, requirementFile("Billing"));
  const posted = await comment(review, { path: FILE, scope: "workspace", version: written.version, line: 1, text: "On billing." });
  assert.equal(posted.status, 200, JSON.stringify(posted.body));
  // A comment of the form Prism writes, in the folder of a location at which no artifact exists.
  const gone = path.join(place.store, "artifact-comments", "requirements", "gone.md");
  await placeComment(gone, commentName(1), syncedComment({ location: "requirements/gone.md", text: "On no artifact.", entry: entryId(77) }));
  const ids = (await recentComments(review)).map((entry) => entry.id);
  assert.ok(ids.includes(posted.body.applied.id), "the comment on an existing artifact is listed");
  assert.equal(ids.includes(entryId(77)), false, "a comment folder of a location that holds no artifact is left out");
});

test("clause 42: a sync refuses an upstream that holds more than 1000 comment files in one comment folder, or a comment above 64 KiB, and takes a folder of 1000", { timeout: 240000 }, async (context) => {
  const { syncRecordStoreNow } = await import("../../dist/server/workflow/record-store-sync.mjs");
  const base = { "artifacts/requirements/billing.md": requirementFile("Billing"), "artifact-identity/requirements/billing.md": identityFile("0123456789abcdef0123456789abcdef") };
  const folder = "artifact-comments/requirements/billing.md";
  const many = (count) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`${folder}/${commentName(index + 1)}`, commentLine(index + 1)]));
  for (const [label, files, state] of [
    ["1001 comment files", many(LIMIT + 1), "merge_failed"],
    ["a comment above 64 KiB", { [`${folder}/${commentName(1)}`]: `${JSON.stringify(numbered(1)).slice(0, -1)}${" ".repeat(64 * 1024)}}\n` }, "merge_failed"],
    ["1000 comment files", many(LIMIT), "ok"]
  ]) {
    const { a, b } = await rawStores(context, base);
    await put(a, files);
    push(a, label);
    const synced = await syncRecordStoreNow(b);
    assert.equal(synced.state, state, `${label}: ${synced.message}`);
    const held = (await readdir(path.join(b, ...folder.split("/"))).catch(() => [])).length;
    if (state === "merge_failed") {
      assert.ok(synced.message.includes(folder), `the refusal of ${label} names the folder: ${synced.message}`);
      assert.equal(held, 0, `${label} never reaches this machine's disk`);
    } else assert.equal(held, LIMIT, "a folder of 1000 comments syncs");
  }
});

test("clause 42: where this machine's comments would take a merged comment folder past 1000, the upstream's stay and the rest are saved and named, and a local folder past 1000 commits its first 1000", { timeout: 240000 }, async (context) => {
  const { syncRecordStoreNow } = await import("../../dist/server/workflow/record-store-sync.mjs");
  const folder = "artifact-comments/requirements/billing.md";
  const base = { "artifacts/requirements/billing.md": requirementFile("Billing"), "artifact-identity/requirements/billing.md": identityFile("0123456789abcdef0123456789abcdef") };
  for (let number = 1; number < LIMIT; number += 1) base[`${folder}/${commentName(number)}`] = commentLine(number);
  // Each machine adds one comment to a folder of 999, so each stays within the bound and the merge of both would not.
  const { remote, a, b } = await rawStores(context, base);
  await put(a, { [`${folder}/${commentName(LIMIT)}`]: commentLine(LIMIT, { text: "From the upstream." }) });
  push(a, "the thousandth comment");
  const own = `${folder}/${commentName(LIMIT + 1)}`;
  await put(b, { [own]: commentLine(LIMIT + 1, { text: "From this machine." }) });
  const synced = await syncRecordStoreNow(b);
  assert.equal(synced.state, "conflicts", synced.message);
  const merged = headTree(b).filter((file) => file.startsWith(`${folder}/`));
  assert.equal(merged.length, LIMIT, "the merged folder holds 1000 comments");
  assert.ok(merged.includes(`${folder}/${commentName(LIMIT)}`), "the upstream's comment stays");
  assert.equal(merged.includes(own), false, "this machine's comment past the bound is not merged");
  const saved = (await savedCopies(b)).find((file) => file.endsWith(path.join(...own.split("/"))));
  assert.ok(saved, "it is saved");
  assert.equal(JSON.parse(await readFile(saved, "utf8")).text, "From this machine.");
  assert.ok(JSON.stringify(synced.conflicts).includes(commentName(LIMIT + 1)), "and named");
  assert.equal(remoteTree(remote).filter((file) => file.startsWith(`${folder}/`)).length, LIMIT, "the remote holds 1000 comments");

  // A local folder of 1001 comment files, as files put there by hand, commits its first 1000 by file name and withholds the last.
  const second = await rawStores(context, base);
  const extra = [`${folder}/${commentName(LIMIT)}`, `${folder}/${commentName(LIMIT + 1)}`];
  await put(second.b, { [extra[0]]: commentLine(LIMIT), [extra[1]]: commentLine(LIMIT + 1) });
  const local = await syncRecordStoreNow(second.b);
  assert.notEqual(local.state, "merge_failed", local.message);
  assert.deepEqual((local.withheld ?? []).map((entry) => entry.path), [extra[1]], "the comment file past the first 1000 is withheld");
  const pushed = remoteTree(second.remote).filter((file) => file.startsWith(`${folder}/`));
  assert.equal(pushed.length, LIMIT);
  assert.ok(pushed.includes(extra[0]) && !pushed.includes(extra[1]), "the first 1000 by file name reach the remote");
});

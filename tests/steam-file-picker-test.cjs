const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../system_files/usr/libexec/armada/steam-file-picker"), "utf8");
const nextRequest = source.match(/NEXT_REQUEST = """([\s\S]*?)"""/)[1];
const STUB = { result: 2, message: "" };
const settled = () => new Promise((resolve) => setImmediate(resolve));

// A SteamClient whose picker fails like the ARM64 client's unless told otherwise.
function client(open = () => Promise.reject(STUB)) {
  const system = { calls: [], OpenFileDialog(...args) { this.calls.push(args); return open.call(this, ...args); } };
  return { SteamClient: { System: system }, system };
}

function steam(page = client()) {
  const context = vm.createContext({ SteamClient: page.SteamClient });
  context.window = context;
  return { ...page, context, next: (answer) => vm.runInContext(`${nextRequest}(${JSON.stringify(answer)})`, context) };
}

test("a chosen path goes back to the caller", async () => {
  const { system, next } = steam();
  const request = next(null);
  const options = { strTitle: "Pick", bChooseDirectory: true };
  const chosen = system.OpenFileDialog(options);
  assert.deepEqual(JSON.parse(await request), options);
  assert.deepEqual(system.calls, [[options]]);
  next({ path: "/home/armada/Games" });
  assert.equal(await chosen, "/home/armada/Games");
});

test("closing the dialog fails like Steam's own picker", async () => {
  const { system, next } = steam();
  const request = next(null);
  const chosen = system.OpenFileDialog({});
  await request;
  next({ cancelled: true });
  await assert.rejects(chosen, (error) => error.result === 52);
});

test("a dialog that could not be shown fails like before", async () => {
  const { system, next } = steam();
  const request = next(null);
  const chosen = system.OpenFileDialog({});
  await request;
  next({});
  await assert.rejects(chosen, (error) => error === STUB);
});

test("a working picker of Steam's own is never replaced by the dialog", async () => {
  for (const open of [() => Promise.resolve("/steam/chose"), () => Promise.reject({ result: 52, message: "" })]) {
    const { system, next } = steam(client(open));
    let asked = false;
    next(null).then(() => { asked = true; });
    await system.OpenFileDialog({}).then((chosen) => assert.equal(chosen, "/steam/chose"),
      (error) => assert.equal(error.result, 52));
    await settled();
    assert.equal(asked, false);
  }
});

test("a picker of another shape is passed through", async () => {
  const { system, next } = steam(client(() => "not a promise"));
  next(null);
  assert.equal(system.OpenFileDialog({}), "not a promise");
});

test("a Steam without the function is left alone", async () => {
  for (const SteamClient of [undefined, {}, { System: {} }, { System: { OpenFileDialog: "text" } }]) {
    const before = JSON.stringify(SteamClient);
    const { context, next } = steam({ SteamClient });
    next(null);
    await settled();
    assert.equal(JSON.stringify(context.SteamClient), before);
  }
});

test("asking again wraps nothing twice", async () => {
  const { system, next } = steam();
  let request = next(null);
  const wrapped = system.OpenFileDialog;
  for (const folder of ["/one", "/two"]) {
    const chosen = system.OpenFileDialog({});
    await request;
    request = next({ path: folder });
    assert.equal(await chosen, folder);
  }
  assert.equal(system.OpenFileDialog, wrapped);
  assert.equal(system.calls.length, 2);
});

test("a second request while a dialog is open fails like before", async () => {
  const { system, next } = steam();
  const request = next(null);
  const first = system.OpenFileDialog({});
  await request;
  await assert.rejects(system.OpenFileDialog({}), (error) => error === STUB);
  next({ path: "/first" });
  assert.equal(await first, "/first");
});

test("of two requests in the same instant the second fails like before", async () => {
  const { system, next } = steam();
  const request = next(null);
  const first = system.OpenFileDialog({ strTitle: "First" });
  const second = system.OpenFileDialog({ strTitle: "Second" });
  await assert.rejects(second, (error) => error === STUB);
  assert.deepEqual(JSON.parse(await request), { strTitle: "First" });
  next({ path: "/first" });
  assert.equal(await first, "/first");
});

test("without anyone to show the dialog it fails like before", async () => {
  const { system, next } = steam();
  const request = next(null);
  const lost = system.OpenFileDialog({});
  await request;
  // The helper went away during the dialog and a new one asks.
  next(null);
  await assert.rejects(lost, (error) => error === STUB);
});

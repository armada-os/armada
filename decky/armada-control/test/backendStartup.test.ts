import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";
import { configChanges } from "../src/lib/configPatch.ts";
import * as backendError from "../src/lib/backendError.ts";
import * as saves from "../src/lib/configSaveQueue.ts";
const settle = () => new Promise((resolve) => setImmediate(resolve));

function setup() {
  const calls: Array<{ name: string; args: unknown[]; resolve: (value: any) => void; reject: (error: Error) => void }> = [];
  const api = loadModule("backend.ts", {
    "./lib/configPatch": { configChanges },
    "./lib/backendError": backendError,
    "./lib/configSaveQueue": saves,
    "@decky/api": { call: (name: string, ...args: unknown[]) => new Promise((resolve, reject) => { calls.push({ name, args, resolve, reject }); }) },
  });
  return { api, calls };
}

test("charging LED writes can change either setting independently", async () => {
  const { api, calls } = setup();
  const dim = api.setChargingLed({ brightness: 0 });
  const disable = api.setChargingLed({ enabled: false });
  assert.deepEqual(calls.map(({ name, args }) => ({ name, args })), [
    { name: "charging_led", args: [null, 0] },
    { name: "charging_led", args: [false, undefined] },
  ]);
  calls[0].resolve({ enabled: true, brightness: 0 });
  calls[1].resolve({ enabled: false });
  await Promise.all([dim, disable]);
});

test("startup shares an overlapping request and releases both success and failure for subsequent reads", async () => {
  const { api, calls } = setup();
  const first = api.getStartupConfig();
  assert.equal(api.getStartupConfig(), first);
  await settle();
  assert.equal(calls.length, 1);
  calls[0].resolve({ ready: true });
  await first;
  const failed = api.getStartupConfig();
  const rejected = assert.rejects(failed, /offline/);
  await settle();
  calls[1].reject(new Error("offline"));
  await rejected;
  const retry = api.getStartupConfig();
  await settle();
  calls[2].resolve({ ready: true });
  assert.deepEqual(await retry, { ready: true });
});

test("reopening waits for pending metadata saves while fresh recovery reads remain independent", async () => {
  const { api, calls } = setup();
  let finish!: () => void;
  saves.trackConfigSave(new Promise<void>((resolve) => { finish = resolve; }));
  const startup = api.getStartupConfig();
  const recovery = api.getConfig();
  await settle();
  assert.deepEqual(calls.map((call) => call.name), ["get_config"]);
  calls[0].resolve({ recovered: true });
  await recovery;
  finish();
  await settle();
  assert.equal(calls[1].name, "get_initial_config");
  calls[1].resolve({ ready: true });
  assert.deepEqual(await startup, { ready: true });
});

test("a backend error shows the reason from its traceback", async () => {
  const { api, calls } = setup();
  const fail = async (error: Error) => {
    const shown = api.getConfig().catch(String);
    calls[calls.length - 1].reject(error);
    return shown;
  };
  const python = (message: string, pythonTraceback: string | null) =>
    Object.assign(new Error(message), { name: "Python Exception", pythonTraceback });
  const traceback = "Traceback (most recent call last):\n  File \"a.py\", line 1, in run\n    value: int = read()\nException: ";
  assert.equal(await fail(python("", `${traceback}Not a regular file: /home\n`)), "Not a regular file: /home");
  assert.equal(await fail(python("", `${traceback}First line\nNote: second\n`)), "First line\nNote: second");
  assert.equal(await fail(python("", `${traceback}Timed out\n\nThe above exception was the direct cause of the following exception:\n\n${traceback}Could not reload\n`)), "Could not reload");
  assert.equal(await fail(python("Already there", `${traceback}Already there\n`)), "Already there");
  assert.equal(await fail(python("", `${traceback}\n`)), "Python Exception");
  assert.equal(await fail(python("", null)), "Python Exception");
  assert.equal(await fail(new Error("offline")), "Error: offline");
});

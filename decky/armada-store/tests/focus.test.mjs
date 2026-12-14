import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

// focus.ts imports menuReturn.ts, so both are transpiled side by side.
const dir = await mkdtemp(join(tmpdir(), "armada-focus-"));
for (const name of ["focus", "menuReturn"]) {
  const source = await readFile(new URL(`../src/armada-apps/lib/${name}.ts`, import.meta.url), "utf8");
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
  await writeFile(join(dir, `${name}.mjs`), output.replace('from "./menuReturn"', 'from "./menuReturn.mjs"'));
}
const { restoreMenuFocus } = await import(pathToFileURL(join(dir, "focus.mjs")).href);
const { captureModalReturnFocus } = await import(pathToFileURL(join(dir, "menuReturn.mjs")).href);
await rm(dir, { recursive: true, force: true });

// Queued so the test sees focus wait for both the frame and the timer.
const frames = [];
const timers = [];
const flush = () => {
  while (frames.length || timers.length) (frames.shift() ?? timers.shift())();
};
let focused = false;
let scrolled = false;
const control = {
  focus: () => { focused = true; },
  scrollIntoView: () => { scrolled = true; },
};
const saved = { querySelector: () => control };
const root = {
  contains: () => true,
  querySelector: (selector) => {
    assert.equal(selector, '[data-focus-id="app:proton"]');
    return saved;
  },
  ownerDocument: {
    activeElement: null,
    defaultView: { requestAnimationFrame: (callback) => frames.push(callback), setTimeout: (callback) => timers.push(callback) },
  },
};
const target = { dataset: { focusId: "app:proton" } };
globalThis.CSS = { escape: (value) => value };
globalThis.document = { activeElement: { closest: (selector) => selector === "[data-armada-focus-root]" ? root : target } };
const returnFocus = captureModalReturnFocus();
returnFocus();
restoreMenuFocus(root);
assert.equal(focused, false);
assert.equal(frames.length, 1);
frames.shift()();
assert.equal(focused, false);
assert.equal(timers.length, 1);
timers.shift()();
assert.equal(focused, true);
assert.equal(scrolled, true);
focused = false;
restoreMenuFocus(root);
flush();
assert.equal(focused, false);

globalThis.document.activeElement = { closest: () => null };
captureModalReturnFocus()();
restoreMenuFocus(root);
flush();
assert.equal(focused, false);
console.log("focus tests passed: modal dismissal restores the previous panel control");

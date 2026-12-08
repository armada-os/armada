import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const source = await readFile(new URL("../src/armada-apps/lib/focus.ts", import.meta.url), "utf8");
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { captureModalReturnFocus, restoreMenuFocus } = await import(`data:text/javascript;base64,${Buffer.from(output).toString("base64")}`);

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
    defaultView: { requestAnimationFrame: (callback) => callback(), setTimeout: (callback) => callback() },
  },
};
const target = { dataset: { focusId: "app:proton" } };
globalThis.CSS = { escape: (value) => value };
globalThis.document = { activeElement: { closest: (selector) => selector === "[data-armada-focus-root]" ? root : target } };
const returnFocus = captureModalReturnFocus();
returnFocus();
restoreMenuFocus(root);
assert.equal(focused, true);
assert.equal(scrolled, true);
focused = false;
restoreMenuFocus(root);
assert.equal(focused, false);

globalThis.document.activeElement = { closest: () => null };
captureModalReturnFocus()();
restoreMenuFocus(root);
assert.equal(focused, false);
console.log("focus tests passed: modal dismissal restores the previous panel control");

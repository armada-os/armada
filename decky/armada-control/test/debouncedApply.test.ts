import assert from "node:assert/strict";
import test from "node:test";
import { loadModule } from "./helpers/loadModule.ts";

function setup() {
  const timers = new Map<number, () => void>();
  const errors: string[] = [];
  let slots: any[] = [];
  let cleanup: Array<() => void> = [];
  let cursor = 0;
  let timerId = 0;
  const api = loadModule("hooks/useDebouncedApply.ts", {
    "@decky/api": { toaster: { toast: ({ body }: { body: string }) => { errors.push(body); } } },
    react: {
      useRef: (value: any) => { const index = cursor++; return slots[index] ??= { current: value }; },
      useEffect: (effect: () => (() => void)) => { cleanup.push(effect()); },
    },
  }, {
    window: {
      setTimeout: (callback: () => void) => { timers.set(++timerId, callback); return timerId; },
      clearTimeout: (id: number) => { timers.delete(id); },
    },
  });
  return {
    errors,
    mount: (read: () => Promise<any>, show: (value: any) => void, apply: (value: any) => Promise<any>,
      throttle = false, mergePending?: (previous: any, next: any) => any) => {
      slots = [];
      cursor = 0;
      cleanup = [];
      const options = mergePending && { mergePending, showOptimistic: show };
      return api.useDebouncedApply(read, show, apply, "error", 100, throttle, options);
    },
    timerIds: () => [...timers.keys()],
    unmount: () => { for (const close of cleanup) close(); },
    flush: () => { const pending = [...timers.values()]; timers.clear(); for (const callback of pending) callback(); },
    read: (reader: () => Promise<any>) => api.readAfterPendingApplies(reader),
    settle: () => new Promise((resolve) => setImmediate(resolve)),
  };
}

test("reopened panels read after the outgoing panel's pending save", async () => {
  const app = setup();
  let saved = { color: "000000", brightness: 20 };
  let finish!: () => void;
  const update = app.mount(async () => saved, () => {}, (value) => new Promise((resolve) => {
    finish = () => { saved = value; resolve(saved); };
  }));
  update({ color: "0000FF", brightness: 20 });
  update({ color: "FF0000", brightness: 70 });
  app.unmount();
  let loaded = false;
  const next = app.read(async () => { loaded = true; return saved; });
  await app.settle();
  assert.equal(loaded, false);
  finish();
  assert.deepEqual(await next, { color: "FF0000", brightness: 70 });
});

test("late slider responses cannot replace newer edits", async () => {
  const app = setup();
  const shown: number[] = [];
  let finish!: (value: number) => void;
  const update = app.mount(async () => 0, (value) => shown.push(value), (value) => value === 1
    ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve(value));
  update(1);
  app.flush();
  await app.settle();
  update(2);
  app.flush();
  finish(1);
  await app.settle();
  assert.deepEqual(shown, [1, 2, 2]);
  app.unmount();
});

test("throttled applies keep the running timer during a continuous change and send the newest value", async () => {
  for (const throttle of [false, true]) {
    const app = setup();
    const applied: number[] = [];
    const update = app.mount(async () => 0, () => {}, async (value) => { applied.push(value); return value; }, throttle);
    update(1);
    const first = app.timerIds();
    update(2);
    assert.equal(app.timerIds()[0] === first[0], throttle);
    app.flush();
    await app.settle();
    assert.deepEqual(applied, [2]);
    update(3);
    const second = app.timerIds();
    assert.notEqual(second[0], first[0]);
    update(4);
    assert.equal(app.timerIds()[0] === second[0], throttle);
    app.unmount();
    await app.settle();
    assert.deepEqual(applied, [2, 4]);
  }
});

test("partial edits merge only while they are pending", async () => {
  const app = setup();
  const applied: unknown[] = [];
  const update = app.mount(async () => ({}), () => {}, async (value) => {
    applied.push(value);
    return value;
  }, true, (previous, next) => ({ ...previous, ...next }));

  update({ brightness: 12 });
  update({ brightness: 0 });
  update({ enabled: false });
  app.flush();
  update({ enabled: true });
  app.flush();
  await app.settle();
  assert.deepEqual(applied, [{ brightness: 0, enabled: false }, { enabled: true }]);
  app.unmount();
});

test("a failed partial edit is reported even with a newer edit queued", async () => {
  const app = setup();
  const update = app.mount(async () => ({}), () => {}, async (value) => {
    if (value.brightness === 0) throw new Error("dimming failed");
    return value;
  }, true, (previous, next) => ({ ...previous, ...next }));

  update({ brightness: 0 });
  app.flush();
  update({ enabled: false });
  app.flush();
  await app.settle();
  assert.deepEqual(app.errors, ["Error: dimming failed"]);
  app.unmount();
});

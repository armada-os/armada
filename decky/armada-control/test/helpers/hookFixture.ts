export function createHookFixture() {
  const slots: any[] = [];
  const effects = new Map<number, { deps: unknown[]; cleanup?: void | (() => void) }>();
  let cursor = 0;
  let pending: (() => void)[] = [];
  const same = (left: unknown[], right: unknown[]) =>
    left.length === right.length && left.every((value, index) => Object.is(value, right[index]));

  const react = {
    useRef: (value: unknown) => slots[cursor++] ??= { current: value },
    useState: (initial: any) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
      return [slots[index], (next: any) => { slots[index] = typeof next === "function" ? next(slots[index]) : next; }];
    },
    useCallback: (callback: (...args: any[]) => any, deps: unknown[]) => {
      const index = cursor++;
      if (!slots[index] || !same(deps, slots[index].deps)) slots[index] = { callback, deps };
      return slots[index].callback;
    },
    useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
      const index = cursor++;
      const previous = effects.get(index);
      if (previous && same(deps, previous.deps)) return;
      pending.push(() => {
        previous?.cleanup?.();
        effects.set(index, { deps, cleanup: effect() });
      });
    },
  };
  return {
    react,
    begin: () => { cursor = 0; },
    flush: () => {
      const next = pending;
      pending = [];
      next.forEach((effect) => effect());
    },
    unmount: () => { for (const effect of effects.values()) effect.cleanup?.(); },
  };
}

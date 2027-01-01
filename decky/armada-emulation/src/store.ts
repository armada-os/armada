import { useEffect, useState } from "react";

// Module-scope state: Steam unmounts the panel and pages at will, and a job started from one runs on.
export function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      value = next;
      listeners.forEach((listener) => listener());
    },
    use(): T {
      const [current, setCurrent] = useState<T>(() => value);
      useEffect(() => {
        const show = () => setCurrent(() => value);
        listeners.add(show);
        show();
        return () => {
          listeners.delete(show);
        };
      }, []);
      return current;
    },
  };
}

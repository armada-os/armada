// Steam lists an uninstalled compatibility tool until it restarts, so Armada Store
// flags what it removed on the shared window for the rest of the session.
const REGISTRY = Symbol.for("armada.removedComponents");
export const COMPONENTS_CHANGED_EVENT = "armada-components-changed";

function registry(): Record<string, Set<string>> {
  const host = window as any;
  return host[REGISTRY] ||= {};
}

export function isRemovedComponent(kind: "proton" | "turnip", id: string): boolean {
  return !!id && !!registry()[kind]?.has(id);
}

export function onComponentsChanged(listener: () => void): () => void {
  window.addEventListener?.(COMPONENTS_CHANGED_EVENT, listener);
  return () => window.removeEventListener?.(COMPONENTS_CHANGED_EVENT, listener);
}

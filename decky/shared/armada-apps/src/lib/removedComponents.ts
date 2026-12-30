// Steam lists an uninstalled compatibility tool until it restarts, so removals are
// flagged on the shared window, where Armada Control reads them in the same session.
const REGISTRY = Symbol.for("armada.removedComponents");
const COMPONENTS_CHANGED_EVENT = "armada-components-changed";

export function flagComponent(kind: "proton" | "turnip", id: string, removed: boolean): void {
  const host = window as any;
  const registry: Record<string, Set<string>> = host[REGISTRY] ||= {};
  const ids = registry[kind] ||= new Set<string>();
  if (ids.has(id) === removed) return;
  if (removed) ids.add(id);
  else ids.delete(id);
  window.dispatchEvent(new CustomEvent(COMPONENTS_CHANGED_EVENT, { detail: { kind, id, removed } }));
}

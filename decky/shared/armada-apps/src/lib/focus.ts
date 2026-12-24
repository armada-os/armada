// Steam's controller focus follows DOM focus. When a page replaces the focused
// button, focus is left outside the panel and B closes the plugin, so a page
// change moves focus onto the new page. The QAM also remounts the panel when a
// menu opens, so only a page change, never a mount, may move focus.

import { setMenuReturn, takeMenuReturn } from "./menuReturn";

export type PageFocus = { target: string | null };

const FOCUSABLE = "button:not(:disabled), input:not(:disabled)";

export function appFocusId(appId: string) {
  return `app:${appId}`;
}

export function returnFocusAfterMenu(appId: string) {
  setMenuReturn(appFocusId(appId));
}

// A page change makes a remembered row stale.
export function forgetMenuFocus() {
  setMenuReturn(null);
}

// Steam picks its own control while handing focus back, and moving focus
// inside that handoff leaves two controls highlighted, so wait a frame.
export function restoreMenuFocus(root: HTMLElement | null) {
  if (!root) return;
  const target = takeMenuReturn();
  if (!target) return;
  const view = root.ownerDocument.defaultView;
  view?.requestAnimationFrame(() => view.setTimeout(() => {
    const saved = root.querySelector<HTMLElement>(`[data-focus-id="${CSS.escape(target)}"]`);
    const control = saved?.querySelector<HTMLElement>(FOCUSABLE);
    if (!control || control === root.ownerDocument.activeElement) return;
    control.focus({ preventScroll: true });
    control.scrollIntoView({ block: "nearest" });
  }));
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const { overflowY } = getComputedStyle(parent);
    if ((overflowY === "auto" || overflowY === "scroll") && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return null;
}

// Focus the control marked data-focus-id={target}, else the first control.
export function focusPage(root: HTMLElement | null, target: string | null) {
  if (!root) return;
  const saved = target ? root.querySelector<HTMLElement>(`[data-focus-id="${CSS.escape(target)}"]`) : null;
  const control = saved?.matches(FOCUSABLE) ? saved : saved?.querySelector<HTMLElement>(FOCUSABLE);
  if (control) {
    control.focus({ preventScroll: true });
    control.scrollIntoView({ block: "nearest" });
    return;
  }
  root.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });
  scrollParent(root)?.scrollTo({ top: 0, behavior: "instant" });
}

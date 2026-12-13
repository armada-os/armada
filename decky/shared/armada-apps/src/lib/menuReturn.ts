// The panel row that focus goes back to after a menu or modal closes. The
// panel may remount meanwhile, so the first focus it gets back goes there.
let menuReturn: string | null = null;

export function setMenuReturn(id: string | null) {
  menuReturn = id;
}

export function takeMenuReturn() {
  const id = menuReturn;
  menuReturn = null;
  return id;
}

// Call before showing a modal; the returned function, run when the modal is
// dismissed, sends focus back to the panel row that had it.
export function captureModalReturnFocus(): () => void {
  const active = document.activeElement as HTMLElement | null;
  const root = active?.closest<HTMLElement>("[data-armada-focus-root]");
  const target = active?.closest<HTMLElement>("[data-focus-id]");
  const id = root && target && root.contains(target) ? target.dataset.focusId : undefined;
  return () => {
    if (id) menuReturn = id;
  };
}

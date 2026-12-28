import { isEdgeFocusableRegion, revealScrollRegion } from "./scrollRegion";

export const modalSelector = ".armada-control-dialog";
export const footerSelector = ".armada-control-dialog-footer";

function isScrollRegion(element: HTMLElement) {
  const overflow = element.ownerDocument.defaultView?.getComputedStyle(element).overflowY;
  return overflow === "auto" || overflow === "scroll";
}

export function revealModalFocus(boundary: HTMLElement | null, target: HTMLElement | undefined, fieldSelector: string): boolean {
  const modal = boundary?.closest<HTMLElement>(modalSelector);
  if (!target || !boundary?.contains(target) || !modal || target.closest(modalSelector) !== modal) return false;
  const field = (fieldSelector ? target.closest<HTMLElement>(fieldSelector) : null)
    || target.closest<HTMLElement>(".DialogInputLabelGroup");
  const footer = target.closest<HTMLElement>(footerSelector);
  const region = footer || field || target;
  const visible = modal.contains(region) ? region : target;
  for (let parent = visible.parentElement; parent && modal.contains(parent); parent = parent.parentElement) {
    if (!isScrollRegion(parent)) continue;
    const edge = !footer && isEdgeFocusableRegion(parent, visible, "start")
      ? "start"
      : footer || isEdgeFocusableRegion(parent, visible, "end") ? "end" : undefined;
    revealScrollRegion(parent, visible, parent.getBoundingClientRect().top, edge);
  }
  return true;
}

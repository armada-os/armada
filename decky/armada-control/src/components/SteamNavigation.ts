import { Focusable } from "@decky/ui";
import type { FocusableProps, GamepadButton } from "@decky/ui";
import type { ComponentType, Ref, RefAttributes } from "react";

export interface NavigationHandle {
  BFocusWithin: () => boolean;
  TakeFocus: (button?: GamepadButton) => boolean;
}

// Steam provides these focus props on the component Decky exports.
export const SteamNavigation = Focusable as ComponentType<FocusableProps & RefAttributes<HTMLDivElement> & {
  navRef?: Ref<NavigationHandle>;
  focusableIfEmpty?: boolean;
  onMoveLeft?: () => boolean;
  onMoveRight?: () => boolean;
  onMoveDown?: () => boolean;
  scrollIntoViewWhenChildFocused?: boolean | "force";
  fnScrollIntoViewHandler?: (target: { Element?: HTMLElement }) => boolean;
}>;

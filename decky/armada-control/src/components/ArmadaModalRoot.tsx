import { classMap, DialogBody, DialogButton, DialogButtonPrimary, DialogFooter, DialogHeader, Focusable, ModalRoot } from "@decky/ui";
import type { ModalRootProps } from "@decky/ui";
import { useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { steamFieldSelector } from "../lib/scrollRegion";
import { SteamNavigation } from "./SteamNavigation";
import type { NavigationHandle } from "./SteamNavigation";
import { revealModalFocus } from "../lib/modalScroll";
import { ArmadaStyles } from "./ArmadaStyles";
import { useModalReturnFocus } from "./modalFocusView";
import { registerModalFocusScope } from "../lib/modalFocus";

const fieldSelector = steamFieldSelector(classMap);

export function ArmadaDialogFooter({ children }: { children: ReactNode }) {
  return <DialogFooter>
    <Focusable className="armada-control-dialog-footer" flow-children="row" tabIndex={-1} noFocusRing>{children}</Focusable>
  </DialogFooter>;
}

export function ArmadaDialogBody({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <DialogBody className={["armada-control-dialog-body", className].filter(Boolean).join(" ")}>{children}</DialogBody>;
}

export function ArmadaDialogHeader({ children }: { children: ReactNode }) {
  return <DialogHeader>{children}</DialogHeader>;
}

export function ArmadaModalRoot({ children, className = "", modalClassName = "", ...props }: ModalRootProps) {
  const returnFocus = useModalReturnFocus();
  const boundary = useRef<HTMLDivElement>(null);
  const navigation = useRef<NavigationHandle>(null);
  useLayoutEffect(() => {
    const modal = boundary.current?.closest<HTMLElement>(".armada-control-dialog");
    if (!modal) return;
    const scope = registerModalFocusScope(modal, () => navigation.current?.TakeFocus() || false, () => navigation.current?.BFocusWithin() || false, true, returnFocus);
    return () => scope.dispose();
  }, [returnFocus]);
  return (
    <ModalRoot
      {...props}
      className={["armada-control-dialog", className].filter(Boolean).join(" ")}
      modalClassName={["armada-control-dialog-position", modalClassName].filter(Boolean).join(" ")}
    >
      <ArmadaStyles />
      <SteamNavigation
        ref={boundary}
        navRef={navigation}
        className="armada-control-dialog-scroll"
        flow-children="column"
        tabIndex={-1}
        noFocusRing
        scrollIntoViewWhenChildFocused="force"
        fnScrollIntoViewHandler={(target) => revealModalFocus(boundary.current, target.Element, fieldSelector)}
      >{children}</SteamNavigation>
    </ModalRoot>
  );
}

export function ArmadaConfirmModal({ title, description, confirmText, cancelText, onConfirm, closeModal, closeBeforeConfirm = false }: {
  title: ReactNode;
  description: ReactNode;
  confirmText: ReactNode;
  cancelText: ReactNode;
  onConfirm: () => void;
  closeModal?: () => void;
  closeBeforeConfirm?: boolean;
}) {
  const confirm = () => {
    if (closeBeforeConfirm) closeModal?.();
    onConfirm();
    if (!closeBeforeConfirm) closeModal?.();
  };
  // Close-first confirmations handle submit dismissal before running their action.
  return <ArmadaModalRoot closeModal={closeBeforeConfirm ? undefined : closeModal} onCancel={closeModal} onOK={closeBeforeConfirm ? confirm : onConfirm}>
    <ArmadaDialogHeader>{title}</ArmadaDialogHeader>
    <ArmadaDialogBody>{description}</ArmadaDialogBody>
    <ArmadaDialogFooter>
      <DialogButtonPrimary onClick={confirm}>{confirmText}</DialogButtonPrimary>
      <DialogButton onClick={closeModal}>{cancelText}</DialogButton>
    </ArmadaDialogFooter>
  </ArmadaModalRoot>;
}

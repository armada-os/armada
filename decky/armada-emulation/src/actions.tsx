import { useEffect, useState } from "react";
import { errorText } from "./armada-apps/lib/errors";
import * as backend from "./backend";
import { confirm, jobDetails, runSetupJob, showResult, toastDone } from "./dialogs";
import { t, type Key } from "./i18n";

interface ActiveAction {
  action: backend.SetupAction;
  percent: number;
}

// Module scope: a job keeps running, and reporting, while the QAM is closed or
// the tab remounts.
let active: ActiveAction | null = null;
const listeners = new Set<(next: ActiveAction | null) => void>();

const publish = (next: ActiveAction | null) => {
  active = next;
  listeners.forEach((listener) => listener(next));
};

async function startAction(label: string, options: backend.SetupActionOptions) {
  if (active) return;
  publish({ action: options.action, percent: 0 });
  try {
    const status = await runSetupJob(options, (percent) => publish({ action: options.action, percent }));
    if (status.status === "ok") toastDone(label, status.result?.status === "empty" ? t("actions.nothingToBackUp") : undefined);
    else showResult(label, jobDetails(status));
  } catch (error) {
    showResult(label, t("common.error", { error: errorText(error) }));
  } finally {
    publish(null);
  }
}

export interface ActionSection {
  title: Key;
  actions: Array<{ label: Key; action: backend.SetupAction }>;
}

// Least to most overwritten.
export const RESETS: ActionSection = {
  title: "actions.reset",
  actions: [
    { label: "actions.setAllControls", action: "setAllControls" },
    { label: "actions.resetRetroArchConfigs", action: "installRetroArchConfigs" },
    { label: "actions.resetEmulatorConfigs", action: "installEmulatorConfigs" },
  ],
};

const CONFIRMATIONS: Partial<Record<backend.SetupAction, [title: Key, warning: Key, button: Key]>> = {
  setAllControls: ["actions.controlsTitle", "actions.controlsWarning", "actions.setControls"],
  installRetroArchConfigs: ["actions.templatesTitle", "actions.templatesWarning", "actions.reset"],
  installEmulatorConfigs: ["actions.resetTitle", "actions.resetWarning", "actions.reset"],
};

export const runAction = async (label: string, action: backend.SetupAction) => {
  const confirmation = CONFIRMATIONS[action];
  if (confirmation && !(await confirm(t(confirmation[0]), t(confirmation[1]), t(confirmation[2])))) return;
  await startAction(label, { action });
};

export function useActiveAction(): ActiveAction | null {
  const [current, setCurrent] = useState(active);
  useEffect(() => {
    listeners.add(setCurrent);
    return () => {
      listeners.delete(setCurrent);
    };
  }, []);
  return current;
}

import { errorText } from "./armada-apps/lib/errors";
import * as backend from "./backend";
import { confirm, jobDetails, runSetupJob, showResult, toastDone } from "./dialogs";
import { t, type Key } from "./i18n";
import { createStore } from "./store";

interface ActiveAction {
  action: backend.SetupAction;
  percent: number;
}

const active = createStore<ActiveAction | null>(null);

async function startAction(label: string, options: backend.SetupActionOptions) {
  if (active.get()) return;
  active.set({ action: options.action, percent: 0 });
  try {
    const status = await runSetupJob(options, (percent) => active.set({ action: options.action, percent }));
    if (status.status === "ok") toastDone(label, status.result?.status === "empty" ? t("actions.nothingToBackUp") : undefined);
    else showResult(label, jobDetails(status));
  } catch (error) {
    showResult(label, t("common.error", { error: errorText(error) }));
  } finally {
    active.set(null);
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

export const useActiveAction = active.use;

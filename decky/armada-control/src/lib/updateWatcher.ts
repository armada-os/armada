import { toaster } from "@decky/api";
import { getUpdateStatus } from "../backend";
import { t } from "../i18n";
import type { TranslationKey } from "../locales/en";
import type { UpdateStatus } from "../types";

const MESSAGES = new Map<string, TranslationKey>([
  ["no_space", "update.noSpace"],
  ["modified", "update.modified"],
  ["apply_failed", "update.applyFailed"],
  ["unreachable", "update.unreachable"],
]);

export function updateMessage({ result, missing }: UpdateStatus): string {
  // Steam's Storage page counts in 1024s too. Rounded up so freeing the shown amount is enough.
  const size = `${(Math.ceil(missing / 1024 ** 3 * 10) / 10).toFixed(1)} GB`;
  return t(MESSAGES.get(result) ?? "update.checkFailed", { size });
}

export function registerUpdateWatcher(): () => void {
  let stopped = false;
  const shown = new Set<string>();
  const read = () => getUpdateStatus().catch(() => null);
  const previous = read();
  const notify = async () => {
    // Steam also calls this at registration and when a check starts, before the last result is replaced.
    const [old, status] = await Promise.all([previous, read()]);
    if (stopped || !status || status.time === old?.time || status.result === "unreachable") return;
    const id = `${status.result} ${status.version}`;
    if (shown.has(id)) return;
    shown.add(id);
    toaster.toast({ title: t("update.blocked"), body: updateMessage(status) });
  };
  const subscription = window.SteamClient?.Updates?.RegisterForUpdateStateChanges?.(notify);
  return () => {
    stopped = true;
    subscription?.unregister?.();
  };
}

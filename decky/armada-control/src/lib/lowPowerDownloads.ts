const ENABLED_KEY = "system_enable_low_power_downloads";
const BATTERY_KEY = "system_allow_battery_low_power_downloads";
const AC_DISCONNECTED = 1;
const MIN_BATTERY_LEVEL = 0.2;
const TRANSFER_STATES = new Set(["Downloading", "Updating", "Preloading", "Transferring"]);
const writes = new Map<string, { value: boolean }>();
const observers = new Set<() => void>();
let writeTail: Promise<void> = Promise.resolve();

function settingValue(key: string): boolean {
  return writes.get(key)?.value ?? !!clientSetting(key)[0];
}

const notify = () => { for (const observer of observers) observer(); };

function clientSetting(key: string): [any, ((value: any) => unknown) | undefined] {
  const setting = window.settingsStore?.GetClientSetting?.(key);
  return [setting?.[0], setting?.[1]];
}

export function getLowPowerDownloadSettings() {
  return { enabled: settingValue(ENABLED_KEY), onBattery: settingValue(BATTERY_KEY) };
}

export function subscribeLowPowerDownloadSettings(onChange: () => void): () => void {
  const settings = window.SteamClient?.Settings;
  observers.add(onChange);
  let active = true;
  const subscription = settings?.RegisterForSettingsArrayChanges?.(() => {
    // Steam updates its settings store in another native listener.
    queueMicrotask(() => { if (active) onChange(); });
  });
  return () => {
    if (!active) return;
    active = false;
    observers.delete(onChange);
    subscription?.unregister?.();
  };
}

function setClientSetting(key: string, value: boolean): Promise<void> {
  const intent = { value };
  writes.set(key, intent);
  notify();
  const request = writeTail.then(async () => {
    try {
      const setter = clientSetting(key)[1];
      if (!setter) throw new Error("Steam settings are unavailable");
      await Promise.resolve(setter(value));
    } finally {
      if (writes.get(key) === intent) writes.delete(key);
      notify();
    }
  });
  writeTail = request.catch(() => {});
  return request;
}

export const setLowPowerDownloadsEnabled = (value: boolean) => setClientSetting(ENABLED_KEY, value);
export const setLowPowerDownloadsOnBattery = (value: boolean) => setClientSetting(BATTERY_KEY, value);

function downloading(): boolean {
  // Steam keys the local client by "0" alongside remote clients.
  const current = window.downloadsStore?.m_DownloadOverview?.get?.("0");
  return TRANSFER_STATES.has(current?.update_state) && !current.paused;
}

// Same conditions as the Deck: plugged in, or allowed on battery above 20%.
function shouldOffer(): boolean {
  if (!clientSetting(ENABLED_KEY)[0] || !downloading()) return false;
  const battery = window.SystemPowerStore?.batteryState;
  if (!battery?.bHasBattery || battery.eACState !== AC_DISCONNECTED) return true;
  return !!clientSetting(BATTERY_KEY)[0] && battery.flLevel > MIN_BATTERY_LEVEL;
}

// Steam only offers its low-power download mode on Valve and Lenovo hardware, so
// put its confirm modal in front of sleep ourselves. The modal's own Sleep button
// calls InitiateSleep while it is open, which passes through.
export function registerLowPowerDownloadEntry(): () => void {
  let restore = () => {};
  let stopped = false;
  const install = () => {
    const store = window.SuspendResumeStore;
    if (stopped || !store?.InitiateSleep || !store.SetShowConfirmSleepModal) return false;
    const original = store.InitiateSleep;
    const wrapped = function (this: any, ...args: unknown[]) {
      if (!stopped && !this.ShowConfirmSleepModal && shouldOffer()) {
        this.SetShowConfirmSleepModal(true);
        return;
      }
      return original.apply(this, args);
    };
    store.InitiateSleep = wrapped;
    restore = () => { if (store.InitiateSleep === wrapped) store.InitiateSleep = original; };
    return true;
  };
  const timer = install() ? undefined : window.setInterval(() => {
    if (install()) window.clearInterval(timer);
  }, 1000);
  return () => {
    stopped = true;
    window.clearInterval(timer);
    restore();
  };
}

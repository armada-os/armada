const GENERIC_HANDHELD = 100;

function isGenericHandheld(controllerIndex: number): boolean {
  return !!window.controllerConfiguratorStore?.m_controllerList?.some((controller: any) =>
    controller.nControllerIndex === controllerIndex && controller.eControllerType === GENERIC_HANDHELD);
}

// Steam's client finds no community layouts that are compatible with our emulated
// Deck controller, but its interface accepts Steam Deck layouts for it. Ask the
// client for every layout; the Community Layouts tab filters them itself.
export function registerCommunityLayouts(): () => void {
  const input = window.SteamClient?.Input;
  const original = input?.QueryControllerConfigsForApp;
  if (!original) return () => {};
  const wrapped = function (this: unknown, appid: number, controllerIndex: number, compatibleOnly: boolean) {
    return original.call(this, appid, controllerIndex, compatibleOnly && !isGenericHandheld(controllerIndex));
  };
  input.QueryControllerConfigsForApp = wrapped;
  return () => {
    if (input.QueryControllerConfigsForApp === wrapped) input.QueryControllerConfigsForApp = original;
  };
}

export {};

declare global {
  interface Window {
    SteamClient?: any;
    ControllerStore?: any;
    settingsStore?: any;
    securitystore?: any;
    SuspendResumeStore?: any;
    downloadsStore?: any;
    SystemPowerStore?: any;
    appDetailsStore?: any;
    controllerConfiguratorStore?: any;
    Router?: any;
  }
}

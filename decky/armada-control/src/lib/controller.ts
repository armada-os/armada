import { isTranslationKey, t } from "../i18n";

export function controllerErrorKey(error: unknown) {
  const key = typeof error === "string" ? error : (error as Error)?.message || "";
  return key.startsWith("remapping.") && isTranslationKey(key) ? key : "remapping.failed";
}

export function controllerError(error: unknown) {
  return t(controllerErrorKey(error));
}

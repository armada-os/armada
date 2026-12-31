import { t, type TranslationKey } from "../i18n";
import type { ControllerBindings, ControllerProfile } from "../types";

export const disabled = "None";
const groups: TranslationKey[] = [
  "remapping.faceButtons", "remapping.dpad", "remapping.bumpers", "remapping.triggers",
  "remapping.stickClicks", "remapping.system", "remapping.extraButtons", "calibration.leftStick", "calibration.rightStick",
];
const faces: Record<string, string> = { South: "A", East: "B", West: "X", North: "Y" };

const system: Record<string, TranslationKey> = {
  Guide: "remapping.home", QuickAccess: "remapping.qam", QuickAccess2: "remapping.qam2", Screenshot: "remapping.screenshot",
};

const directions: Record<string, TranslationKey> = {
  DPadUp: "remapping.dpadUp", DPadDown: "remapping.dpadDown",
  DPadLeft: "remapping.dpadLeft", DPadRight: "remapping.dpadRight",
};
const cardinal: Record<string, TranslationKey> = {
  up: "remapping.stickUp", down: "remapping.stickDown",
  left: "remapping.stickLeft", right: "remapping.stickRight",
};
export const leftStick = "Gamepad:Axis:LeftStick";
const rightStick = "Gamepad:Axis:RightStick";

export function swapSticks(bindings: ControllerBindings, enabled: boolean) {
  const next = { ...bindings };
  if (enabled) {
    next[leftStick] = rightStick;
    next[rightStick] = leftStick;
  } else {
    delete next[leftStick];
    delete next[rightStick];
  }
  return next;
}

function describe(id: string): [group: TranslationKey, label: string, order: number] {
  const [, kind, name, direction] = id.split(":");
  if (kind === "Axis" && direction) {
    const group = name === "LeftStick" ? "calibration.leftStick" : "calibration.rightStick";
    return [group, t(cardinal[direction], { stick: t(group) }), Object.keys(cardinal).indexOf(direction)];
  }
  if (system[name]) return ["remapping.system", t(system[name]), Object.keys(system).indexOf(name)];
  if (faces[name]) return ["remapping.faceButtons", faces[name], Object.keys(faces).indexOf(name)];
  if (directions[name]) return ["remapping.dpad", t(directions[name]), Object.keys(directions).indexOf(name)];
  const extra = name.replace(/([a-z])([A-Z])/g, "$1 $2");
  if (!name.startsWith("Left") && !name.startsWith("Right")) return ["remapping.extraButtons", extra, 0];
  const left = name.startsWith("Left");
  const side = left ? "L" : "R";
  const order = left ? 0 : 1;
  if (name.endsWith("Stick")) return ["remapping.stickClicks", side + "3", order];
  if (name.endsWith("Bumper")) return ["remapping.bumpers", side + "1", order];
  if (name.endsWith("Trigger")) {
    const click = kind === "Button";
    const label = click ? t(left ? "remapping.leftTriggerClick" : "remapping.rightTriggerClick") : side + "2";
    return ["remapping.triggers", label, order * 2 + Number(click)];
  }
  if (name.endsWith("Top")) return ["remapping.extraButtons", t(left ? "remapping.leftExtra" : "remapping.rightExtra"), order];
  const paddle = Number(name.match(/Paddle(\d+)$/)?.[1] ?? 0);
  return ["remapping.extraButtons", paddle ? side + (paddle + 3) : extra, paddle * 2 + order];
}

export const controlLabel = (id: string) => describe(id)[1];

const systemLabels: Record<string, TranslationKey> = { back: "gameLibrary.back", menu: "remapping.menu" };

export function groupControls(ids: string[], directionsOnly = false, labels: Record<string, string> = {}) {
  const visible = ids.filter((id) => id !== leftStick && id !== rightStick && id.startsWith("Gamepad:Axis:") === directionsOnly);
  const controls = visible.map((data) => {
    const [group, label, order] = describe(data);
    const id = group === "remapping.system" && labels[data];
    const hardware = id && systemLabels[id] ? t(systemLabels[id]) : id;
    const named = hardware && hardware !== label;
    return { data, label: named ? `${hardware} (${label})` : label, order, group };
  }).sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
  return groups.map((group) => ({
    label: t(group), options: controls.filter((control) => control.group === group),
  })).filter((group) => group.options.length);
}

export const isDpad = (input: string) => input.startsWith("Gamepad:Button:DPad");

export function resolveMappings(device: ControllerProfile, bindings: ControllerBindings, defaults: Record<string, string[]>) {
  const { inputs, outputs, requiredOutput } = device;
  const stock = (id: string) => defaults[id] ?? [id];
  const active: ControllerBindings = {};
  for (const id of inputs) {
    const target = bindings[id];
    if (target === disabled || outputs.includes(target)) active[id] = target;
  }
  for (const [id, target] of Object.entries(active)) {
    if (bindings[target] === id && !active[target]) delete active[id];
  }
  const claimed = new Set(Object.values(active));
  const effective = (id: string) => active[id] ? [active[id]] : stock(id).filter((output) => !claimed.has(output));
  const requiredInputs = requiredOutput && outputs.includes(requiredOutput)
    ? inputs.filter((id) => effective(id).includes(requiredOutput)) : [];

  function field(id: string) {
    const label = stock(id).filter(Boolean).map(controlLabel).join(" + ");
    const missing = bindings[id] && !active[id];
    return {
      value: active[id] || (effective(id).length ? "" : disabled),
      description: missing ? t("remapping.unavailable", { output: controlLabel(bindings[id]) }) : undefined,
      defaultLabel: label ? t("gameSettings.inherit", { value: label }) : t("common.default"),
    };
  }

  function assign(source: string, target: string) {
    const next = { ...bindings };
    const restore = !target || target === source;
    const requested = restore ? stock(source) : [target];
    if (restore) delete next[source];
    else next[source] = target;
    if (target === disabled) return next;

    const displaced = Object.keys(bindings).filter((id) => id !== source && requested.includes(bindings[id]));
    for (const id of displaced) next[id] = disabled;

    // Only exchange single outputs. Shortcuts can have several targets.
    if (requested.length !== 1) return next;
    const [output] = requested;
    const singleDefault = (id: string) => stock(id).length === 1 ? stock(id)[0] : undefined;
    const previous = active[source] || singleDefault(source);
    const ownsDefault = (id: string) => !active[id] && singleDefault(id) === output;
    const owner = displaced[0] ?? (inputs.includes(output) && ownsDefault(output) ? output : inputs.find(ownsDefault));
    if (!owner || owner === source || !inputs.includes(owner)) return next;

    const replacement = previous === output ? singleDefault(owner) : previous;
    if (!replacement || !outputs.includes(replacement) || Object.values(next).includes(replacement)) return next;
    if (replacement.startsWith("Gamepad:Axis:") && !isDpad(owner)) return next;
    if (singleDefault(owner) === replacement) delete next[owner];
    else if (owner !== replacement) next[owner] = replacement;
    return next;
  }

  return { active, assign, field, requiredInputs };
}

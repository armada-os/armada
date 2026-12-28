import { beforePatch, findModuleExport } from "@decky/ui";
import { getDeviceId } from "../backend";
import { DeviceDrawing } from "./DeviceDrawing";
import { deviceDrawings } from "./devices";

// Steam minifies its names, so components are found by strings they keep.
function findComponent(...markers: string[]) {
  return findModuleExport((value) => typeof value === "function"
    && markers.every((marker) => value.toString().includes(marker)));
}

// The configurator outline is a CSS background, so its class comes from that rule.
function findOutlineClass() {
  for (const sheet of Array.from(document.styleSheets)) {
    // Cross-origin sheets throw on read.
    let rules: CSSRule[] = [];
    try { rules = Array.from(sheet.cssRules); } catch { continue; }
    for (const rule of rules as CSSStyleRule[]) {
      const match = rule.selectorText?.match(/\.controller_steamos_handheld \.([\w-]+)$/);
      if (match && rule.style.backgroundImage.includes("controller_config")) return match[1];
    }
  }
  return undefined;
}

function patchDrawings(svg: string) {
  const testDrawing = findComponent("touchpadLeftTouchPressure", "highlightL4Grip");
  const launchDrawing = findComponent("ThumbstickMoveAnimation", "highlightAButton");
  const outlineClass = findOutlineClass();

  // Steam's handheld drawing only gets the D-pad as a whole, so the directions
  // are read from its controller store.
  const TestDrawing = (props: Record<string, unknown>) => {
    const input = window.ControllerStore?.ControllerSupportFlowState;
    return (
      <DeviceDrawing svg={svg} variant="test" state={{
        ...props,
        highlightDPadUp: input?.bDPadUp,
        highlightDPadDown: input?.bDPadDown,
        highlightDPadLeft: input?.bDPadLeft,
        highlightDPadRight: input?.bDPadRight,
      }} />
    );
  };
  const LaunchDrawing = ({ animationName }: { animationName?: string }) =>
    <DeviceDrawing svg={svg} variant="launch" animation={animationName} />;

  const replace = (args: any[]) => {
    const [type, props] = args;
    if (testDrawing && type === testDrawing) {
      args[0] = TestDrawing;
    } else if (launchDrawing && type === launchDrawing
      // The launch screen is the only place that passes no input state.
      && Object.keys(props).every((key) => key === "className" || key === "animationName")) {
      args[0] = LaunchDrawing;
    } else if (outlineClass && type === "div" && !props.children
      && typeof props.className === "string" && props.className.split(" ").includes(outlineClass)) {
      // Scoped to Steam's handheld type so external controllers keep their art.
      const scope = `.controller_steamos_handheld .${outlineClass}`;
      args[1] = {
        ...props,
        children: (
          <>
            <style>{`.${outlineClass} > .armada-drawing { display: none; }
              ${scope} { background-image: none !important; }
              ${scope} > .armada-drawing { display: flex; }`}</style>
            <DeviceDrawing svg={svg} variant="outline" />
          </>
        ),
      };
    }
    return args;
  };

  const jsx = (window as any).SP_JSX;
  const patches = [beforePatch(jsx, "jsx", replace), beforePatch(jsx, "jsxs", replace)];
  return () => patches.forEach((patch) => patch.unpatch());
}

export function registerDeviceDrawings() {
  let cancelled = false;
  let unpatch = () => {};
  getDeviceId()
    .then((id) => {
      const svg = deviceDrawings[id];
      if (svg && !cancelled) unpatch = patchDrawings(svg);
    })
    .catch((error) => console.warn("armada: device drawings unavailable", error));
  return () => {
    cancelled = true;
    unpatch();
  };
}

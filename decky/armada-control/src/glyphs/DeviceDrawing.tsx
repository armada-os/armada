import { useLayoutEffect, useMemo, useRef } from "react";
import { drawingStyles } from "./styles";

// Steam's controller drawing props mapped to parts of the SVG.
const highlightParts: Record<string, string[]> = {
  highlightAButton: ["#face-south"],
  highlightBButton: ["#face-east"],
  highlightXButton: ["#face-west"],
  highlightYButton: ["#face-north"],
  highlightDPadUp: ["#dpad-up"],
  highlightDPadDown: ["#dpad-down"],
  highlightDPadLeft: ["#dpad-left"],
  highlightDPadRight: ["#dpad-right"],
  highlightL1Button: ["#l1", "#front-l1"],
  highlightR1Button: ["#r1", "#front-r1"],
  highlightL2Trigger: ["#l2"],
  highlightR2Trigger: ["#r2"],
  highlightViewButton: ["#view"],
  highlightOptionsButton: ["#options"],
  highlightSteamButton: ["#home"],
  highlightQuickAccessButton: ["#back"],
  highlightLeftStick: ["#left-stick circle:nth-of-type(2)"],
  highlightRightStick: ["#right-stick circle:nth-of-type(2)"],
  highlightL4Grip: ["#paddle-left"],
  highlightR4Grip: ["#paddle-right"],
};

// Steam's configurator and launch screens show the device without the top edge.
const frontViewBox = "177 245 670 277";
const stickTravel = 10;

export type DrawingVariant = "test" | "launch" | "outline";

interface DeviceDrawingProps {
  svg: string;
  variant: DrawingVariant;
  state?: Record<string, unknown>;
  // Steam's launch animation name.
  animation?: string;
}

function moveStick(root: Element, id: string, x: unknown, y: unknown) {
  const [, ...cap] = root.querySelectorAll(`#${id} circle`);
  const offset = (value: unknown) => (Number(value) || 0) * stickTravel;
  cap.forEach((circle) => circle.setAttribute("transform", `translate(${offset(x)} ${offset(y)})`));
}

export function DeviceDrawing({ svg, variant, state = {}, animation }: DeviceDrawingProps) {
  const container = useRef<HTMLDivElement>(null);

  // A new object here makes React rebuild the SVG and drop the highlights.
  const html = useMemo(() => ({ __html: svg }), [svg]);

  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    if (variant !== "test") {
      root.querySelector("svg")?.setAttribute("viewBox", frontViewBox);
    }
    for (const [prop, selectors] of Object.entries(highlightParts)) {
      for (const selector of selectors) {
        root.querySelector(selector)?.classList.toggle("armada-on", !!state[prop]);
      }
    }
    moveStick(root, "left-stick", state.leftJoystickX, state.leftJoystickY);
    moveStick(root, "right-stick", state.rightJoystickX, state.rightJoystickY);
  });

  return (
    <>
      <style>{drawingStyles}</style>
      <div
        ref={container}
        className={`armada-drawing armada-drawing-${variant} ${animation ?? ""}`}
        dangerouslySetInnerHTML={html}
      />
    </>
  );
}

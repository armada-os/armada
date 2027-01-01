import assert from "node:assert/strict";
import test from "node:test";
import { elements } from "./helpers/elements.ts";
import { createHookFixture } from "./helpers/hookFixture.ts";
import { loadModule } from "./helpers/loadModule.ts";
import * as fanCurve from "../src/lib/fanCurve.ts";
import * as fanChartLayout from "../src/lib/fanChartLayout.ts";
import { clamp } from "../src/lib/util.ts";

const GamepadButton = { BUMPER_LEFT: 5, BUMPER_RIGHT: 6, DIR_UP: 9, DIR_DOWN: 10, DIR_LEFT: 11, DIR_RIGHT: 12 };

function setup({ fitToDialog = false } = {}) {
  let disabled = false;
  let points = [{ temp: 40, pwm: 50 }, { temp: 70, pwm: 100 }];
  const writes: typeof points[] = [];
  const fixture = createHookFixture();
  let tree: any;
  let resize: () => void;
  let fontSize = fanChartLayout.fanChartLayout.labelSize;
  let revealed: unknown;
  const scrollport = { clientHeight: 300, getBoundingClientRect: () => ({ top: 0 }) };
  const chart = () => elements(tree).find((element) => element.type === "svg").props;
  const viewBox = (): number[] => chart().viewBox.split(" ").map(Number).slice(2);
  const hint = { offsetHeight: 48 };
  const frame = {
    clientWidth: 600,
    get clientHeight(): number { return svg.clientHeight + hint.offsetHeight; },
    get offsetHeight(): number { return this.clientHeight + 4; },
  };
  const svg = {
    parentElement: fitToDialog ? frame : null,
    ownerDocument: { defaultView: {
      ResizeObserver: class {
        constructor(callback: () => void) { resize = callback; }
        observe() {}
        disconnect() {}
      },
      getComputedStyle: () => ({ fontSize: `${fontSize}px`, borderBlockStartWidth: "2px", borderBlockEndWidth: "2px", paddingBlockEnd: "4px" }),
    } },
    get clientWidth() { return fitToDialog ? frame.clientWidth : 280; },
    clientHeight: fitToDialog ? 190 : 170,
    getBoundingClientRect() { return { left: 12, top: 20, width: this.clientWidth, height: this.clientHeight }; },
    getScreenCTM() {
      const { left, top, width, height } = this.getBoundingClientRect();
      const [svgWidth, svgHeight] = viewBox();
      return { inverse: () => ({ left, top, scaleX: svgWidth / width, scaleY: svgHeight / height }) };
    },
    createSVGPoint: () => ({
      x: 0,
      y: 0,
      matrixTransform({ left, top, scaleX, scaleY }: { left: number; top: number; scaleX: number; scaleY: number }) {
        return { x: (this.x - left) * scaleX, y: (this.y - top) * scaleY };
      },
    }),
  };
  const exports = loadModule("components/FanCurveGraph.tsx", (id: string) => {
    if (id === "react") return {
      ...fixture.react,
      useMemo: (callback: () => unknown) => callback(),
      useLayoutEffect: fixture.react.useEffect,
    };
    if (id === "@decky/ui") return { Focusable: "Focusable", GamepadButton };
    if (id === "../i18n") return { t: (key: string) => key };
    if (id === "../lib/fanCurve") return fanCurve;
    if (id === "../lib/fanChartLayout") return fanChartLayout;
    if (id === "../lib/util") return { clamp };
    if (id === "../lib/scrollRegion") return {
      findScrollParent: () => scrollport,
      revealScrollRegion: (_scrollport: unknown, target: unknown) => { revealed = target; },
    };
  });
  function render() {
    fixture.begin();
    tree = exports.FanCurveGraph({ points, disabled, onChange: (next: typeof points) => { writes.push(next); points = next; } });
    chart().ref.current = svg;
    elements(tree).find(({ props }) => props.className === "afc-controller-hint").props.ref.current = hint;
    fixture.flush();
  }
  render();
  if (fitToDialog) render();
  return {
    render, writes,
    frame,
    svg,
    viewBox,
    chartBounds: () => svg.getBoundingClientRect(),
    preferredHeight: () => chart().height,
    grid: () => elements(tree).filter(({ props }) => props.className === "armada-fan-graph-grid").map(({ props }) => props),
    get revealed() { return revealed; },
    resize: (viewportHeight: number, chartHeight: number, labelSize = fontSize) => {
      fontSize = labelSize;
      scrollport.clientHeight = viewportHeight;
      svg.clientHeight = chartHeight;
      resize();
      render();
    },
    setPoints: (next: typeof points) => { points = next; render(); },
    root: () => tree.props,
    circles: () => elements(tree).filter((element) => element.props?.className === "armada-fan-graph-hit-target"),
    disable: (value: boolean) => { disabled = value; render(); },
  };
}

function button(button: number) {
  const event = { detail: { button }, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
  return event;
}

function pointer() {
  let captured = false;
  let captures = 0;
  let releases = 0;
  return {
    currentTarget: {
      setPointerCapture: () => { captured = true; captures++; },
      hasPointerCapture: () => captured,
      releasePointerCapture: () => { captured = false; releases++; },
    },
    pointerId: 1, clientX: 150, clientY: 70,
    captures: () => captures, releases: () => releases,
  };
}

test("the plot fits the scroll viewport and keeps the grid square at its maximum height", () => {
  const app = setup({ fitToDialog: true });
  app.root().onOKButton();
  app.render();
  assert.equal(app.revealed, app.frame);
  app.resize(150, 190);
  assert.equal(app.preferredHeight(), 90);
  assert.equal(app.revealed, app.svg);

  const largeLabel = 2 * fanChartLayout.fanChartLayout.labelSize;
  app.resize(1000, app.frame.clientWidth * fanChartLayout.squareGridHeightRatio, largeLabel);
  const grid = app.grid();
  const horizontal = grid.filter(({ x1, x2 }) => x1 !== x2);
  const vertical = grid.filter(({ y1, y2 }) => y1 !== y2);
  const cellHeight = horizontal[0].y1 - horizontal[1].y1;
  assert.ok(Math.abs(cellHeight - (vertical[1].x1 - vertical[0].x1)) < 0.01);
  app.resize(140, 128, largeLabel);
  const shortGrid = app.grid().filter(({ x1, x2 }) => x1 !== x2);
  assert.ok(shortGrid[0].y1 - shortGrid[1].y1 > largeLabel);
});

test("controller editing contains input, respects neighboring points and exits cleanly", () => {
  const app = setup();
  app.setPoints([{ temp: 40, pwm: 0 }, { temp: 40, pwm: 100 }, { temp: 90, pwm: 255 }]);
  app.root().onOKButton();
  app.render();
  const up = button(GamepadButton.DIR_UP);
  app.root().onGamepadDirection(up);
  app.render();
  assert.equal(up.prevented && up.stopped, true);
  assert.deepEqual({ ...app.writes.at(-1)![0] }, { temp: 40, pwm: 5 });
  app.root().onGamepadDirection(button(GamepadButton.DIR_RIGHT));
  assert.equal(app.writes.length, 1);
  const next = button(GamepadButton.BUMPER_RIGHT);
  app.root().onButtonDown(next);
  app.render();
  assert.equal(next.prevented && next.stopped, true);
  app.root().onGamepadDirection(button(GamepadButton.DIR_DOWN));
  assert.deepEqual({ ...app.writes.at(-1)![1] }, { temp: 40, pwm: 95 });
  app.root().onCancelButton(button(2));
  app.render();
  assert.equal(app.root().onGamepadDirection, undefined);
});

test("pointer drafts commit on release and cancellation never writes the draft", () => {
  const app = setup({ fitToDialog: true });
  const { cx, cy } = app.circles()[1].props;
  const { left, top, width, height } = app.chartBounds();
  const [viewWidth, viewHeight] = app.viewBox();
  const committed = { ...pointer(), clientX: left + cx * width / viewWidth, clientY: top + cy * height / viewHeight };
  app.circles()[0].props.onPointerDown(committed);
  app.circles()[0].props.onPointerMove(committed);
  const secondTouch = { ...pointer(), pointerId: 2 };
  app.circles()[1].props.onPointerDown(secondTouch);
  app.circles()[1].props.onPointerUp(secondTouch);
  assert.equal(secondTouch.captures(), 0);
  assert.equal(app.writes.length, 0);
  app.circles()[0].props.onPointerUp(committed);
  assert.equal(committed.releases(), 1);
  assert.deepEqual({ ...app.writes[0][0] }, { temp: 70, pwm: 100 });
  for (const cancel of ["onPointerCancel", "onLostPointerCapture"]) {
    const interrupted = pointer();
    const handle = app.circles()[0].props;
    handle.onPointerDown(interrupted);
    handle.onPointerMove(interrupted);
    if (cancel === "onLostPointerCapture") interrupted.currentTarget.releasePointerCapture();
    handle[cancel](interrupted);
    handle.onPointerUp(interrupted);
    assert.equal(interrupted.releases(), 1);
    assert.equal(app.writes.length, 1);
  }
  app.disable(true);
  app.circles()[0].props.onPointerDown(pointer());
  app.root().onOKButton();
  app.render();
  assert.equal(app.root().onGamepadDirection, undefined);
});

test("interrupted pointer edits release capture instead of replacing the current curve", () => {
  for (const interrupt of [
    (app: ReturnType<typeof setup>) => app.disable(true),
    (app: ReturnType<typeof setup>) => app.setPoints([{ temp: 35, pwm: 0 }, { temp: 70, pwm: 130 }]),
  ]) {
    const app = setup();
    const event = pointer();
    app.circles()[0].props.onPointerDown(event);
    app.circles()[0].props.onPointerMove(event);
    interrupt(app);
    app.circles()[0].props.onPointerUp(event);
    assert.equal(event.releases(), 1);
    assert.equal(app.writes.length, 0);
  }
});

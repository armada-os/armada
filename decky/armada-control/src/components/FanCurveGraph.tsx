import { Focusable, GamepadButton } from "@decky/ui";
import type { FocusableProps, GamepadEvent } from "@decky/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ComponentType, PointerEvent as ReactPointerEvent } from "react";
import { t } from "../i18n";
import {
  CURVE_PWM_MAX as PWM_MAX,
  CURVE_PWM_MIN as PWM_MIN,
  CURVE_TEMP_MAX as TEMP_MAX,
  CURVE_TEMP_MIN as TEMP_MIN,
  compareCurvePoints,
  pwmToPercent,
} from "../lib/fanCurve";
import type { CurvePoint } from "../lib/fanCurve";
import { fanChartLayout, fanChartViewBox } from "../lib/fanChartLayout";
import { findScrollParent, revealScrollRegion } from "../lib/scrollRegion";
import { clamp } from "../lib/util";

const { width: BASE_WIDTH, height: BASE_HEIGHT, columns, rows, padding } = fanChartLayout;
const TEMP_TICKS = Array.from({ length: columns + 1 }, (_, i) => TEMP_MIN + i * (TEMP_MAX - TEMP_MIN) / columns);
const PWM_TICK_PERCENTS = Array.from({ length: rows + 1 }, (_, i) => i * 100 / rows);
const CONTROLLER_TEMP_STEP = 1;
const CONTROLLER_PWM_STEP = 5;
const GraphFocusable = Focusable as ComponentType<FocusableProps & { focusable: boolean }>;

interface DragState {
  initial: CurvePoint[];
  points: CurvePoint[];
  index: number;
  target: SVGCircleElement;
  pointerId: number;
}

function releaseDrag(drag: DragState | null) {
  if (drag?.target.hasPointerCapture(drag.pointerId)) drag.target.releasePointerCapture(drag.pointerId);
}

export function FanCurveGraph({ points, onChange, currentTemp, disabled = false }: {
  points: CurvePoint[];
  onChange: (next: CurvePoint[]) => void;
  currentTemp?: number | null;
  disabled?: boolean;
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const hintRef = useRef<HTMLDivElement>(null);
  const tickLabelRef = useRef<SVGTextElement>(null);
  const [chartHeight, setChartHeight] = useState(BASE_HEIGHT);
  const [viewBox, setViewBox] = useState({ width: BASE_WIDTH, height: BASE_HEIGHT, scale: 1 });
  const dragRef = useRef<DragState | null>(null);
  const [livePoints, setLivePoints] = useState<CurvePoint[] | null>(null);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [controllerActive, setControllerActive] = useState(false);
  const [controllerIndex, setControllerIndex] = useState(0);
  const editing = controllerActive && !disabled;
  const shown = disabled ? points : livePoints ?? points;
  const sorted = useMemo(() => [...shown].sort(compareCurvePoints), [shown]);
  useEffect(() => {
    if (!disabled) return;
    releaseDrag(dragRef.current);
    dragRef.current = null;
    setLivePoints(null);
    setActiveIndex(null);
    setControllerActive(false);
  }, [disabled]);
  const hasPoints = sorted.length > 0;
  useLayoutEffect(() => {
    const svg = svgRef.current;
    const frame = svg?.parentElement;
    const scrollport = frame && findScrollParent(frame);
    const hint = hintRef.current;
    const view = svg?.ownerDocument.defaultView;
    if (!svg || !frame || !view?.ResizeObserver) return;

    const measure = () => {
      if (scrollport && hint) {
        const style = view.getComputedStyle(frame);
        const insets = [style.borderBlockStartWidth, style.borderBlockEndWidth, style.paddingBlockStart, style.paddingBlockEnd];
        const frameSpace = insets.reduce((total, inset) => total + (Number.parseFloat(inset) || 0), 0);
        const bottomGap = Number.parseFloat(style.paddingBlockEnd) || 0;
        // The dialog height keeps this measurement independent of the SVG size.
        const available = scrollport.clientHeight - hint.offsetHeight - frameSpace - bottomGap;
        setChartHeight(Math.max(1, Math.floor(available)));
      }
      const bounds = svg.getBoundingClientRect();
      if (bounds.width > 0 && bounds.height > 0) {
        const fontSize = Number.parseFloat(view.getComputedStyle(svg).fontSize) || fanChartLayout.labelSize;
        const next = fanChartViewBox(bounds.width / bounds.height, fontSize);
        setViewBox((current) => current.width === next.width && current.height === next.height && current.scale === next.scale ? current : next);
      }
      if (editing && scrollport) {
        const target = frame.offsetHeight <= scrollport.clientHeight ? frame : svg;
        revealScrollRegion(scrollport, target, scrollport.getBoundingClientRect().top);
      }
    };
    const observer = new view.ResizeObserver(measure);
    observer.observe(svg);
    if (scrollport) observer.observe(scrollport);
    if (hint) observer.observe(hint);
    if (tickLabelRef.current) observer.observe(tickLabelRef.current);
    measure();
    return () => observer.disconnect();
  }, [hasPoints, editing]);

  if (!hasPoints) return null;

  const { scale } = viewBox;
  const padLeft = padding.left * scale;
  const padRight = padding.right * scale;
  const padTop = padding.top * scale;
  const padBottom = padding.bottom * scale;
  const plotWidth = viewBox.width - padLeft - padRight;
  const plotHeight = viewBox.height - padTop - padBottom;
  const xForTemp = (temp: number) => padLeft + (clamp(temp, TEMP_MIN, TEMP_MAX) - TEMP_MIN) / (TEMP_MAX - TEMP_MIN) * plotWidth;
  const yForPwm = (pwm: number) => padTop + (1 - (clamp(pwm, PWM_MIN, PWM_MAX) - PWM_MIN) / (PWM_MAX - PWM_MIN)) * plotHeight;

  const eventToPoint = (e: ReactPointerEvent): CurvePoint | null => {
    const svg = svgRef.current;
    const transform = svg?.getScreenCTM();
    if (!svg || !transform) return null;
    const pointer = svg.createSVGPoint();
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    const { x: vbX, y: vbY } = pointer.matrixTransform(transform.inverse());
    if (!Number.isFinite(vbX) || !Number.isFinite(vbY)) return null;
    const temp = Math.round(TEMP_MIN + clamp((vbX - padLeft) / plotWidth, 0, 1) * (TEMP_MAX - TEMP_MIN));
    const pwm = Math.round(PWM_MAX - clamp((vbY - padTop) / plotHeight, 0, 1) * (PWM_MAX - PWM_MIN));
    return { temp: clamp(temp, TEMP_MIN, TEMP_MAX), pwm: clamp(pwm, PWM_MIN, PWM_MAX) };
  };
  const onPointerDown = (index: number) => (e: ReactPointerEvent<SVGCircleElement>) => {
    if (disabled || dragRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { initial: points, points: points.map((p) => ({ ...p })), index, target: e.currentTarget, pointerId: e.pointerId };
    setActiveIndex(index);
    setLivePoints(points.map((p) => ({ ...p })));
  };
  const onPointerMove = (e: ReactPointerEvent<SVGCircleElement>) => {
    if (disabled) return;
    const drag = dragRef.current;
    if (drag?.pointerId !== e.pointerId) return;
    const next = eventToPoint(e);
    if (!next) return;
    drag.points[drag.index] = next;
    setLivePoints([...drag.points]);
  };
  const finishDrag = (e: ReactPointerEvent<SVGCircleElement>, commit: boolean) => {
    const drag = dragRef.current;
    if (drag?.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setActiveIndex(null);
    setLivePoints(null);
    releaseDrag(drag);
    if (commit && !disabled && JSON.stringify(points) === JSON.stringify(drag.initial)) onChange(drag.points);
  };
  const enterControllerMode = () => {
    if (disabled || !points.length) return;
    setControllerActive(true);
    setControllerIndex((current) => clamp(current, 0, points.length - 1));
  };
  const exitControllerMode = () => setControllerActive(false);
  const cycleControllerPoint = (delta: number) => {
    if (disabled || !points.length) return;
    setControllerIndex((current) => (current + delta + points.length) % points.length);
  };
  const moveControllerPoint = (deltaTemp: number, deltaPwm: number) => {
    if (disabled || !points.length) return;
    const index = clamp(controllerIndex, 0, points.length - 1);
    const current = points[index];
    const lowerBound = index > 0 ? points[index - 1].temp : TEMP_MIN;
    const upperBound = index < points.length - 1 ? points[index + 1].temp : TEMP_MAX;
    const nextTemp = clamp(current.temp + deltaTemp, Math.max(TEMP_MIN, lowerBound), Math.min(TEMP_MAX, upperBound));
    const nextPwm = clamp(current.pwm + deltaPwm, PWM_MIN, PWM_MAX);
    if (nextTemp === current.temp && nextPwm === current.pwm) return;
    onChange(points.map((point, i) => (i === index ? { temp: nextTemp, pwm: nextPwm } : point)));
  };
  const handleGraphButtonDown = (e: GamepadEvent) => {
    if (!editing) return;
    switch (e.detail.button) {
      case GamepadButton.BUMPER_LEFT:
        cycleControllerPoint(-1);
        break;
      case GamepadButton.BUMPER_RIGHT:
        cycleControllerPoint(1);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  const handleGraphDirection = (e: GamepadEvent) => {
    if (!editing) return;
    switch (e.detail.button) {
      case GamepadButton.DIR_UP:
        moveControllerPoint(0, CONTROLLER_PWM_STEP);
        break;
      case GamepadButton.DIR_DOWN:
        moveControllerPoint(0, -CONTROLLER_PWM_STEP);
        break;
      case GamepadButton.DIR_RIGHT:
        moveControllerPoint(CONTROLLER_TEMP_STEP, 0);
        break;
      case GamepadButton.DIR_LEFT:
        moveControllerPoint(-CONTROLLER_TEMP_STEP, 0);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const pathD = [
    `M ${padLeft} ${yForPwm(first.pwm)}`,
    `L ${xForTemp(first.temp)} ${yForPwm(first.pwm)}`,
    ...sorted.slice(1).map((p) => `L ${xForTemp(p.temp)} ${yForPwm(p.pwm)}`),
    `L ${padLeft + plotWidth} ${yForPwm(last.pwm)}`,
  ].join(" ");
  const fanStopActive = first.pwm === 0;
  let fanStopBoundaryTemp = first.temp;
  for (const point of sorted) {
    if (point.pwm !== 0) break;
    fanStopBoundaryTemp = point.temp;
  }
  const fanStopX = xForTemp(fanStopBoundaryTemp);
  const hasCurrentTemp = typeof currentTemp === "number" && Number.isFinite(currentTemp);
  const currentTempX = hasCurrentTemp ? xForTemp(currentTemp as number) : 0;
  const interpolatePwm = (temp: number) => {
    if (temp <= first.temp) return first.pwm;
    if (temp >= last.temp) return last.pwm;
    for (let i = 0; i < sorted.length - 1; i += 1) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (temp >= a.temp && temp <= b.temp) {
        const t = b.temp === a.temp ? 0 : (temp - a.temp) / (b.temp - a.temp);
        return a.pwm + t * (b.pwm - a.pwm);
      }
    }
    return last.pwm;
  };
  const currentTempY = hasCurrentTemp ? yForPwm(interpolatePwm(currentTemp as number)) : 0;

  return (
    <GraphFocusable
      className={editing ? "afc-graph-focusable afc-graph-editing" : "afc-graph-focusable"}
      focusClassName="afc-graph-focused"
      focusable={!disabled}
      aria-disabled={disabled}
      onActivate={enterControllerMode}
      onOKButton={enterControllerMode}
      onCancelButton={editing ? (event) => {
        event.preventDefault();
        event.stopPropagation();
        exitControllerMode();
      } : undefined}
      onButtonDown={editing ? handleGraphButtonDown : undefined}
      onGamepadDirection={editing ? handleGraphDirection : undefined}
      onGamepadBlur={editing ? exitControllerMode : undefined}
      onOKActionDescription={editing || disabled ? undefined : t("fanCurve.editPoint")}
      onCancelActionDescription={editing ? t("fanCurve.stopEditing") : undefined}
      actionDescriptionMap={editing ? {
        [GamepadButton.BUMPER_LEFT]: t("fanCurve.previousPoint"),
        [GamepadButton.BUMPER_RIGHT]: t("fanCurve.nextPoint"),
      } : undefined}
    >
      <svg
        ref={svgRef}
        height={chartHeight}
        viewBox={`0 0 ${viewBox.width} ${viewBox.height}`}
        className="armada-fan-graph"
      >
        <rect className="armada-fan-graph-surface" x={padLeft} y={padTop} width={plotWidth} height={plotHeight} />
      {fanStopActive ? (
        <g pointerEvents="none">
          <rect className="armada-fan-graph-stop" x={padLeft} y={padTop} width={Math.max(0, fanStopX - padLeft)} height={plotHeight} />
          <line className="armada-fan-graph-stop-line" x1={fanStopX} x2={fanStopX} y1={padTop} y2={padTop + plotHeight} strokeDasharray="2,2" />
          <text className="armada-fan-graph-warning" x={padLeft + 2 * scale} y={padTop + 9 * scale} textAnchor="start">
            {t("fanCurve.stopped")}
          </text>
        </g>
      ) : null}
      {PWM_TICK_PERCENTS.map((percent) => {
        const y = padTop + (1 - percent / 100) * plotHeight;
        return (
          <g key={`pwm-${percent}`}>
            <line className="armada-fan-graph-grid" x1={padLeft} x2={padLeft + plotWidth} y1={y} y2={y} />
            <text ref={percent === 100 ? tickLabelRef : undefined} x={padLeft - 4 * scale} y={y + 3 * scale} textAnchor="end">
              {`${percent}%`}
            </text>
          </g>
        );
      })}
      {TEMP_TICKS.map((temp) => (
        <g key={`temp-${temp}`}>
          <line className="armada-fan-graph-grid" x1={xForTemp(temp)} x2={xForTemp(temp)} y1={padTop} y2={padTop + plotHeight} />
          <text x={xForTemp(temp)} y={viewBox.height - 4 * scale} textAnchor="middle">
            {temp}
          </text>
        </g>
      ))}
      <path className="armada-fan-graph-curve" d={pathD} strokeWidth={2} />
      {hasCurrentTemp ? (
        <g pointerEvents="none">
          <circle className="armada-fan-graph-marker-halo" cx={currentTempX} cy={currentTempY} r={7} />
          <circle className="armada-fan-graph-marker" cx={currentTempX} cy={currentTempY} r={3.5} strokeWidth={1.5} />
          <text
            x={clamp(currentTempX, padLeft + 14 * scale, padLeft + plotWidth - 14 * scale)}
            y={currentTempY - 10 * scale < padTop ? currentTempY + 15 * scale : currentTempY - 10 * scale}
            className="armada-fan-graph-temperature"
            textAnchor="middle"
          >
            {`${currentTemp}°C`}
          </text>
        </g>
      ) : null}
      {sorted.map((point) => {
        const index = shown.indexOf(point);
        const isActive = !disabled && (activeIndex !== null
          ? shown[activeIndex] === point
          : editing && clamp(controllerIndex, 0, points.length - 1) === index);
        return (
          <g key={`point-${index}`}>
            <circle
              cx={xForTemp(point.temp)}
              cy={yForPwm(point.pwm)}
              r={14}
              className="armada-fan-graph-hit-target"
              onPointerDown={onPointerDown(index)}
              onPointerMove={onPointerMove}
              onPointerUp={(event) => finishDrag(event, true)}
              onPointerCancel={(event) => finishDrag(event, false)}
              onLostPointerCapture={(event) => finishDrag(event, false)}
            />
            <circle
              cx={xForTemp(point.temp)}
              cy={yForPwm(point.pwm)}
              r={isActive ? 6 : 4.5}
              className="armada-fan-graph-point"
              data-active={isActive}
              strokeWidth={1.5}
              pointerEvents="none"
            />
            {isActive ? (
              <text
                x={xForTemp(point.temp)}
                y={yForPwm(point.pwm) - 12 < padTop ? yForPwm(point.pwm) + 14 : yForPwm(point.pwm) - 12}
                className="armada-fan-graph-warning"
                textAnchor="middle"
              >
                {`${point.temp}°C / ${pwmToPercent(point.pwm)}%`}
              </text>
            ) : null}
          </g>
        );
      })}
      </svg>
      <div ref={hintRef} className="afc-controller-hint" aria-hidden={!editing}>
        {t("fanCurve.controllerEditStatus", {
          current: clamp(controllerIndex, 0, points.length - 1) + 1,
          total: points.length,
        })}
      </div>
    </GraphFocusable>
  );
}

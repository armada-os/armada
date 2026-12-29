import interBold from "@fontsource/inter/files/inter-latin-700-normal.woff2?inline";

const highlight = "#1a9fff";

export const drawingStyles = `
  @font-face { font-family: "Inter"; font-weight: 700; src: url(${interBold}); }
  .armada-drawing { display: flex; justify-content: center; color: #dfe3e6; }
  .armada-drawing svg { display: block; width: 100%; height: 100%; }
  .armada-drawing text { font-weight: 700; }
  .armada-drawing .armada-on:not(g),
  .armada-drawing g.armada-on > :first-child { fill: ${highlight}; }
  /* Takes the height Steam's text and fields leave at any display scale, and
     reaches into the divider margin below it. */
  .armada-drawing-test { flex: 1 1 0; min-height: 0; width: 100%; margin-bottom: -46px; }
  .armada-drawing-launch { width: 100%; height: 30vh; }
  .armada-drawing-outline { width: 100%; height: 100%; }

  /* Only the input test shows labels and parts that are not on the front. */
  .armada-drawing:not(.armada-drawing-test) :is(#top-edge, .armada-label, .armada-back),
  .armada-drawing #pointer { display: none; }

  .armada-drawing.MouseMoveTriggerClick #pointer,
  .armada-drawing.TouchscreenAnimation #pointer { display: inline; }
  .armada-drawing #pointer path { animation: armada-pointer 2.4s ease-in-out infinite; }
  .armada-drawing.TouchscreenAnimation #screen { fill: ${highlight}; fill-opacity: 0.35; }

  .armada-drawing.ThumbstickMoveAnimation #left-stick circle:nth-of-type(n+2),
  .armada-drawing.ThumbstickMoveAnimation #right-stick circle:nth-of-type(n+2),
  .armada-drawing.MouseMoveTriggerClick #right-stick circle:nth-of-type(n+2) {
    animation: armada-stick 2s linear infinite;
  }
  .armada-drawing.ThumbstickMoveAnimation #left-stick circle:nth-of-type(2),
  .armada-drawing.ThumbstickMoveAnimation #right-stick circle:nth-of-type(2),
  .armada-drawing.MouseMoveTriggerClick #right-stick circle:nth-of-type(2) { fill: ${highlight}; }

  .armada-drawing.ThumbstickMoveAnimation :is(#face-south, #face-west) {
    animation: armada-press 2s steps(1) infinite;
  }
  .armada-drawing.ThumbstickMoveAnimation #face-west { animation-delay: 1s; }

  @keyframes armada-stick {
    0%, 100% { transform: translate(0, -9px); }
    25% { transform: translate(9px, 0); }
    50% { transform: translate(0, 9px); }
    75% { transform: translate(-9px, 0); }
  }
  @keyframes armada-press { 0% { fill: ${highlight}; } 25% { fill: transparent; } }
  @keyframes armada-pointer { 50% { transform: translate(14px, -6px); } }
`;

export const fanChartLayout = {
  width: 280,
  height: 170,
  labelSize: 7,
  padding: { left: 26, right: 8, top: 10, bottom: 18 },
  columns: 6,
  rows: 4,
};

const { width, labelSize, padding, columns, rows } = fanChartLayout;
const cellWidth = (width - padding.left - padding.right) / columns;
export const squareGridHeightRatio = (cellWidth * rows + padding.top + padding.bottom) / width;

export function fanChartViewBox(aspect: number, fontSize: number) {
  const scale = Math.max(1, fontSize / labelSize);
  const tickHeight = fontSize * 1.4;
  const labelHeight = (padding.top + padding.bottom) * scale + rows * tickHeight;
  const viewWidth = Math.max(width * scale, labelHeight * aspect);
  return { width: viewWidth, height: viewWidth / aspect, scale };
}

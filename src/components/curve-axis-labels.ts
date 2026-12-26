const AXIS_LABEL_GAP_PX = 8;

export function layoutCurveAxisLabels(
  ticks: readonly number[],
  xScale: (value: number) => number,
  measure: (text: string) => number,
) {
  const lastIndex = ticks.length - 1;
  const labels = ticks.map((value, index) => {
    const text = index === lastIndex ? `${value} 度` : String(value);
    const x = xScale(value);
    const width = measure(text);
    const align: CanvasTextAlign = index === 0 ? 'left' : index === lastIndex ? 'right' : 'center';
    const left = align === 'left' ? x : x - width / (align === 'center' ? 2 : 1);
    return { text, x, align, left, right: left + width };
  });
  const terminal = labels[lastIndex];
  const visible = [labels[0]];
  for (const label of labels.slice(1, -1)) {
    const previous = visible[visible.length - 1];
    if (label.left >= previous.right + AXIS_LABEL_GAP_PX && label.right <= terminal.left - AXIS_LABEL_GAP_PX) {
      visible.push(label);
    }
  }
  visible.push(terminal);
  return visible;
}

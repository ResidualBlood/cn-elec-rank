import { useLayoutEffect, useState, type RefObject } from 'react';

export function useReaderChartHeight(
  svgRef: RefObject<SVGSVGElement | null>,
  viewBoxWidth: number,
  defaultHeight: number,
): number {
  const [height, setHeight] = useState(defaultHeight);

  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) {
      return;
    }
    const measure = () => {
      const { width, height } = svg.getBoundingClientRect();
      if (width > 0 && height > 0) {
        setHeight(viewBoxWidth * height / width);
      }
    };
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    measure();
    return () => observer.disconnect();
  }, [svgRef, viewBoxWidth]);

  return height;
}

import * as brush from 'p5.brush/standalone';
import { useLayoutEffect, useRef } from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';

export type Brush = typeof brush;

// p5.brush keeps one global drawing target. Only re-target when a different canvas draws, so a
// canvas that redraws every frame keeps its GPU buffers.
let loaded: HTMLCanvasElement | null = null;

/**
 * A p5.brush (standalone, WebGL2) layer redrawn from scratch every frame with a fixed seed, so a
 * render is deterministic: the same frame always paints the same strokes, whichever worker renders it.
 * `draw` receives the brush API with the origin moved to the top-left corner.
 */
export const BrushCanvas: React.FC<{
  width: number;
  height: number;
  seed?: number;
  /** Paper colour. The brush canvas is opaque, so it paints the scene background itself. */
  background?: string;
  scaleBrushes?: number;
  draw: (b: Brush, frame: number, fps: number) => void;
  style?: React.CSSProperties;
}> = ({ width, height, seed = 7, background = '#ffffff', scaleBrushes = 2.2, draw, style }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    if (loaded !== canvas) {
      brush.load(canvas);
      brush.scaleBrushes(scaleBrushes);
      brush.angleMode(brush.DEGREES);
      loaded = canvas;
    }
    brush.seed(seed);
    brush.noiseSeed(seed);
    brush.clear(background);
    brush.push();
    brush.translate(-width / 2, -height / 2);
    draw(brush, frame, fps);
    brush.pop();
    brush.render();
  });

  return <canvas ref={ref} width={width} height={height} style={{ position: 'absolute', inset: 0, width, height, ...style }} />;
};

/** Point `t` (0..1) of the way along a polyline, plus the vertices before it - for strokes that paint in. */
export function partialPath(points: [number, number][], t: number): [number, number][] {
  if (t <= 0) return [];
  if (t >= 1) return points;
  const segs = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
  const total = segs.reduce((a, b) => a + b, 0);
  let left = total * t;
  const out: [number, number][] = [points[0]];
  for (let i = 0; i < segs.length; i++) {
    if (left >= segs[i]) {
      out.push(points[i + 1]);
      left -= segs[i];
    } else {
      const k = left / segs[i];
      out.push([points[i][0] + (points[i + 1][0] - points[i][0]) * k, points[i][1] + (points[i + 1][1] - points[i][1]) * k]);
      break;
    }
  }
  return out;
}

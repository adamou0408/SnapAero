import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { Point, Size } from '../core/geometry.ts';

export interface View {
  /** CSS pixels. */
  stageWidth: number;
  scale: number;
  x: number;
  y: number;
}

interface StageProps {
  size: Size;
  layers: (HTMLCanvasElement | null)[];
  /** Space kept free around the picture, in CSS pixels. */
  inset?: number;
  onTap?: (p: Point) => void;
  /** When set, one finger draws. Two fingers always pan and zoom. */
  brushRadius?: number | null;
  brushColor?: string;
  onStroke?: (points: Point[]) => void;
  /** Drawn in screen space over the picture. */
  children?: (toScreen: (p: Point) => Point, view: View) => ReactNode;
  label: string;
}

const TAP_SLOP = 10;

export function Stage(props: StageProps) {
  const { size, layers, inset = 16, onTap, brushRadius, brushColor, onStroke, children, label } = props;
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState<Size>({ width: 0, height: 0 });
  const [view, setView] = useState<View>({ stageWidth: 0, scale: 1, x: 0, y: 0 });
  const [stroke, setStroke] = useState<Point[] | null>(null);
  const strokeRef = useRef<Point[] | null>(null);
  const fingers = useRef(new Map<number, Point>());
  const gesture = useRef<{ start: Point; moved: boolean; multi: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = root.current!;
    const ro = new ResizeObserver(() => setBox({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = useCallback((): View => {
    const scale = Math.min((box.width - inset * 2) / size.width, (box.height - inset * 2) / size.height);
    return {
      stageWidth: box.width,
      scale,
      x: (box.width - size.width * scale) / 2,
      y: (box.height - size.height * scale) / 2,
    };
  }, [box.width, box.height, size.width, size.height, inset]);

  useLayoutEffect(() => {
    if (box.width) setView(fit());
  }, [fit, box.width]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || !box.width) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = Math.round(box.width * dpr);
    const h = Math.round(box.height * dpr);
    if (el.width !== w || el.height !== h) {
      el.width = w;
      el.height = h;
    }
    const ctx = el.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, dpr * view.x, dpr * view.y);
    ctx.imageSmoothingQuality = 'high';
    for (const layer of layers) if (layer) ctx.drawImage(layer, 0, 0, size.width, size.height);
    if (stroke?.length && brushRadius) {
      ctx.globalAlpha = 0.55;
      ctx.strokeStyle = brushColor ?? '#fff';
      ctx.lineWidth = brushRadius * 2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(stroke[0]!.x, stroke[0]!.y);
      for (const p of stroke) ctx.lineTo(p.x, p.y);
      if (stroke.length === 1) ctx.lineTo(stroke[0]!.x + 0.01, stroke[0]!.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  });

  const local = (e: ReactPointerEvent): Point => {
    const r = root.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const toImage = (p: Point): Point => ({ x: (p.x - view.x) / view.scale, y: (p.y - view.y) / view.scale });
  const updateStroke = (points: Point[] | null) => {
    strokeRef.current = points;
    setStroke(points);
  };

  const down = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    root.current!.setPointerCapture(e.pointerId);
    const p = local(e);
    fingers.current.set(e.pointerId, p);
    if (fingers.current.size === 1) {
      gesture.current = { start: p, moved: false, multi: false };
      if (brushRadius) updateStroke([toImage(p)]);
    } else if (gesture.current) {
      gesture.current.multi = true; // a second finger turns the gesture into pan and zoom
      updateStroke(null);
    }
  };

  const move = (e: ReactPointerEvent) => {
    const prev = fingers.current.get(e.pointerId);
    const g = gesture.current;
    if (!prev || !g) return;
    const p = local(e);
    if (Math.hypot(p.x - g.start.x, p.y - g.start.y) > TAP_SLOP) g.moved = true;
    if (fingers.current.size >= 2) {
      const other = [...fingers.current].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(p.x - other.x, p.y - other.y);
      const mid0 = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 };
      const mid1 = { x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 };
      setView((v) => zoomAbout(v, before > 1 ? after / before : 1, mid0, mid1));
    } else if (strokeRef.current && !g.multi) {
      updateStroke([...strokeRef.current, toImage(p)]);
    } else if (g.moved && !g.multi && view.scale > fit().scale * 1.01) {
      setView((v) => ({ ...v, x: v.x + p.x - prev.x, y: v.y + p.y - prev.y }));
    }
    fingers.current.set(e.pointerId, p);
  };

  const zoomAbout = (v: View, factor: number, from: Point, to: Point): View => {
    const base = fit();
    const scale = Math.min(base.scale * 12, Math.max(base.scale, v.scale * factor));
    if (scale <= base.scale * 1.001) return base;
    const k = scale / v.scale;
    return { ...v, scale, x: to.x - (from.x - v.x) * k, y: to.y - (from.y - v.y) * k };
  };

  const up = (e: ReactPointerEvent) => {
    if (!fingers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    if (fingers.current.size || !g) return;
    gesture.current = null;
    const points = strokeRef.current;
    updateStroke(null);
    if (g.multi || e.type === 'pointercancel') return;
    if (points) onStroke?.(points);
    else if (!g.moved) {
      const p = toImage(g.start);
      if (p.x >= 0 && p.y >= 0 && p.x < size.width && p.y < size.height) onTap?.(p);
    }
  };

  const toScreen = (p: Point): Point => ({ x: p.x * view.scale + view.x, y: p.y * view.scale + view.y });

  return (
    <div
      ref={root}
      className="sac-stage"
      role="application"
      aria-label={label}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onWheel={(e) => {
        const r = root.current!.getBoundingClientRect();
        const p = { x: e.clientX - r.left, y: e.clientY - r.top };
        setView((v) => zoomAbout(v, Math.exp(-e.deltaY / 300), p, p));
      }}
    >
      <canvas ref={canvas} />
      {children && box.width > 0 && <div className="sac-overlay">{children(toScreen, view)}</div>}
    </div>
  );
}

interface HandleProps {
  at: Point;
  view: View;
  toScreen: (p: Point) => Point;
  bounds: Size;
  label: string;
  onMove: (p: Point) => void;
  /** Picture shown magnified while dragging, since the finger covers the spot. */
  magnify: HTMLCanvasElement;
}

export function Handle({ at, view, toScreen, bounds, label, onMove, magnify }: HandleProps) {
  const drag = useRef<{ px: number; py: number; from: Point } | null>(null);
  const [active, setActive] = useState(false);
  const s = toScreen(at);
  const clamp = (p: Point): Point => ({
    x: Math.min(bounds.width, Math.max(0, p.x)),
    y: Math.min(bounds.height, Math.max(0, p.y)),
  });
  return (
    <>
      <button
        type="button"
        className="sac-handle"
        aria-label={label}
        style={{ transform: `translate(${s.x}px, ${s.y}px)` }}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { px: e.clientX, py: e.clientY, from: at };
          setActive(true);
        }}
        onPointerMove={(e) => {
          e.stopPropagation();
          const d = drag.current;
          if (d)
            onMove(
              clamp({
                x: d.from.x + (e.clientX - d.px) / view.scale,
                y: d.from.y + (e.clientY - d.py) / view.scale,
              }),
            );
        }}
        onPointerUp={(e) => {
          e.stopPropagation();
          drag.current = null;
          setActive(false);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setActive(false);
        }}
        onKeyDown={(e) => {
          const step = (e.shiftKey ? 10 : 1) / view.scale;
          const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
          if (!d) return;
          e.preventDefault();
          onMove(clamp({ x: at.x + d[0]! * step, y: at.y + d[1]! * step }));
        }}
      />
      {active && (
        <Loupe
          at={at}
          screen={s}
          stageWidth={view.stageWidth}
          source={magnify}
          bounds={bounds}
          scale={view.scale * 2.5}
        />
      )}
    </>
  );
}

const LOUPE = 112;

function Loupe(props: {
  at: Point;
  screen: Point;
  stageWidth: number;
  source: HTMLCanvasElement;
  bounds: Size;
  scale: number;
}) {
  const { at, screen, stageWidth, source, bounds, scale } = props;
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    el.width = el.height = LOUPE * dpr;
    const ctx = el.getContext('2d')!;
    const k = dpr * scale;
    ctx.setTransform(k, 0, 0, k, (LOUPE * dpr) / 2 - at.x * k, (LOUPE * dpr) / 2 - at.y * k);
    ctx.drawImage(source, 0, 0, bounds.width, bounds.height);
    ctx.setTransform(dpr, 0, 0, dpr, (LOUPE * dpr) / 2, (LOUPE * dpr) / 2);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#ffd84d';
    ctx.beginPath();
    ctx.moveTo(-12, 0);
    ctx.lineTo(12, 0);
    ctx.moveTo(0, -12);
    ctx.lineTo(0, 12);
    ctx.stroke();
  });
  // Parked in the upper corner away from the finger, so the hand never covers it.
  return <canvas ref={ref} className="sac-loupe" data-side={screen.x < stageWidth / 2 ? 'right' : 'left'} />;
}

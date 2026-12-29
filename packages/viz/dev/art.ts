import { CanvasTexture, SRGBColorSpace } from 'three/webgpu';
import { BODY, FEET, GLASS, HEIGHT, type Pt, roofBox, WHEELS, WIDTH } from './scenes/car.ts';

/** Paint the demo car from the same outlines the solver gets, so picture and flow line up. */
export function carTexture(backwards: boolean): CanvasTexture {
  const k = 260;
  const c = document.createElement('canvas');
  c.width = WIDTH * k;
  c.height = HEIGHT * k;
  const g = c.getContext('2d')!;
  g.setTransform(k, 0, 0, -k, 0, c.height);
  const path = (pts: Pt[]) => {
    const p = new Path2D();
    for (const [x, y] of pts) p.lineTo(x, y);
    p.closePath();
    return p;
  };
  const ramp = (y0: number, y1: number, stops: string[]) => {
    const r = g.createLinearGradient(0, y1, 0, y0);
    stops.forEach((s, i) => {
      r.addColorStop(i / (stops.length - 1), s);
    });
    return r;
  };
  g.fillStyle = '#20293a';
  for (const f of FEET) g.fillRect(f.x, f.y, f.width, f.height);
  const body = path(BODY);
  g.fillStyle = ramp(0.2, 1.48, ['#c6d3e2', '#8ea3bb', '#64798f', '#6f869e', '#35445a', '#1e2838']);
  g.fill(body);
  g.save();
  g.clip(body);
  g.fillStyle = ramp(0.98, 1.41, ['#33425a', '#131b2a']);
  g.fill(path(GLASS));
  g.strokeStyle = '#73889f';
  g.lineWidth = 0.05;
  for (const [x0, x1] of [
    [2.72, 2.78],
    [3.68, 3.8],
  ]) {
    g.beginPath();
    g.moveTo(x0, 0.95);
    g.lineTo(x1, 1.45);
    g.stroke();
  }
  g.strokeStyle = '#1d283a88';
  g.lineWidth = 0.012;
  for (const x of [1.72, 2.74, 3.66]) {
    g.beginPath();
    g.moveTo(x, 0.98);
    g.lineTo(x + 0.03, 0.32);
    g.stroke();
  }
  g.strokeStyle = '#d9e4f077';
  g.lineWidth = 0.018;
  g.beginPath();
  g.moveTo(0.4, 0.76);
  g.quadraticCurveTo(2.4, 0.92, 4.7, 0.84);
  g.stroke();
  g.fillStyle = '#f4f8ff';
  g.fill(
    path([
      [0.05, 0.62],
      [0.42, 0.74],
      [0.44, 0.67],
      [0.07, 0.56],
    ]),
  );
  g.fillStyle = '#d8332f';
  g.fill(
    path([
      [4.56, 0.96],
      [4.8, 0.86],
      [4.8, 0.66],
      [4.66, 0.7],
    ]),
  );
  g.fillStyle = '#121a28';
  for (const w of WHEELS) {
    g.beginPath();
    g.arc(w.x, w.y, w.r + 0.06, 0, 7);
    g.fill();
  }
  g.restore();
  for (const w of WHEELS) {
    g.fillStyle = '#0b0f17';
    g.beginPath();
    g.arc(w.x, w.y, w.r, 0, 7);
    g.fill();
    g.fillStyle = '#b8c4d2';
    g.beginPath();
    g.arc(w.x, w.y, w.r * 0.7, 0, 7);
    g.fill();
    g.fillStyle = '#2b3545';
    for (let i = 0; i < 5; i++) {
      const a = (i * 2 * Math.PI) / 5;
      g.beginPath();
      g.arc(w.x + Math.cos(a) * w.r * 0.42, w.y + Math.sin(a) * w.r * 0.42, w.r * 0.17, 0, 7);
      g.fill();
    }
  }
  g.fillStyle = ramp(1.56, 1.97, ['#ffffff', '#eef2f8', '#aebbcc']);
  g.fill(path(roofBox(backwards)));
  g.strokeStyle = '#7f8ea5';
  g.lineWidth = 0.012;
  g.beginPath();
  g.moveTo(1.9, 1.68);
  g.lineTo(3.9, 1.68);
  g.stroke();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A drawn brick front, standing in for the user's straightened photo. */
export function facadeTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1000;
  c.height = 1100;
  const g = c.getContext('2d')!;
  g.fillStyle = '#b06a4c';
  g.fillRect(0, 0, 1000, 1100);
  g.fillStyle = '#8f523988';
  for (let y = 0; y < 1100; y += 16) g.fillRect(0, y, 1000, 2);
  for (let f = 0; f < 6; f++)
    for (let b = 0; b < 5; b++) {
      const x = 50 + b * 188;
      const y = 60 + f * 160;
      g.fillStyle = '#efe2d2';
      g.fillRect(x - 10, y - 10, 168, 118);
      g.fillStyle = (f * 3 + b * 5) % 7 === 0 ? '#f3c977' : '#35516a';
      g.fillRect(x, y, 148, 98);
      g.fillStyle = '#efe2d2';
      g.fillRect(x + 70, y, 8, 98);
    }
  g.fillStyle = '#4b3026';
  g.fillRect(0, 1010, 1000, 90);
  g.fillStyle = '#a9c6d2';
  for (let b = 0; b < 5; b++) g.fillRect(40 + b * 190, 1024, 160, 76);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

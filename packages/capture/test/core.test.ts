import { describe, expect, it } from 'vitest';
import { composeEdits, type Edit, removalHitsSubject } from '../src/core/edits.ts';
import { readFocal35mm } from '../src/core/exif.ts';
import {
  estimateAspect,
  invert,
  isUsableQuad,
  multiply,
  type Point,
  project,
  type Quad,
  quadToRect,
} from '../src/core/geometry.ts';
import { cleanMask, createMask, detectGroundLine, maskArea, paintStroke, type SoftMask } from '../src/core/mask.ts';
import { binaryBounds, mirror, type RectifyError, type RgbaImage, rectify, toSilhouette } from '../src/core/rectify.ts';

const fill = (w: number, h: number, inside: (x: number, y: number) => boolean): SoftMask => {
  const m = createMask(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x + 0.5, y + 0.5)) m.data[y * w + x] = 255;
  return m;
};
const photo = (w: number, h: number): RgbaImage => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) data.set([(x * 255) / w, (y * 255) / h, 90, 255], (y * w + x) * 4);
  return { data, width: w, height: h };
};

/** Pinhole view of a W x H rectangle, turned `yaw` and `pitch`, 1000 px focal length. */
const camera =
  (yaw: number, pitch: number, z = 6) =>
  (X: number, Y: number): Point => {
    const x1 = X * Math.cos(yaw);
    const z1 = X * Math.sin(yaw);
    const y2 = Y * Math.cos(pitch) - z1 * Math.sin(pitch);
    const z2 = Y * Math.sin(pitch) + z1 * Math.cos(pitch) + z;
    return { x: 800 + (1000 * x1) / z2, y: 600 + (1000 * y2) / z2 };
  };
const rectSeen = (cam: ReturnType<typeof camera>, w: number, h: number): Quad => [
  cam(-w / 2, -h / 2),
  cam(w / 2, -h / 2),
  cam(w / 2, h / 2),
  cam(-w / 2, h / 2),
];

describe('geometry', () => {
  const quad: Quad = [
    { x: 120, y: 80 },
    { x: 700, y: 140 },
    { x: 660, y: 420 },
    { x: 90, y: 500 },
  ];

  it('maps the quad corners to the rectangle corners', () => {
    const m = quadToRect(quad, 300, 200);
    const want = [
      [0, 0],
      [300, 0],
      [300, 200],
      [0, 200],
    ];
    quad.forEach((c, i) => {
      const p = project(m, c)!;
      expect(p.x).toBeCloseTo(want[i]![0]!, 6);
      expect(p.y).toBeCloseTo(want[i]![1]!, 6);
    });
  });

  it('inverts', () => {
    const m = quadToRect(quad, 300, 200);
    const id = multiply(m, invert(m)).map((v) => Math.round(v * 1e6) / 1e6 + 0);
    expect(id).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it.each([
    ['turned and tilted', 0.5, 0.25],
    ['turned, camera level', 0.6, 0],
    ['square-on', 0, 0],
  ])('recovers the true aspect ratio: %s', (_, yaw, pitch) => {
    const q = rectSeen(camera(yaw, pitch), 3, 1.5);
    expect(estimateAspect(q, { width: 1600, height: 1200 }, 1000 / 2000)).toBeCloseTo(2, 6);
  });

  it('rejects crossed and reversed quads', () => {
    expect(isUsableQuad(quad)).toBe(true);
    expect(isUsableQuad([quad[0], quad[2], quad[1], quad[3]])).toBe(false);
    expect(isUsableQuad([quad[1], quad[0], quad[3], quad[2]])).toBe(false);
  });
});

describe('exif', () => {
  const jpeg = (little: boolean, focal: number) => {
    const v = new DataView(new ArrayBuffer(64));
    v.setUint16(0, 0xffd8);
    v.setUint16(2, 0xffe1);
    v.setUint16(4, 58);
    v.setUint32(6, 0x45786966);
    const t = 12;
    v.setUint16(t, little ? 0x4949 : 0x4d4d);
    v.setUint16(t + 2, 42, little);
    v.setUint32(t + 4, 8, little);
    const entry = (at: number, tag: number, type: number, value: number) => {
      v.setUint16(at, 1, little);
      v.setUint16(at + 2, tag, little);
      v.setUint16(at + 4, type, little);
      v.setUint32(at + 6, 1, little);
      if (type === 3) v.setUint16(at + 10, value, little);
      else v.setUint32(at + 10, value, little);
    };
    entry(t + 8, 0x8769, 4, 26);
    entry(t + 26, 0xa405, 3, focal);
    return v.buffer;
  };
  it('reads the 35 mm focal length in both byte orders', () => {
    expect(readFocal35mm(jpeg(true, 77))).toBe(77);
    expect(readFocal35mm(jpeg(false, 24))).toBe(24);
  });
  it('returns null for other or damaged files', () => {
    expect(readFocal35mm(new ArrayBuffer(0))).toBeNull();
    expect(readFocal35mm(new Uint8Array(64).buffer)).toBeNull();
    expect(readFocal35mm(jpeg(true, 77).slice(0, 40))).toBeNull();
  });
});

describe('mask', () => {
  it('drops specks, fills pinholes, keeps real gaps and separate parts', () => {
    const m = fill(
      200,
      100,
      (x, y) =>
        (x > 20 && x < 120 && y > 20 && y < 80) || // body
        (x > 140 && x < 170 && y > 20 && y < 50) || // second part
        (x > 190 && x < 193 && y > 90 && y < 93),
    ); // speck
    for (let y = 40; y < 43; y++) for (let x = 60; x < 63; x++) m.data[y * 200 + x] = 0; // pinhole
    for (let y = 50; y < 70; y++) for (let x = 80; x < 100; x++) m.data[y * 200 + x] = 0; // real opening
    const c = cleanMask(m);
    expect(c.data[41 * 200 + 61]).toBe(255);
    expect(c.data[60 * 200 + 90]).toBe(0);
    expect(c.data[30 * 200 + 150]).toBe(255);
    expect(c.data[91 * 200 + 191]).toBe(0);
  });

  it('finds the line under both wheels of a tilted car', () => {
    const tilt = (5 * Math.PI) / 180;
    const m = fill(600, 400, (x, y) => {
      const u = (x - 300) * Math.cos(tilt) + (y - 200) * Math.sin(tilt);
      const v = -(x - 300) * Math.sin(tilt) + (y - 200) * Math.cos(tilt);
      const wheel = (cx: number) => Math.hypot(u - cx, v - 60) < 30;
      return (Math.abs(u) < 220 && Math.abs(v) < 50) || wheel(-140) || wheel(140);
    });
    const [a, b] = detectGroundLine(m)!;
    expect(Math.atan2(b.y - a.y, b.x - a.x)).toBeCloseTo(tilt, 1);
    expect(b.x - a.x).toBeGreaterThan(250);
  });

  it('uses a level line under something round', () => {
    const [a, b] = detectGroundLine(fill(200, 200, (x, y) => Math.hypot(x - 100, y - 100) < 60))!;
    expect(a.y).toBe(b.y);
    expect(a.y).toBe(160);
  });

  it('paints round strokes and single dots', () => {
    const m = createMask(100, 100);
    paintStroke(m, [{ x: 50, y: 50 }], 10, 255);
    expect(maskArea(m)).toBeGreaterThan(290);
    paintStroke(
      m,
      [
        { x: 30, y: 50 },
        { x: 70, y: 50 },
      ],
      12,
      0,
    );
    expect(maskArea(m)).toBe(0);
  });
});

describe('edits', () => {
  const size = { width: 100, height: 60 };
  const car = fill(100, 60, (x, y) => x > 10 && x < 70 && y > 10 && y < 50);
  const box = fill(100, 60, (x) => x > 80 && x < 95);
  const add = (mask: SoftMask, seed: Point): Edit => ({ kind: 'ai', mode: 'add', seed, mask });
  const edits = [add(car, { x: 40, y: 30 }), add(box, { x: 88, y: 30 })];

  it('composes in order', () => {
    const removed = composeEdits(size, [...edits, { kind: 'ai', mode: 'remove', seed: { x: 88, y: 30 }, mask: box }]);
    expect(maskArea(removed)).toBe(maskArea(car));
  });

  it('refuses a removal that would wipe the subject', () => {
    const current = composeEdits(size, [edits[0]!]);
    expect(removalHitsSubject(current, car, [edits[0]!])).toBe(true);
    const shadow = fill(100, 60, (x, y) => x > 10 && x < 70 && y > 47 && y < 58);
    expect(removalHitsSubject(current, shadow, [edits[0]!])).toBe(false);
  });
});

describe('rectify', () => {
  it('levels a tilted object and puts the ground at groundY', () => {
    const tilt = (8 * Math.PI) / 180;
    const local = (x: number, y: number) => ({
      u: (x - 400) * Math.cos(tilt) + (y - 300) * Math.sin(tilt),
      v: -(x - 400) * Math.sin(tilt) + (y - 300) * Math.cos(tilt),
    });
    const world = (u: number, v: number): Point => ({
      x: 400 + u * Math.cos(tilt) - v * Math.sin(tilt),
      y: 300 + u * Math.sin(tilt) + v * Math.cos(tilt),
    });
    const mask = fill(800, 600, (x, y) => {
      const { u, v } = local(x, y);
      return Math.abs(u) < 200 && Math.abs(v) < 50;
    });
    const r = rectify({
      image: photo(800, 600),
      mask,
      levelLine: [world(150, 50), world(-150, 50)],
      floating: false,
      targetSize: 800,
    });
    const b = binaryBounds(r.mask, r.width, r.height)!;
    expect((b.maxX - b.minX + 1) / (b.maxY - b.minY + 1)).toBeCloseTo(4, 0);
    expect(maskFill(r)).toBeGreaterThan(0.97);
    expect(r.groundY!).toBeLessThan(r.height);
    expect(Math.abs(b.maxY + 1 - r.groundY!)).toBeLessThanOrEqual(3);
    // Nothing solid at or below the ground.
    expect(r.mask.subarray(r.groundY! * r.width).some((v) => v)).toBe(false);
  });

  it('undoes perspective and derives the scale from a rectangle of known size', () => {
    const cam = camera(0.45, 0.1);
    // Object: 4 x 1.5 m plate. Reference: a 1 x 0.75 m door on it.
    const plate = rectSeen(cam, 4, 1.5);
    const toPlate = quadToRect(plate, 4, 1.5);
    const mask = fill(1600, 1200, (x, y) => {
      const p = project(toPlate, { x, y });
      return !!p && p.x > 0 && p.x < 4 && p.y > 0 && p.y < 1.5;
    });
    const r = rectify({
      image: photo(1600, 1200),
      mask,
      levelLine: [plate[3], plate[2]],
      floating: false,
      perspective: { quad: rectSeen(cam, 1, 0.75), widthM: 1, heightM: 0.75 },
    });
    const b = binaryBounds(r.mask, r.width, r.height)!;
    expect((b.maxX - b.minX + 1) * r.metersPerPixel!).toBeCloseTo(4, 1);
    expect((b.maxY - b.minY + 1) * r.metersPerPixel!).toBeCloseTo(1.5, 1);
    expect(maskFill(r)).toBeGreaterThan(0.98);
  });

  const block = fill(200, 100, (x, y) => x > 50 && x < 150 && y > 30 && y < 70);
  const base = { image: photo(200, 100), mask: block, floating: false };

  it('keeps clearance between a raised object and the ground', () => {
    const r = rectify({
      ...base,
      levelLine: [
        { x: 0, y: 90 },
        { x: 200, y: 90 },
      ],
      targetSize: 100,
    });
    const b = binaryBounds(r.mask, r.width, r.height)!;
    expect(r.groundY! - (b.maxY + 1)).toBeCloseTo(20, -1);
  });

  it('has no ground when floating', () => {
    expect(
      rectify({
        ...base,
        floating: true,
        levelLine: [
          { x: 0, y: 90 },
          { x: 200, y: 90 },
        ],
      }).groundY,
    ).toBeNull();
  });

  it('reports unusable input with a code', () => {
    const run = (o: Partial<Parameters<typeof rectify>[0]>) => {
      try {
        rectify({
          ...base,
          levelLine: [
            { x: 0, y: 70 },
            { x: 200, y: 70 },
          ],
          ...o,
        });
      } catch (e) {
        return (e as RectifyError).code;
      }
      return null;
    };
    expect(run({})).toBeNull();
    expect(run({ mask: createMask(200, 100) })).toBe('empty-mask');
    expect(
      run({
        levelLine: [
          { x: 0, y: 10 },
          { x: 200, y: 10 },
        ],
      }),
    ).toBe('below-ground');
    expect(
      run({
        perspective: {
          quad: [
            { x: 0, y: 0 },
            { x: 50, y: 50 },
            { x: 50, y: 0 },
            { x: 0, y: 50 },
          ],
        },
      }),
    ).toBe('bad-quad');
  });

  it('mirrors mask and pixels together', () => {
    const r = rectify({
      ...base,
      mask: fill(200, 100, (x, y) => y > 30 && y < 70 && x > 50 && x < 50 + y),
      levelLine: [
        { x: 0, y: 70 },
        { x: 200, y: 70 },
      ],
      targetSize: 60,
    });
    const m = mirror(r);
    const y = 20;
    for (let x = 0; x < r.width; x++) {
      expect(m.mask[y * r.width + x]).toBe(r.mask[y * r.width + r.width - 1 - x]);
      expect(m.image.data[(y * r.width + x) * 4]).toBe(r.image.data[(y * r.width + r.width - 1 - x) * 4]);
    }
    expect(mirror(m).mask).toEqual(r.mask);
  });

  it('rejects a scale that is not a positive number', () => {
    const r = rectify({
      ...base,
      levelLine: [
        { x: 0, y: 70 },
        { x: 200, y: 70 },
      ],
    });
    expect(() => toSilhouette(r, 0)).toThrow(RangeError);
    expect(() => toSilhouette(r, Number.NaN)).toThrow(RangeError);
    expect(toSilhouette(r, 0.01).metersPerPixel).toBe(0.01);
  });
});

function maskFill(r: { mask: Uint8Array; width: number; height: number }): number {
  const b = binaryBounds(r.mask, r.width, r.height)!;
  return r.mask.reduce((n, v) => n + v, 0) / ((b.maxX - b.minX + 1) * (b.maxY - b.minY + 1));
}

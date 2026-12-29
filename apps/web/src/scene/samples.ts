import type { Silhouette } from '@snapaero/schema';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d', { willReadFrequently: true })! };
}

export async function silhouetteFromCanvas(
  c: HTMLCanvasElement,
  metersPerPixel: number,
  groundY: number | null,
): Promise<Silhouette> {
  const { width, height } = c;
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, width, height).data;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = d[i * 4 + 3] > 127 ? 1 : 0;
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  return {
    mask,
    width,
    height,
    metersPerPixel,
    groundY,
    sourceImage: blob ? { uri: URL.createObjectURL(blob), mimeType: 'image/png', width, height } : undefined,
  };
}

/** 左右翻轉：車尾迎風。 */
export async function mirror(s: Silhouette): Promise<Silhouette> {
  const mask = new Uint8Array(s.mask.length);
  for (let y = 0; y < s.height; y++)
    for (let x = 0; x < s.width; x++) mask[x + y * s.width] = s.mask[s.width - 1 - x + y * s.width];
  if (!s.sourceImage) return { ...s, mask };
  const img = await loadImage(s.sourceImage.uri);
  const { c, g } = canvas(s.width, s.height);
  g.scale(-1, 1);
  g.drawImage(img, -s.width, 0, s.width, s.height);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  return { ...s, mask, sourceImage: blob ? { ...s.sourceImage, uri: URL.createObjectURL(blob) } : undefined };
}

export async function loadImage(uri: string) {
  const img = new Image();
  img.src = uri;
  await img.decode();
  return img;
}

/** 示範用旅行車，長 4.6 公尺，車頭朝左迎風。 */
export function sampleCar() {
  const { c, g } = canvas(900, 330);
  const body = new Path2D(
    'M18 238 C14 205 26 182 70 168 C130 150 190 146 250 138 C300 96 350 62 420 54 C540 42 690 44 770 60 C812 72 846 110 866 146 C884 160 886 200 880 240 C874 262 850 266 830 266 L50 266 C28 264 20 256 18 238Z',
  );
  const s = g.createLinearGradient(0, 40, 0, 270);
  s.addColorStop(0, '#dfe9ee');
  s.addColorStop(0.45, '#7fa3b5');
  s.addColorStop(1, '#2f4d5e');
  g.fillStyle = s;
  g.fill(body);
  g.fillStyle = '#16242d';
  g.fill(
    new Path2D(
      'M282 138 C322 102 366 78 424 72 L470 70 L470 136 Z M486 69 L632 67 L642 136 L486 136Z M650 67 C700 67 742 72 766 80 C790 94 808 114 820 138 L660 137Z',
    ),
  );
  g.fillStyle = '#ffffff30';
  g.fill(new Path2D('M330 132 L390 84 L420 78 L380 132Z M520 136 L560 69 L600 68 L566 136Z'));
  g.strokeStyle = '#1d3440';
  g.lineWidth = 3;
  g.stroke(
    new Path2D(
      'M478 70 L478 254 M646 137 C652 180 640 220 622 250 M250 140 C246 190 262 230 280 254 M60 186 C300 164 640 160 872 176',
    ),
  );
  g.fillStyle = '#fff3c9';
  g.fill(new Path2D('M36 188 C60 176 90 172 112 172 C104 190 70 200 34 202Z'));
  g.fillStyle = '#d8332a';
  g.fill(new Path2D('M838 142 L866 148 C876 160 880 176 880 192 L856 186Z'));
  g.fillStyle = '#1b2a33';
  g.fill(new Path2D('M22 226 L110 226 L104 250 L30 250Z M90 266 L800 266 L790 282 L110 282Z'));
  for (const x of [178, 710]) {
    g.fillStyle = '#11181c';
    g.beginPath();
    g.arc(x, 260, 66, 0, 7);
    g.fill();
    g.fillStyle = '#c3ced3';
    g.beginPath();
    g.arc(x, 260, 44, 0, 7);
    g.fill();
    g.strokeStyle = '#4a5a62';
    g.lineWidth = 9;
    for (let a = 0; a < 5; a++) {
      g.beginPath();
      g.moveTo(x, 260);
      g.lineTo(x + 40 * Math.cos(a * 1.257 - 1.57), 260 + 40 * Math.sin(a * 1.257 - 1.57));
      g.stroke();
    }
    g.fillStyle = '#e8eef0';
    g.beginPath();
    g.arc(x, 260, 9, 0, 7);
    g.fill();
  }

  return silhouetteFromCanvas(c, 4.6 / 870, 326);
}

/** 示範用公寓正面，高 21 公尺。 */
export function sampleBuilding() {
  const W = 480;
  const H = 600;
  const { c, g } = canvas(W, H);
  g.fillStyle = '#b9765a';
  g.fillRect(0, 84, W, H - 84);
  g.fillStyle = '#d6b49b';
  g.fillRect(120, 0, 240, 84);
  g.fillStyle = '#8f543f';
  for (let y = 96; y < H; y += 12) g.fillRect(0, y, W, 1.5);
  g.fillStyle = '#ead9c8';
  g.fillRect(0, 84, W, 14);
  g.fillRect(120, 0, 240, 9);
  g.fillStyle = '#41586a';
  for (let x = 150; x < 330; x += 48) g.fillRect(x, 26, 34, 40);
  for (let f = 0; f < 6; f++)
    for (let b = 0; b < 5; b++) {
      const x = 26 + b * 90,
        y = 118 + f * 70;
      g.fillStyle = '#f0e4d8';
      g.fillRect(x - 5, y - 5, 78, 54);
      g.fillStyle = (f * 3 + b * 5) % 7 === 0 ? '#f6cf7a' : '#38566e';
      g.fillRect(x, y, 68, 44);
      g.fillStyle = '#ffffff38';
      g.beginPath();
      g.moveTo(x + 6, y + 44);
      g.lineTo(x + 30, y);
      g.lineTo(x + 44, y);
      g.lineTo(x + 20, y + 44);
      g.fill();
      g.fillStyle = '#f0e4d8';
      g.fillRect(x + 32, y, 4, 44);
      g.fillStyle = '#6e3f2f';
      g.fillRect(x - 8, y + 48, 84, 7);
    }
  g.fillStyle = '#5b3a2e';
  g.fillRect(0, H - 62, W, 62);
  g.fillStyle = '#9fc0cd';
  for (let b = 0; b < 5; b++) g.fillRect(22 + b * 90, H - 52, 74, 52);
  g.fillStyle = '#d9483b';
  g.fillRect(12, H - 70, 276, 14);

  return silhouetteFromCanvas(c, 21 / 600, 599);
}

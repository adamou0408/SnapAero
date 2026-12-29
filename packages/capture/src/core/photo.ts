import { DEFAULT_FOCAL_35MM, focalFraction, readFocal35mm } from './exif.ts';
import type { RgbaImage } from './rectify.ts';

export type PhotoErrorCode = 'not-an-image' | 'unreadable' | 'too-small';
export class PhotoError extends Error {
  readonly code: PhotoErrorCode;
  constructor(code: PhotoErrorCode) {
    super(code);
    this.code = code;
  }
}

export interface Photo {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  /** Focal length as a fraction of the image diagonal. */
  focal: number;
  pixels(): RgbaImage;
}

/**
 * Decodes a camera or library file upright (EXIF orientation applied) and
 * limits its size, since full 48 MP frames exceed Safari's canvas memory.
 */
export async function loadPhoto(file: Blob, maxSide = 1600): Promise<Photo> {
  if (file.type && !file.type.startsWith('image/')) throw new PhotoError('not-an-image');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw new PhotoError('unreadable');
    });
    const { naturalWidth: w, naturalHeight: h } = img;
    if (Math.min(w, h) < 64) throw new PhotoError('too-small');
    const scale = Math.min(1, maxSide / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    // Metadata sits at the front of the file.
    const focal35 = readFocal35mm(await file.slice(0, 256 * 1024).arrayBuffer());
    return {
      canvas,
      focal: focalFraction(focal35 ?? DEFAULT_FOCAL_35MM),
      width: canvas.width,
      height: canvas.height,
      pixels: () => ctx.getImageData(0, 0, canvas.width, canvas.height),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

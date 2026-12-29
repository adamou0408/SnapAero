/** Diagonal of a 36 x 24 mm frame. */
const FULL_FRAME_DIAGONAL = 43.27;
/** Main camera of most phones, 24 to 28 mm equivalent. */
export const DEFAULT_FOCAL_35MM = 26;

/** Focal length as a fraction of the image diagonal, so it survives resizing. */
export const focalFraction = (focal35mm: number) => focal35mm / FULL_FRAME_DIAGONAL;

/** Reads FocalLengthIn35mmFilm from a JPEG. Null when absent or not a JPEG. */
export function readFocal35mm(buffer: ArrayBuffer): number | null {
  try {
    const v = new DataView(buffer);
    if (v.getUint16(0) !== 0xffd8) return null;
    let at = 2;
    while (v.getUint8(at) === 0xff) {
      const marker = v.getUint8(at + 1);
      if (marker === 0xda) return null; // image data starts, no more metadata
      if (marker === 0xe1 && v.getUint32(at + 4) === 0x45786966) return fromTiff(v, at + 10);
      at += 2 + v.getUint16(at + 2);
    }
    return null;
  } catch (e) {
    if (e instanceof RangeError) return null; // truncated or malformed
    throw e;
  }
}

function fromTiff(v: DataView, tiff: number): number | null {
  const little = v.getUint16(tiff) === 0x4949;
  const find = (ifd: number, tag: number): number | null => {
    const count = v.getUint16(ifd, little);
    for (let i = 0; i < count; i++) if (v.getUint16(ifd + 2 + i * 12, little) === tag) return ifd + 2 + i * 12 + 8;
    return null;
  };
  const exifPointer = find(tiff + v.getUint32(tiff + 4, little), 0x8769);
  if (exifPointer === null) return null;
  const focal = find(tiff + v.getUint32(exifPointer, little), 0xa405);
  return focal === null ? null : v.getUint16(focal, little) || null;
}

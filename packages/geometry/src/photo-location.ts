import exifr from 'exifr';

export interface PhotoLocation {
  lat: number;
  lon: number;
  /** Compass bearing the camera faced, if the phone recorded it. */
  headingDeg?: number;
}

/**
 * Reads where a photo was taken, on the device. Nothing is sent anywhere.
 * Returns null when the photo has no position. The caller must get the
 * person's consent before passing the result to the city-voxels job.
 */
export async function readPhotoLocation(photo: Uint8Array | Blob): Promise<PhotoLocation | null> {
  const tags = await exifr
    .parse(photo, {
      gps: true,
      pick: ['GPSLatitude', 'GPSLatitudeRef', 'GPSLongitude', 'GPSLongitudeRef', 'GPSImgDirection'],
    })
    .catch(() => undefined);
  if (!Number.isFinite(tags?.latitude) || !Number.isFinite(tags?.longitude)) return null;
  const heading = tags.GPSImgDirection;
  return {
    lat: tags.latitude,
    lon: tags.longitude,
    ...(Number.isFinite(heading) ? { headingDeg: heading } : {}),
  };
}

/** Rounds a position to a grid of about 11 m (4 decimals) before it is sent. */
export function coarsen({ lat, lon }: PhotoLocation): { lat: number; lon: number } {
  return { lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4 };
}

import type { Point, Size } from './geometry.ts';
import { addMask, createMask, maskArea, paintStroke, type SoftMask, subtractMask, THRESHOLD } from './mask.ts';

/** One undoable step. AI results are stored so that undo needs no new inference. */
export type Edit =
  | { kind: 'ai'; mode: 'add' | 'remove'; seed: Point; mask: SoftMask }
  | { kind: 'brush'; mode: 'add' | 'remove'; points: Point[]; radius: number };

export function composeEdits(size: Size, edits: readonly Edit[]): SoftMask {
  const out = createMask(size.width, size.height);
  for (const e of edits) {
    if (e.kind === 'brush') paintStroke(out, e.points, e.radius, e.mode === 'add' ? 255 : 0);
    else if (e.mode === 'add') addMask(out, e.mask);
    else subtractMask(out, e.mask);
  }
  return out;
}

/**
 * The model answers every tap with whole objects, so tapping something that
 * touches the subject can return the subject itself. Subtracting that would
 * wipe the selection; the caller should point to the eraser instead.
 */
export function removalHitsSubject(current: SoftMask, removal: SoftMask, edits: readonly Edit[]): boolean {
  const before = maskArea(current);
  if (!before) return false;
  let lost = 0;
  for (let i = 0; i < current.data.length; i++)
    if (current.data[i]! >= THRESHOLD && removal.data[i]! >= THRESHOLD) lost++;
  if (lost / before > 0.5) return true;
  return edits.some(
    (e) =>
      e.kind === 'ai' &&
      e.mode === 'add' &&
      removal.data[Math.floor(e.seed.y) * removal.width + Math.floor(e.seed.x)]! >= THRESHOLD,
  );
}

import { expect, test } from 'vitest';
import { CpuUrbanBackend } from '../src/cpu/urban-backend';
import { measure } from './fixtures';
import { urbanCases } from './urban-cases';

test.each(urbanCases)(
  'CPU：$name',
  async ({ scene, passes, checks }) => {
    for (const c of checks(await measure(new CpuUrbanBackend(), scene, passes, 20))) {
      expect(c.value, c.what).toBeGreaterThanOrEqual(c.min);
      expect(c.value, c.what).toBeLessThanOrEqual(c.max);
    }
  },
  120_000,
);

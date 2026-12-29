"""Rewrites the file that packages/geometry/test/svox.test.ts reads. Run after a format change."""

from pathlib import Path

from test_city_voxels import city, footprint

from snapaero_ml.city_voxels import encode_svox

out = Path(__file__).parents[3] / "packages/geometry/test/fixtures/one-building.svox"
out.write_bytes(encode_svox(city([footprint("a", 20, 10, 40, 30, height=24, name="測試樓")])))

import gzip
import json
import struct

import numpy as np
import pytest
from fastapi.testclient import TestClient
from shapely.geometry import box

from snapaero_ml import app as service
from snapaero_ml.city_voxels import CityRequest, encode_svox, overture
from snapaero_ml.city_voxels.build import (
    ASPHALT,
    BUILDING,
    FOCUS,
    GRASS,
    TREE,
    voxelize,
)
from snapaero_ml.city_voxels.frame import WindFrame
from snapaero_ml.city_voxels.overture import Footprint

LAT, LON = 25.034, 121.5645


def footprint(id, e0, n0, e1, n1, **kw):
    """A rectangle given in metres east and north of the centre."""
    ll = WindFrame(LAT, LON, 90).to_lonlat(np.array([[e0, -n0], [e1, -n1]]))
    return Footprint(id=id, geometry=box(*ll[0], *ll[1]), **kw)


def city(footprints, wind_from=270.0, **kw):
    r = CityRequest(
        LAT,
        LON,
        radius=100,
        voxel_size=2,
        wind_from_deg=wind_from,
        **{k: v for k, v in kw.items() if k == "heading_deg"},
    )
    rasters = {k: v for k, v in kw.items() if k != "heading_deg"}
    return voxelize(r, WindFrame(LAT, LON, (wind_from + 180) % 360), footprints, **rasters)


def at(c, x, y, z):
    i, j, k = (int((v - o) // c.voxel_size) for v, o in zip((x, y, z), c.origin, strict=True))
    return c.occupancy[k, j, i]


def test_frame_round_trip_and_known_distance():
    f = WindFrame(LAT, LON, 37)
    xz = np.array([[120.0, -45.0], [-900.0, 900.0]])
    assert np.allclose(f.to_xz(f.to_lonlat(xz)), xz, atol=1e-6)
    from pyproj import Geod

    lon, lat = f.to_lonlat(np.array([[1000.0, 0.0]]))[0]
    azimuth, _, metres = Geod(ellps="WGS84").inv(LON, LAT, lon, lat)
    assert abs(metres - 1000) < 0.2
    assert abs(azimuth - 37) < 0.02


def test_block_has_right_size_and_place():
    c = city([footprint("a", 20, 10, 40, 30, height=24)])
    assert (c.occupancy[:, 1:, :] > 0).sum() * 8 == 20 * 20 * 24
    # Wind from the west: +x is east and +z is south.
    assert at(c, 30, 1, -20) > 0
    assert at(c, 30, 1, 20) == 0
    assert at(c, 30, -1, 20) == ASPHALT
    assert c.stats["tallestM"] == 24


def test_wind_from_north_puts_a_northern_building_upwind():
    c = city([footprint("a", -10, 40, 10, 60, height=20)], wind_from=0)
    assert at(c, -50, 1, 0) > 0
    assert at(c, 50, 1, 0) == 0
    # Looking south, east is on the left (-z).
    c = city([footprint("a", 40, -10, 60, 10, height=20)], wind_from=0)
    assert at(c, 0, 1, -50) > 0


def test_parts_replace_the_outline_and_can_float():
    c = city(
        [
            footprint("t", 0, 0, 40, 40, height=100),
            footprint("p", 0, 0, 40, 40, height=20, parent="t"),
            footprint("q", 10, 10, 20, 20, height=100, min_height=60, parent="t"),
        ]
    )
    assert at(c, 30, 19, -30) > 0
    assert at(c, 30, 21, -30) == 0
    assert at(c, 15, 40, -15) == 0
    assert at(c, 15, 80, -15) > 0
    assert c.stats["buildings"] == 1


def test_missing_heights_are_guessed_and_reported():
    known = [footprint(str(i), -90 + 15 * i, 60, -80 + 15 * i, 70, height=30) for i in range(5)]
    c = city([*known, footprint("x", 20, -40, 40, -20), footprint("s", 60, -40, 64, -36)])
    assert at(c, 30, 29, 30) > 0  # typical height of the block
    assert at(c, 62, 1, 38) > 0
    assert at(c, 62, 5, 38) == 0  # a 16 m2 shed stays low
    assert 0.4 < c.stats["guessedHeightShare"] < 0.5
    c = city([footprint("f", 20, -40, 40, -20, floors=10)])
    assert c.stats["tallestM"] == 33
    assert c.stats["guessedHeightShare"] == 0


def test_focus_follows_the_camera_heading():
    pair = [
        footprint("e", 30, -10, 50, 10, height=10, name="East"),
        footprint("n", -10, 50, 10, 70, height=10, name="North"),
    ]
    assert city(pair).focus["name"] == "East"
    for wind in (0, 90, 200):
        assert city(pair, wind_from=wind, heading_deg=0).focus["name"] == "North"
    c = city(pair, heading_deg=0)
    assert at(c, 0, 1, -60) == FOCUS
    assert at(c, 40, 1, 0) == BUILDING


def test_ground_cover_and_trees():
    cover = np.full((100, 100), 50)
    cover[:, :50] = 30
    canopy = np.zeros((100, 100))
    canopy[10, 10] = 10
    c = city([], cover=cover, canopy=canopy)
    assert at(c, -50, -1, 0) == GRASS
    assert at(c, 50, -1, 0) == ASPHALT
    assert c.occupancy[10, 1, 10] == 0
    assert c.occupancy[10, 4, 10] == TREE
    assert c.warnings == ["no-buildings"]


def test_svox_layout():
    c = city([footprint("a", 20, 10, 40, 30, height=24, name="樓")])
    raw = gzip.decompress(encode_svox(c))
    assert raw[:4] == b"SVOX"
    (n,) = struct.unpack("<I", raw[4:8])
    head = json.loads(raw[8 : 8 + n])
    nx, ny, nz = head["size"]
    cells = raw[8 + n :]
    assert len(cells) == nx * ny * nz
    i, j, k = 65, 1, 40
    assert cells[i + nx * (j + ny * k)] == c.occupancy[k, j, i] > 0


def test_service(monkeypatch):
    monkeypatch.setattr(
        overture, "fetch_footprints", lambda b: ([footprint("a", 0, 0, 20, 20, height=9)], "test")
    )
    monkeypatch.setattr("snapaero_ml.city_voxels.surface.available", lambda: False)
    client = TestClient(service.app)
    ok = {"lat": LAT, "lon": LON, "voxelSize": 4}
    r = client.post("/city-voxels", json=ok)
    assert r.status_code == 200
    assert gzip.decompress(r.content)[:4] == b"SVOX"
    assert client.post("/city-voxels", json={**ok, "radius": 5000}).status_code == 422
    monkeypatch.setenv("SNAPAERO_ML_TOKEN", "secret")
    assert client.post("/city-voxels", json=ok).status_code == 401

    def fail(_):
        raise OSError("s3")

    monkeypatch.delenv("SNAPAERO_ML_TOKEN")
    monkeypatch.setattr(overture, "fetch_footprints", fail)
    assert client.post("/city-voxels", json=ok).status_code == 502


@pytest.mark.network
def test_taipei_101():
    from snapaero_ml.city_voxels import build_city

    c = build_city(CityRequest(LAT, LON))
    assert c.focus["name"] == "台北101"
    assert c.stats["tallestM"] == 508

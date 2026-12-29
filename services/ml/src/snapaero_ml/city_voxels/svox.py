"""Writes .svox. The reader is packages/geometry/src/svox.ts, which describes the format."""

import gzip
import json
import struct

from .build import CityVoxels


def encode_svox(city: CityVoxels) -> bytes:
    nz, ny, nx = city.occupancy.shape
    header = json.dumps(
        {
            "version": 1,
            "size": [nx, ny, nz],
            "voxelSize": city.voxel_size,
            "origin": city.origin,
            "materials": city.materials,
            "geo": city.geo,
            "attribution": city.attribution,
            "stats": city.stats,
            "focus": city.focus,
            "warnings": city.warnings,
        },
        ensure_ascii=False,
    ).encode()
    body = b"SVOX" + struct.pack("<I", len(header)) + header + city.occupancy.tobytes()
    return gzip.compress(body, 6, mtime=0)

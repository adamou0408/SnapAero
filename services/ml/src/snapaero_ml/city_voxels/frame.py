"""Conversion between longitude/latitude and the wind frame."""

import math
from dataclasses import dataclass

import numpy as np

_A = 6378137.0
_E2 = 6.69437999014e-3


@dataclass(frozen=True)
class WindFrame:
    """Metres around a point: +x is downwind and +z is to the right of it.

    `bearing` is the compass bearing of +x. A flat-earth projection is exact to
    a few centimetres over the 2 km this service allows.
    """

    lat: float
    lon: float
    bearing: float

    @property
    def _metres_per_degree(self) -> tuple[float, float]:
        s = math.sin(math.radians(self.lat))
        w = 1 - _E2 * s * s
        north = _A * (1 - _E2) / w**1.5
        east = _A / math.sqrt(w) * math.cos(math.radians(self.lat))
        return math.radians(east), math.radians(north)

    def to_xz(self, lonlat: np.ndarray) -> np.ndarray:
        me, mn = self._metres_per_degree
        e = (lonlat[:, 0] - self.lon) * me
        n = (lonlat[:, 1] - self.lat) * mn
        s, c = math.sin(math.radians(self.bearing)), math.cos(math.radians(self.bearing))
        return np.column_stack([e * s + n * c, e * c - n * s])

    def to_lonlat(self, xz: np.ndarray) -> np.ndarray:
        me, mn = self._metres_per_degree
        s, c = math.sin(math.radians(self.bearing)), math.cos(math.radians(self.bearing))
        e = xz[:, 0] * s + xz[:, 1] * c
        n = xz[:, 0] * c - xz[:, 1] * s
        return np.column_stack([self.lon + e / me, self.lat + n / mn])

"""Ground cover and tree height, through VoxCity's open-data downloaders."""

import tempfile
from collections.abc import Callable

import numpy as np

from .frame import WindFrame

WORLDCOVER_CREDIT = (
    "© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (CC BY 4.0)"
)
CANOPY_CREDIT = "Meta / WRI High Resolution Canopy Height Maps v2 (CC BY 4.0)"


def available() -> bool:
    from importlib.util import find_spec

    return find_spec("voxcity") is not None


def _sample(
    fetch: Callable[[list[tuple[float, float]], str], str | None], frame: WindFrame, xz: np.ndarray
) -> np.ndarray | None:
    """Values of a raster at each point, or None when there is no coverage."""
    import rasterio
    from rasterio.warp import transform

    ll = frame.to_lonlat(xz)
    (w, s), (e, n) = ll.min(axis=0), ll.max(axis=0)
    with tempfile.TemporaryDirectory() as tmp:
        path = fetch([(w, s), (w, n), (e, n), (e, s)], tmp)
        if path is None:
            return None
        with rasterio.open(path) as src:
            x, y = transform("EPSG:4326", src.crs, ll[:, 0], ll[:, 1])
            col, row = ~src.transform * (np.asarray(x), np.asarray(y))
            data = src.read(1)
            row = np.clip(np.floor(row).astype(int), 0, data.shape[0] - 1)
            col = np.clip(np.floor(col).astype(int), 0, data.shape[1] - 1)
            return data[row, col]


def land_cover(frame: WindFrame, xz: np.ndarray) -> np.ndarray | None:
    """ESA WorldCover class codes (10 trees, 30 grass, 50 built-up, 80 water, ...)."""
    from voxcity.downloader.aws_opendata import fetch_cog_crop, worldcover_tile_urls

    def fetch(rect, tmp):
        urls = worldcover_tile_urls(rect)
        return fetch_cog_crop(urls, rect, f"{tmp}/cover.tif") if urls else None

    return _sample(fetch, frame, xz)


def canopy_height(frame: WindFrame, xz: np.ndarray) -> np.ndarray | None:
    """Tree height in metres."""
    from voxcity.downloader.aws_opendata import fetch_chmv2_canopy_height

    values = _sample(fetch_chmv2_canopy_height, frame, xz)
    return None if values is None else np.where(values == 255, 0, values)

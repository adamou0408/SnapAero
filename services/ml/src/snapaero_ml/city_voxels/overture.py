"""Reads building footprints straight from the public Overture Maps bucket.

The bucket holds about 280 GB of buildings. A small index of the area each row
group covers is built once per release (under 10 s) and cached, so a query only
downloads the few row groups that overlap the requested block.
"""

import json
import os
import tempfile
import threading
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pyarrow.compute as pc
import pyarrow.fs as fs
import pyarrow.parquet as pq
from shapely import from_wkb
from shapely.geometry.base import BaseGeometry

ROOT = "overturemaps-us-west-2/release/"
ATTRIBUTION = [
    "© OpenStreetMap contributors, Overture Maps Foundation (ODbL)",
]
_COLUMNS = ["id", "names", "height", "min_height", "num_floors", "min_floor", "is_underground"]
_BBOX = ("xmin", "ymin", "xmax", "ymax")
_lock = threading.Lock()


@dataclass
class Footprint:
    id: str
    geometry: BaseGeometry
    """Longitude and latitude."""
    name: str | None = None
    height: float | None = None
    min_height: float | None = None
    floors: int | None = None
    min_floor: int | None = None
    parent: str | None = None
    """Set on building parts: the id of the building it belongs to."""


def _s3() -> fs.S3FileSystem:
    return fs.S3FileSystem(
        anonymous=True, region="us-west-2", connect_timeout=10, request_timeout=30
    )


def latest_release(s3: fs.S3FileSystem) -> str:
    dirs = s3.get_file_info(fs.FileSelector(ROOT))
    return max(d.base_name for d in dirs if d.type == fs.FileType.Directory)


def _cache_dir() -> Path:
    default = Path(tempfile.gettempdir()) / "snapaero-overture"
    path = Path(os.environ.get("SNAPAERO_CACHE_DIR", default))
    path.mkdir(parents=True, exist_ok=True)
    return path


def _index(s3: fs.S3FileSystem, release: str, kind: str) -> tuple[list[str], np.ndarray]:
    """File names, and rows of (file, row group, xmin, ymin, xmax, ymax)."""
    cached = _cache_dir() / f"{release}-{kind}.npz"
    with _lock:
        if not cached.exists():
            files = [
                f.path
                for f in s3.get_file_info(
                    fs.FileSelector(f"{ROOT}{release}/theme=buildings/type={kind}")
                )
                if f.path.endswith(".parquet")
            ]

            def read(item: tuple[int, str]) -> list[list[float]]:
                n, path = item
                meta = pq.ParquetFile(s3.open_input_file(path)).metadata
                names = [meta.schema.column(i).path for i in range(meta.num_columns)]
                at = [names.index(f"bbox.{k}") for k in _BBOX]
                rows = []
                for g in range(meta.num_row_groups):
                    st = [meta.row_group(g).column(i).statistics for i in at]
                    rows.append([n, g, st[0].min, st[1].min, st[2].max, st[3].max])
                return rows

            with ThreadPoolExecutor(48) as pool:
                rows = [r for part in pool.map(read, enumerate(files)) for r in part]
            # Written aside and renamed, so a crash cannot leave half an index.
            tmp = cached.with_suffix(f".{os.getpid()}.tmp.npz")
            np.savez(tmp, rows=np.array(rows, dtype=np.float64), files=json.dumps(files))
            tmp.replace(cached)
    with np.load(cached) as data:
        return json.loads(str(data["files"])), data["rows"]


def _query(
    s3: fs.S3FileSystem, release: str, kind: str, box: tuple[float, float, float, float]
) -> Iterable[dict]:
    files, rows = _index(s3, release, kind)
    west, south, east, north = box
    hit = rows[
        (rows[:, 2] <= east) & (rows[:, 4] >= west) & (rows[:, 3] <= north) & (rows[:, 5] >= south)
    ]
    groups: dict[int, list[int]] = {}
    for f, g in hit[:, :2].astype(int):
        groups.setdefault(int(f), []).append(int(g))
    extra = ["has_parts"] if kind == "building" else ["building_id"]

    def read(item: tuple[int, list[int]]):
        table = pq.ParquetFile(s3.open_input_file(files[item[0]])).read_row_groups(
            item[1], columns=[*_COLUMNS, *extra, "geometry", "bbox"]
        )
        b = {k: pc.struct_field(table["bbox"], k) for k in _BBOX}
        keep = pc.and_(
            pc.and_(pc.less_equal(b["xmin"], east), pc.greater_equal(b["xmax"], west)),
            pc.and_(pc.less_equal(b["ymin"], north), pc.greater_equal(b["ymax"], south)),
        )
        return table.filter(keep).to_pylist()

    with ThreadPoolExecutor(8) as pool:
        for part in pool.map(read, groups.items()):
            yield from part


def fetch_footprints(box: tuple[float, float, float, float]) -> tuple[list[Footprint], str]:
    """Buildings and building parts touching (west, south, east, north)."""
    s3 = _s3()
    release = latest_release(s3)
    with ThreadPoolExecutor(2) as pool:
        both = pool.map(
            lambda kind: list(_query(s3, release, kind, box)), ("building", "building_part")
        )
        rows = [r for part in both for r in part]
    out = []
    for r in rows:
        if r["is_underground"]:
            continue
        out.append(
            Footprint(
                id=r["id"],
                geometry=from_wkb(r["geometry"]),
                name=(r["names"] or {}).get("primary"),
                height=r["height"],
                min_height=r["min_height"],
                floors=r["num_floors"],
                min_floor=r["min_floor"],
                parent=r.get("building_id"),
            )
        )
    return out, release

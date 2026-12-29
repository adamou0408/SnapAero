"""Turns footprints around a point into a VoxelGrid."""

import logging
import math
from collections import defaultdict
from dataclasses import dataclass, field, replace

import numpy as np
from affine import Affine
from rasterio.features import rasterize
from shapely import transform, unary_union
from shapely.geometry import LineString, Point
from shapely.geometry.base import BaseGeometry
from shapely.validation import make_valid

from . import overture, surface
from .frame import WindFrame
from .overture import Footprint

log = logging.getLogger(__name__)

MAX_CELLS = 16_000_000
METRES_PER_FLOOR = 3.3
DEFAULT_HEIGHT = 9.0
SHED_AREA = 40.0
SHED_HEIGHT = 3.0

ASPHALT, BUILDING, FOCUS, GRASS, WATER, SOIL, TREE = range(1, 8)
MATERIALS = {
    ASPHALT: {"name": "asphalt", "albedo": 0.12, "emissivity": 0.95},
    BUILDING: {"name": "building", "albedo": 0.3, "emissivity": 0.9},
    FOCUS: {"name": "focus-building", "albedo": 0.3, "emissivity": 0.9},
    GRASS: {"name": "grass", "albedo": 0.2, "emissivity": 0.97},
    WATER: {"name": "water", "albedo": 0.06, "emissivity": 0.96},
    SOIL: {"name": "soil", "albedo": 0.25, "emissivity": 0.93},
    TREE: {"name": "tree", "albedo": 0.18, "emissivity": 0.97, "porosity": 0.8},
}
_COVER = {
    10: GRASS,
    20: GRASS,
    30: GRASS,
    40: GRASS,
    60: SOIL,
    80: WATER,
    90: GRASS,
    95: GRASS,
    100: GRASS,
}


@dataclass(frozen=True)
class CityRequest:
    lat: float
    lon: float
    radius: float = 250.0
    """Half the side of the square block, metres."""
    voxel_size: float = 4.0
    wind_from_deg: float = 270.0
    """Weather convention: 270 is a wind from the west."""
    heading_deg: float | None = None
    """Where the camera faced. Picks which building counts as the focus."""
    trees: bool = False

    def __post_init__(self) -> None:
        if not (-85 <= self.lat <= 85 and -180 <= self.lon <= 180):
            raise ValueError("lat or lon is out of range")
        if not 50 <= self.radius <= 1000:
            raise ValueError("radius must be 50 to 1000 m")
        if not 1 <= self.voxel_size <= 20:
            raise ValueError("voxel_size must be 1 to 20 m")


@dataclass
class CityVoxels:
    occupancy: np.ndarray
    """uint8, indexed [z, y, x], so its raw bytes run x first."""
    voxel_size: float
    origin: tuple[float, float, float]
    materials: dict[int, dict]
    geo: dict[str, float]
    attribution: list[str]
    stats: dict[str, float]
    focus: dict | None = None
    warnings: list[str] = field(default_factory=list)


@dataclass
class _Block:
    """One vertical prism, in the wind frame."""

    owner: str
    shape: BaseGeometry
    base: float
    top: float
    guessed: bool


def build_city(request: CityRequest) -> CityVoxels:
    frame = WindFrame(request.lat, request.lon, (request.wind_from_deg + 180) % 360)
    r = request.radius
    corners = frame.to_lonlat(np.array([[-r, -r], [-r, r], [r, r], [r, -r]]))
    box = (*corners.min(axis=0), *corners.max(axis=0))
    footprints, release = overture.fetch_footprints(box)

    warnings: list[str] = []
    credits = list(overture.ATTRIBUTION)
    n = max(1, round(2 * r / request.voxel_size))
    centres = (np.arange(n) + 0.5 - n / 2) * request.voxel_size
    gx, gz = np.meshgrid(centres, centres)
    points = np.column_stack([gx.ravel(), gz.ravel()])

    def optional(name, fetch, credit):
        """Ground detail is a bonus: without it the buildings are still useful."""
        if not surface.available():
            warnings.append(f"{name}-unavailable")
            return None
        try:
            values = fetch(frame, points)
        except Exception as error:  # third-party downloader, many failure types
            # Only the type: messages can contain the requested position.
            log.warning("%s download failed: %s", name, type(error).__name__)
            values = None
        if values is None:
            warnings.append(f"{name}-unavailable")
            return None
        credits.append(credit)
        return values.reshape(n, n)

    cover = optional("land-cover", surface.land_cover, surface.WORLDCOVER_CREDIT)
    canopy = (
        optional("trees", surface.canopy_height, surface.CANOPY_CREDIT) if request.trees else None
    )
    city = voxelize(request, frame, footprints, cover, canopy)
    city.attribution = [f"{credits[0]}, release {release}", *credits[1:]]
    city.warnings = warnings + city.warnings
    return city


def voxelize(
    request: CityRequest,
    frame: WindFrame,
    footprints: list[Footprint],
    cover: np.ndarray | None = None,
    canopy: np.ndarray | None = None,
) -> CityVoxels:
    """The part without network access. Rasters are [z, x] at cell centres."""
    h = request.voxel_size
    n = max(1, round(2 * request.radius / h))
    half = n * h / 2
    local = [_to_wind_frame(f, frame) for f in footprints]
    window = Point(0, 0).buffer(half, cap_style="square")
    local = [f for f in local if not f.geometry.is_empty and f.geometry.intersects(window)]
    blocks = _blocks(local)
    focus_id = _focus(local, request)

    top = max((b.top for b in blocks), default=0.0)
    if canopy is not None:
        top = max(top, float(canopy.max()))
    ny = 1 + max(1, math.ceil(top / h))  # layer 0 is the ground slab
    if n * n * ny > MAX_CELLS:
        raise ValueError("the block is too large for this voxel_size")

    grid = np.zeros((n, ny, n), dtype=np.uint8)
    grid[:, 0, :] = ASPHALT
    if cover is not None:
        for code, material in _COVER.items():
            grid[:, 0, :][cover == code] = material
    if canopy is not None:
        for k in range(1, ny):
            # Crowns start at about 40% of tree height; trunks are too thin to matter.
            y = (k - 0.5) * h
            grid[:, k, :][(canopy > y) & (canopy * 0.4 <= y)] = TREE

    to_grid = Affine(h, 0, -half, 0, h, -half)
    built = np.zeros((n, n), dtype=bool)
    guessed = np.zeros((n, n), dtype=bool)
    for b in blocks:
        mask = rasterize([(b.shape, 1)], out_shape=(n, n), transform=to_grid, dtype="uint8") > 0
        if not mask.any():
            continue
        lo = round(b.base / h)
        hi = max(lo + 1, round(b.top / h))
        code = FOCUS if b.owner == focus_id else BUILDING
        zz, xx = np.nonzero(mask)
        grid[zz, 1 + lo : 1 + hi, xx] = code
        built |= mask
        guessed |= mask & b.guessed

    owners = {b.owner for b in blocks}
    warnings = [] if owners else ["no-buildings"]
    return CityVoxels(
        occupancy=grid,
        voxel_size=h,
        origin=(-half, -h, -half),
        materials={k: v for k, v in MATERIALS.items() if (grid == k).any()},
        geo={"lat": request.lat, "lon": request.lon, "northAngleDeg": frame.bearing},
        attribution=list(overture.ATTRIBUTION),
        stats={
            "buildings": len(owners),
            "tallestM": round(max((b.top for b in blocks), default=0.0), 1),
            "builtShare": round(float(built.mean()), 3),
            # Share of built ground area whose height came from a rule, not from data.
            "guessedHeightShare": round(float(guessed.sum() / max(1, built.sum())), 3),
        },
        focus=_describe(focus_id, local, blocks),
        warnings=warnings,
    )


def _to_wind_frame(f: Footprint, frame: WindFrame) -> Footprint:
    shape = transform(f.geometry, frame.to_xz)
    if not shape.is_valid:
        shape = make_valid(shape)
    return replace(f, geometry=shape)


def _known_height(f: Footprint) -> float | None:
    if f.height and f.height > 0:
        return f.height
    if f.floors and f.floors > 0:
        return f.floors * METRES_PER_FLOOR
    return None


def _blocks(footprints: list[Footprint]) -> list[_Block]:
    parts: dict[str, list[Footprint]] = defaultdict(list)
    buildings = [f for f in footprints if f.parent is None]
    ids = {f.id for f in buildings}
    for f in footprints:
        if f.parent is not None:
            parts[f.parent].append(f)

    known = [v for f in buildings if (v := _known_height(f)) and f.geometry.area > SHED_AREA]
    typical = float(np.median(known)) if len(known) >= 5 else DEFAULT_HEIGHT

    def block(f: Footprint, owner: str) -> _Block:
        top = _known_height(f)
        base = f.min_height or (f.min_floor or 0) * METRES_PER_FLOOR
        is_guess = top is None
        if top is None:
            top = base + (SHED_HEIGHT if f.geometry.area < SHED_AREA else typical)
        if top <= base:
            base = 0.0
        return _Block(owner, f.geometry, base, top, is_guess)

    out = []
    for b in buildings:
        # With usable parts, the outline is only an envelope: drawing it at full
        # height would turn a stepped tower into one solid prism.
        usable = [p for p in parts[b.id] if _known_height(p) is not None]
        out += [block(p, b.id) for p in usable]
        if not usable:
            out.append(block(b, b.id))
            continue
        rest = b.geometry.difference(unary_union([p.geometry for p in usable]).buffer(0.01))
        if rest.area > 0.4 * b.geometry.area:
            low = min(_known_height(p) or DEFAULT_HEIGHT for p in usable)
            out.append(_Block(b.id, rest, 0.0, low, True))
    # Parts whose building lies outside the query.
    out += [block(p, k) for k, ps in parts.items() if k not in ids for p in ps]
    return out


def _focus(footprints: list[Footprint], request: CityRequest) -> str | None:
    """The building the camera faced, else the nearest one of real size."""
    candidates = [f for f in footprints if f.parent is None and f.geometry.area >= SHED_AREA]
    here = Point(0, 0)
    if request.heading_deg is not None:
        turn = math.radians(request.heading_deg - (request.wind_from_deg + 180))
        reach = request.radius
        ray = LineString([(0, 0), (reach * math.cos(turn), reach * math.sin(turn))])
        hits = [f for f in candidates if f.geometry.intersects(ray)]
        if hits:
            return min(hits, key=lambda f: f.geometry.intersection(ray).distance(here)).id
    near = min(candidates, key=lambda f: f.geometry.distance(here), default=None)
    return near.id if near and near.geometry.distance(here) <= 100 else None


def _describe(
    focus_id: str | None, footprints: list[Footprint], blocks: list[_Block]
) -> dict | None:
    if focus_id is None:
        return None
    mine = [b for b in blocks if b.owner == focus_id]
    if not mine:
        return None
    tallest = max(mine, key=lambda b: b.top)
    name = next((f.name for f in footprints if f.id == focus_id), None)
    return {
        "name": name,
        "heightM": round(tallest.top, 1),
        "heightGuessed": tallest.guessed,
    }

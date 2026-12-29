"""HTTP service called by apps/api. It is not meant to face the internet directly."""

import hmac
import logging
import os
from typing import Annotated

from fastapi import FastAPI, Header, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from .city_voxels import CityRequest, build_city, encode_svox

log = logging.getLogger(__name__)
app = FastAPI(title="SnapAero ML")


class CityVoxelsInput(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, extra="forbid", populate_by_name=True)

    lat: Annotated[float, Field(ge=-85, le=85)]
    lon: Annotated[float, Field(ge=-180, le=180)]
    radius: Annotated[float, Field(ge=50, le=1000)] = 250
    voxel_size: Annotated[float, Field(ge=1, le=20)] = 4
    wind_from_deg: Annotated[float, Field(ge=0, le=360)] = 270
    heading_deg: Annotated[float | None, Field(ge=0, le=360)] = None
    trees: bool = False


@app.get("/healthz")
def healthz() -> dict[str, bool]:
    return {"ok": True}


@app.post("/city-voxels")
def city_voxels(
    body: CityVoxelsInput, authorization: Annotated[str | None, Header()] = None
) -> Response:
    """Returns an .svox file. Positions are never written to the log."""
    token = os.environ.get("SNAPAERO_ML_TOKEN")
    if token and not hmac.compare_digest(authorization or "", f"Bearer {token}"):
        raise HTTPException(401, "unauthorized")
    try:
        city = build_city(CityRequest(**body.model_dump()))
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    except OSError as error:
        log.error("map data download failed: %s", type(error).__name__)
        raise HTTPException(502, "map data is unavailable, try again later") from None
    return Response(encode_svox(city), media_type="application/vnd.snapaero.svox")

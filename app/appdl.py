"""Parlor's own Android app, served to signed-in people. scripts/build-android.sh leaves parlor.apk and parlor.json
({"version", "code"}) in dist/; copying both into the data folder's apps/ puts them here. The app asks
/api/app/android for the newest build's code and offers the download when it is newer than its own."""
import datetime
import hashlib
import json

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

import core

router = APIRouter(prefix="/api/app")
MISSING = "No Android app has been built for this Parlor: run scripts/build-android.sh and copy dist/parlor.apk and dist/parlor.json into the data folder's apps/"
_sums: dict = {}  # (mtime, size) -> sha256, so a big file is read once


def _apk():
    path = core.DATA / "apps" / "parlor.apk"
    if not path.is_file():
        raise HTTPException(404, MISSING)
    return path


@router.get("/android")
def android():
    path = _apk()
    st = path.stat()
    try:
        meta = json.loads((path.with_suffix(".json")).read_text())
    except (OSError, ValueError):
        meta = None
    meta = meta if isinstance(meta, dict) else {}
    key = (st.st_mtime_ns, st.st_size)
    if key not in _sums:
        _sums.clear()
        _sums[key] = hashlib.sha256(path.read_bytes()).hexdigest()
    return {"version": str(meta.get("version") or datetime.date.fromtimestamp(st.st_mtime).strftime("%Y.%m.%d")),
            "code": meta["code"] if isinstance(meta.get("code"), int) else int(st.st_mtime),  # no json beside it: the file's own date
            "size": st.st_size, "sha256": _sums[key], "url": "/api/app/android.apk"}


@router.get("/android.apk")
def android_apk():
    return FileResponse(_apk(), media_type="application/vnd.android.package-archive", filename="parlor.apk")

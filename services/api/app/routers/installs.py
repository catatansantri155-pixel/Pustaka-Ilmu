"""Pencatat jumlah pemasangan aplikasi (PWA) — perintah user 4 Des 2026.

POST /api/app-install: peramban melapor SATU kali per perangkat (UUID
acak di localStorage) pada salah satu momen ini, mana yang lebih dulu:
  - event 'appinstalled' (Android/Chrome sesudah pemasangan), atau
  - pertama kali aplikasi dibuka dalam mode standalone (jalur satu-
    satunya untuk iOS, yang tidak menyediakan event appinstalled).
Satu baris unik per device_id di tabel app_installs; laporan ulang dari
perangkat yang sama tidak menggandakan hitungan.

GET /api/app-installs/count: total perangkat yang sudah tercatat.
"""
import re
import time
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import AppInstall

router = APIRouter(prefix="/api", tags=["installs"])

_UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)
_PLATFORMS = {"android", "ios", "desktop", "unknown"}
_SOURCES = {"appinstalled", "standalone"}

# Batas longgar per IP: mencegah penggelembungan hitungan oleh skrip,
# tanpa mengganggu laporan sah (satu perangkat hanya melapor sekali).
_hits: dict = defaultdict(list)


class InstallIn(BaseModel):
    device_id: str
    platform: str = "unknown"
    source: str = "standalone"


@router.post("/app-install")
def report_install(body: InstallIn, request: Request, db: Session = Depends(get_db)):
    ip = (
        request.headers.get("cf-connecting-ip")
        or (request.headers.get("x-forwarded-for", "").split(",")[0].strip() or None)
        or (request.client.host if request.client else "unknown")
    )
    now = time.time()
    bucket = _hits[ip]
    while bucket and bucket[0] < now - 60:
        bucket.pop(0)
    if len(bucket) >= 10:
        raise HTTPException(429, "Terlalu banyak laporan dalam waktu singkat. Coba lagi nanti.")
    bucket.append(now)

    device_id = (body.device_id or "").strip()
    if not _UUID_RE.match(device_id):
        raise HTTPException(422, "device_id tidak valid")
    platform = body.platform if body.platform in _PLATFORMS else "unknown"
    source = body.source if body.source in _SOURCES else "standalone"

    counted = False
    exists = db.query(AppInstall).filter(AppInstall.device_id == device_id).first()
    if exists is None:
        db.add(AppInstall(device_id=device_id, platform=platform, source=source))
        db.commit()
        counted = True
    total = db.query(AppInstall).count()
    return {"counted": counted, "total": total}


@router.get("/app-installs/count")
def install_count(db: Session = Depends(get_db)):
    return {"total": db.query(AppInstall).count()}

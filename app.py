"""고딩 농부 (GODING FARMER) — Flask 풀스택 백엔드 (app.py).

실행:
    python app.py                      # 개발 서버 (http://127.0.0.1:5000)
    gunicorn app:app                   # 운영 서버 (PORT 환경변수 사용)

구성:
    config.py       환경변수 설정
    models.py       SQLAlchemy 모델 (SQLite 기본 / DATABASE_URL로 PostgreSQL)
    auth_oauth.py   Google·Naver OAuth 2.0
    ai_service.py   Gemini / OpenAI 실제 호출
    data_seed.py    작물 도감·스마트팜·농기계·용어 사전
"""
from __future__ import annotations

import io
import math
import os
import re
import secrets
import shutil
import time
from datetime import date, datetime, timezone
from functools import wraps
from pathlib import Path
from urllib.parse import urlparse

from flask import Flask, g, jsonify, redirect, render_template, request, send_from_directory, session, url_for
from flask_session import Session
from sqlalchemy import func, text
from sqlalchemy.exc import SQLAlchemyError
from werkzeug.exceptions import RequestEntityTooLarge
from werkzeug.middleware.proxy_fix import ProxyFix

import ai_service
import auth_oauth
from config import build_config, google_redirect_uri, naver_redirect_uri
from data_seed import (
    CROPS,
    CROPS_BY_ID,
    DISCLAIMER,
    GLOSSARY,
    MACHINERY,
    MACHINERY_BY_ID,
    SMARTFARM_BY_ID,
    SMARTFARM_TOPICS,
    find_glossary,
    search_content,
)
from models import (
    Conversation,
    Favorite,
    Message,
    PhotoAnalysis,
    Schedule,
    UploadedImage,
    User,
    db,
    utcnow,
)

try:  # Pillow는 requirements.txt에 포함되어 있다.
    from PIL import Image, ImageOps, UnidentifiedImageError
except Exception:  # pragma: no cover - Pillow 미설치 시 매직바이트 검사만 사용
    Image = None  # type: ignore
    ImageOps = None  # type: ignore
    UnidentifiedImageError = Exception  # type: ignore

ALLOWED_IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp"}
ALLOWED_IMAGE_MIME = {"image/jpeg", "image/png", "image/webp"}
PYEONG_M2 = 400 / 121  # 1평 = 3.3057851239...㎡ (정확값)
MAX_IMAGE_DIMENSION = 1600
MESSAGE_MAX_CHARS = 4000

# ---------------------------------------------------------------------------
# 계산 도구 상수
# ---------------------------------------------------------------------------
AREA_UNITS = {
    "m2": ("제곱미터(㎡)", 1.0),
    "pyeong": ("평", PYEONG_M2),
    "a": ("아르(a)", 100.0),
    "ha": ("헥타르(ha)", 10000.0),
    "mjigi": ("마지기(200평 기준)", 200 * PYEONG_M2),
}
WEIGHT_UNITS = {
    "g": ("그램(g)", 1.0),
    "kg": ("킬로그램(kg)", 1000.0),
    "t": ("톤(t)", 1_000_000.0),
    "geun": ("근(600g)", 600.0),
    "don": ("돈(3.75g)", 3.75),
}
VOLUME_UNITS = {
    "ml": ("밀리리터(mL)", 1.0),
    "l": ("리터(L)", 1000.0),
    "doe": ("되(1.8L)", 1800.0),
    "mal": ("말(18L)", 18000.0),
    "m3": ("세제곱미터(m³)", 1_000_000.0),
}


class CalcError(ValueError):
    """계산 도구 입력 오류 (HTTP 400)."""


# ---------------------------------------------------------------------------
# 앱 팩토리
# ---------------------------------------------------------------------------
def create_app(config_overrides: dict | None = None) -> Flask:
    cfg = build_config(config_overrides)

    app = Flask(__name__, template_folder="templates", static_folder="static")
    app.config.from_mapping(cfg)
    # 한국어를 HTML 안에 그대로 넣는다(\uXXXX 이스케이프 방지, JSON 응답도 한글 유지)
    app.json.ensure_ascii = False

    # Render / Railway / Fly 같은 리버스 프록시 뒤에서 https를 올바르게 인식
    if app.config.get("PROXY_FIX"):
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)  # type: ignore[method-assign]

    # 폴더 준비
    Path(app.config["UPLOAD_FOLDER"]).mkdir(parents=True, exist_ok=True)
    Path(app.config["SESSION_FILE_DIR"]).mkdir(parents=True, exist_ok=True)
    db_path = app.config["SQLALCHEMY_DATABASE_URI"]
    if db_path.startswith("sqlite:///"):
        Path(db_path.replace("sqlite:///", "", 1)).parent.mkdir(parents=True, exist_ok=True)

    db.init_app(app)
    Session(app)

    if app.config.get("SECRET_KEY_GENERATED") and not app.config.get("DEBUG") and not app.config.get("TESTING"):
        app.logger.warning(
            "[보안 경고] SECRET_KEY가 설정되지 않아 임시 키를 사용합니다. 운영 서버에서는 SECRET_KEY 환경변수를 꼭 설정하세요."
        )

    with app.app_context():
        db.create_all()

    register_request_hooks(app)
    register_routes(app)
    register_error_handlers(app)
    return app


# ---------------------------------------------------------------------------
# 공통 유틸
# ---------------------------------------------------------------------------
def _json_error(message: str, status: int, code: str = "error", **extra):
    payload = {"ok": False, "code": code, "error": message}
    payload.update(extra)
    resp = jsonify(payload)
    resp.status_code = status
    return resp


def _wants_json() -> bool:
    return request.path.startswith("/api/") or request.path.startswith("/uploads/") or request.path.startswith("/auth/")


def _ensure_csrf_token() -> str:
    token = session.get("csrf_token")
    if not token:
        token = secrets.token_urlsafe(32)
        session["csrf_token"] = token
    return token


def current_user() -> User | None:
    if "current_user" in g:
        return g.current_user  # type: ignore[attr-defined]
    uid = session.get("user_id")
    user = db.session.get(User, uid) if uid else None
    if uid and user is None:
        # 탈퇴 등으로 사라진 세션
        session.pop("user_id", None)
    g.current_user = user
    return user


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if current_user() is None:
            return _json_error("로그인이 필요합니다. Google 또는 네이버 계정으로 로그인해 주세요.", 401, "login_required")
        return fn(*args, **kwargs)

    return wrapper


def _absolute_url_root() -> str:
    base = (app_config().get("BASE_URL") or "").strip().rstrip("/")
    if base:
        return base
    return request.url_root.rstrip("/")


def app_config() -> dict:
    from flask import current_app

    return current_app.config


def _client_meta() -> dict:
    """프론트엔드로 내려도 안전한 설정 정보(비밀키 제외)."""
    cfg = app_config()
    return {
        "appName": cfg.get("APP_NAME"),
        "maxUploadMB": cfg.get("MAX_UPLOAD_MB", 8),
        "maxUploadBytes": cfg.get("MAX_UPLOAD_BYTES"),
        "oauth": auth_oauth.oauth_status(cfg),
        "ai": ai_service.ai_status(cfg),
    }


def _oauth_redirect_uri(provider: str) -> str:
    cfg = app_config()
    base = _absolute_url_root()
    if provider == "google":
        return google_redirect_uri(cfg, base + "/")
    return naver_redirect_uri(cfg, base + "/")


# ---------------------------------------------------------------------------
# 요청 훅 (세션·CSRF·보안 헤더)
# ---------------------------------------------------------------------------
def register_request_hooks(app: Flask) -> None:
    @app.before_request
    def _csrf_and_session():
        _ensure_csrf_token()
        if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.path.startswith("/api/"):
            sent = request.headers.get("X-CSRF-Token") or request.form.get("csrf_token") or ""
            expected = session.get("csrf_token") or ""
            if not sent or not expected or not secrets.compare_digest(str(sent), str(expected)):
                return _json_error(
                    "보안 토큰이 올바르지 않아요. 페이지를 새로고침한 뒤 다시 시도해 주세요.", 403, "csrf_failed"
                )
        return None

    @app.after_request
    def _security_headers(resp):
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("X-Frame-Options", "DENY")
        resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        resp.headers.setdefault("Permissions-Policy", "camera=(), geolocation=(), microphone=(self)")
        resp.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
            "script-src 'self'; font-src 'self' data:; connect-src 'self'; media-src 'self' blob:; "
            "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
        )
        if request.path.startswith("/api/") or request.path.startswith("/auth/"):
            resp.headers.setdefault("Cache-Control", "no-store")
        return resp


# ---------------------------------------------------------------------------
# 이미지 업로드 검증·저장
# ---------------------------------------------------------------------------
def _sniff_image_mime(data: bytes) -> str | None:
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def validate_and_store_image(file_storage, user_id: int, purpose: str = "chat") -> UploadedImage:
    """업로드 이미지를 검증(확장자·MIME·매직바이트·크기)하고 안전하게 다시 인코딩해 저장한다."""
    cfg = app_config()
    max_bytes = int(cfg.get("MAX_UPLOAD_BYTES", 8 * 1024 * 1024))

    original_name = (file_storage.filename or "").strip()
    if not original_name:
        raise CalcError("이미지 파일을 선택해 주세요.")
    ext = os.path.splitext(original_name)[1].lower()
    if ext not in ALLOWED_IMAGE_EXT:
        raise CalcError("JPG, PNG, WEBP 형식의 이미지 파일만 올릴 수 있어요.")

    declared_mime = (file_storage.mimetype or "").lower().split(";")[0].strip()
    if declared_mime and declared_mime not in ALLOWED_IMAGE_MIME:
        raise CalcError("이미지 파일(JPG·PNG·WEBP)만 올릴 수 있어요.")

    data = file_storage.read(max_bytes + 1)
    if not data:
        raise CalcError("파일이 비어 있어요. 다른 이미지를 선택해 주세요.")
    if len(data) > max_bytes:
        mb = cfg.get("MAX_UPLOAD_MB", 8)
        raise CalcError(f"이미지가 너무 커요. {mb}MB 이하의 사진을 올려 주세요.")

    sniffed = _sniff_image_mime(data)
    if sniffed is None:
        raise CalcError("실제 이미지 파일이 아니에요. JPG·PNG·WEBP 사진을 올려 주세요.")
    if declared_mime in ALLOWED_IMAGE_MIME and declared_mime != sniffed:
        raise CalcError("파일 형식 정보가 실제 이미지와 달라요. 다른 파일을 올려 주세요.")

    out_bytes: bytes
    out_mime = sniffed
    if Image is not None:
        try:
            with Image.open(io.BytesIO(data)) as im:
                im.load()
                im = ImageOps.exif_transpose(im)
                if im.mode in ("RGBA", "LA", "P"):
                    # 투명 배경은 흰색으로 합쳐 JPEG로 저장 (AI 분석 호환)
                    rgba = im.convert("RGBA")
                    background = Image.new("RGB", rgba.size, (255, 255, 255))
                    background.paste(rgba, mask=rgba.split()[-1])
                    im = background
                else:
                    im = im.convert("RGB")
                if max(im.size) > MAX_IMAGE_DIMENSION:
                    im.thumbnail((MAX_IMAGE_DIMENSION, MAX_IMAGE_DIMENSION))
                buf = io.BytesIO()
                im.save(buf, format="JPEG", quality=88, optimize=True)
                out_bytes = buf.getvalue()
                out_mime = "image/jpeg"
        except (UnidentifiedImageError, OSError, ValueError) as exc:
            raise CalcError("이미지를 읽지 못했어요. 파일이 손상되었거나 이미지가 아니에요.") from exc
    else:  # pragma: no cover
        out_bytes = data

    user_dir = Path(cfg["UPLOAD_FOLDER"]) / str(user_id)
    user_dir.mkdir(parents=True, exist_ok=True)
    stored_name = f"{user_id}/{secrets.token_hex(16)}.jpg" if out_mime == "image/jpeg" else f"{user_id}/{secrets.token_hex(16)}.png"
    (Path(cfg["UPLOAD_FOLDER"]) / stored_name).write_bytes(out_bytes)

    upload = UploadedImage(
        user_id=user_id,
        stored_name=stored_name,
        original_name=os.path.basename(original_name)[:200],
        mime=out_mime,
        size=len(out_bytes),
        purpose="photo" if purpose == "photo" else "chat",
    )
    db.session.add(upload)
    db.session.commit()
    return upload


# ---------------------------------------------------------------------------
# 계산 도구 (실제 계산)
# ---------------------------------------------------------------------------
def _num(data: dict, key: str, label: str, *, default: float | None = None, min_v: float = 0.0, max_v: float = 1e12, allow_zero: bool = True) -> float:
    raw = data.get(key, None)
    if raw is None or raw == "":
        if default is not None:
            return default
        raise CalcError(f"'{label}' 값을 입력해 주세요.")
    try:
        value = float(str(raw).replace(",", "").strip())
    except (TypeError, ValueError):
        raise CalcError(f"'{label}'는(은) 숫자로 입력해 주세요.")
    if math.isnan(value) or math.isinf(value):
        raise CalcError(f"'{label}' 값이 올바르지 않아요.")
    if value < min_v or (not allow_zero and value == 0):
        raise CalcError(f"'{label}'는(은) {min_v}보다 커야 해요." if allow_zero else f"'{label}'는(은) 0보다 커야 해요.")
    if value > max_v:
        raise CalcError(f"'{label}' 값이 너무 커요. 단위를 확인해 주세요.")
    return value


def _r(value: float, digits: int = 4) -> float:
    return round(float(value) + 0.0, digits)


def calc_area(data: dict) -> dict:
    shape = (data.get("shape") or "rectangle").strip()
    if shape == "rectangle":
        w = _num(data, "width", "가로 길이(m)", min_v=0, allow_zero=False, max_v=1e6)
        h = _num(data, "height", "세로 길이(m)", min_v=0, allow_zero=False, max_v=1e6)
        m2 = w * h
        formula = "면적 = 가로 × 세로 = {w} × {h} = {m2} ㎡"
        inputs = {"가로(m)": w, "세로(m)": h}
    elif shape == "trapezoid":
        top = _num(data, "top", "윗변(m)", allow_zero=False, max_v=1e6)
        bottom = _num(data, "bottom", "아랫변(m)", allow_zero=False, max_v=1e6)
        h = _num(data, "height", "높이(m)", allow_zero=False, max_v=1e6)
        m2 = (top + bottom) * h / 2
        formula = "면적 = (윗변 + 아랫변) × 높이 ÷ 2 = ({top} + {bottom}) × {h} ÷ 2 = {m2} ㎡"
        inputs = {"윗변(m)": top, "아랫변(m)": bottom, "높이(m)": h}
    elif shape == "circle":
        if data.get("diameter") not in (None, ""):
            d = _num(data, "diameter", "지름(m)", allow_zero=False, max_v=1e6)
            r = d / 2
        else:
            r = _num(data, "radius", "반지름(m)", allow_zero=False, max_v=1e6)
        m2 = math.pi * r * r
        formula = "면적 = π × 반지름² = π × {r}² = {m2} ㎡"
        inputs = {"반지름(m)": r}
    else:
        raise CalcError("도형은 직사각형(rectangle), 사다리꼴(trapezoid), 원(circle) 중에서 골라 주세요.")

    return {
        "shape": shape,
        "inputs": inputs,
        "formula": formula.format(w=data.get("width"), h=data.get("height"), top=data.get("top"), bottom=data.get("bottom"), r=_r(r, 3) if shape == "circle" else None, m2=_r(m2, 2)),
        "values": [
            {"label": "면적", "value": _r(m2, 2), "unit": "㎡"},
            {"label": "평", "value": _r(m2 / PYEONG_M2, 2), "unit": "평"},
            {"label": "아르(a)", "value": _r(m2 / 100, 3), "unit": "a"},
            {"label": "헥타르(ha)", "value": _r(m2 / 10000, 4), "unit": "ha"},
        ],
        "notes": ["1평 = 3.305785㎡ 기준으로 계산했어요."],
    }


def calc_pyeong(data: dict) -> dict:
    direction = (data.get("direction") or "m2_to_pyeong").strip()
    value = _num(data, "value", "변환할 값", allow_zero=False, max_v=1e9)
    if direction == "m2_to_pyeong":
        m2 = value
        pyeong = value / PYEONG_M2
    elif direction == "pyeong_to_m2":
        pyeong = value
        m2 = value * PYEONG_M2
    else:
        raise CalcError("변환 방향을 골라 주세요(㎡→평 또는 평→㎡).")
    return {
        "direction": direction,
        "formula": "1평 = 3.305785㎡",
        "values": [
            {"label": "평", "value": _r(pyeong, 4), "unit": "평"},
            {"label": "제곱미터", "value": _r(m2, 4), "unit": "㎡"},
            {"label": "아르(a)", "value": _r(m2 / 100, 4), "unit": "a"},
            {"label": "헥타르(ha)", "value": _r(m2 / 10000, 4), "unit": "ha"},
        ],
        "notes": ["1평 = 약 3.305785㎡(정확히는 400/121㎡) 기준이에요."],
    }


def calc_seeding(data: dict) -> dict:
    mode = (data.get("mode") or "spacing").strip()
    m2 = _num(data, "area_m2", "면적(㎡)", allow_zero=False, max_v=1e8)
    if mode == "rate":
        rate = _num(data, "rate_g_per_m2", "파종량(g/㎡)", allow_zero=False, max_v=10000)
        grams = m2 * rate
        return {
            "mode": mode,
            "formula": "파종량 = 면적 × ㎡당 파종량 = {m2} × {rate} = {g} g",
            "values": [
                {"label": "필요 종자량", "value": _r(grams, 1), "unit": "g"},
                {"label": "필요 종자량", "value": _r(grams / 1000, 3), "unit": "kg"},
            ],
            "notes": ["단위(㎡당 g)를 꼭 확인해 주세요. 10a(1,000㎡)당 파종량이라면 ÷1000 해서 넣어 주세요."],
        }

    row = _num(data, "row_spacing_m", "줄 간격(m)", allow_zero=False, max_v=100)
    plant = _num(data, "plant_spacing_m", "포기 간격(m)", allow_zero=False, max_v=100)
    germ = _num(data, "germination_rate", "발아율(%)", default=85.0, allow_zero=False, max_v=100)
    tgw = _num(data, "thousand_grain_weight", "천립중(g/1,000립)", allow_zero=False, max_v=1000)
    extra = _num(data, "extra_rate", "여유분(%)", default=10.0, min_v=0, max_v=200)

    area_per_plant = row * plant
    plants = m2 / area_per_plant
    seeds_needed = plants / (germ / 100.0) * (1 + extra / 100.0)
    weight_g = seeds_needed / 1000.0 * tgw
    return {
        "mode": mode,
        "formula": "주수 = 면적 ÷ (줄간격 × 포기간격), 필요립수 = 주수 ÷ 발아율 × (1 + 여유분), 파종량 = 필요립수 ÷ 1,000 × 천립중",
        "values": [
            {"label": "심을 주수(포기 수)", "value": _r(plants, 0), "unit": "주"},
            {"label": "필요 종자 입수(발아율·여유분 반영)", "value": _r(seeds_needed, 0), "unit": "립"},
            {"label": "필요 종자 무게", "value": _r(weight_g, 1), "unit": "g"},
            {"label": "필요 종자 무게", "value": _r(weight_g / 1000, 3), "unit": "kg"},
        ],
        "notes": [
            f"발아율 {germ}%와 여유분 {extra}%를 반영했어요.",
            "천립중(1,000립의 무게)은 품종·종자 포장지에 표시된 값을 넣어 주세요.",
        ],
    }


def calc_spacing(data: dict) -> dict:
    m2 = _num(data, "area_m2", "면적(㎡)", allow_zero=False, max_v=1e8)
    row = _num(data, "row_spacing_m", "줄 간격(m)", allow_zero=False, max_v=100)
    plant = _num(data, "plant_spacing_m", "포기 간격(m)", allow_zero=False, max_v=100)
    area_per_plant = row * plant
    plants_raw = m2 / area_per_plant
    plants = math.floor(plants_raw)
    plants_per_pyeong = plants_raw / (m2 / PYEONG_M2)
    per_10a = plants_raw / m2 * 1000
    return {
        "formula": "총 주수 = 면적 ÷ (줄간격 × 포기간격)",
        "values": [
            {"label": "총 심을 주수", "value": plants, "unit": "주"},
            {"label": "포기당 차지 면적", "value": _r(area_per_plant, 3), "unit": "㎡"},
            {"label": "평당 주수", "value": _r(plants_per_pyeong, 1), "unit": "주/평"},
            {"label": "10a(1,000㎡)당 주수", "value": _r(per_10a, 0), "unit": "주/10a"},
        ],
        "notes": ["소수점은 버리고 실제로 심을 수 있는 정수 주수로 표시했어요.", "밭 가장자리·두둑 폭은 고려하지 않은 이론값이에요."],
    }


def calc_yield(data: dict) -> dict:
    m2 = _num(data, "area_m2", "면적(㎡)", allow_zero=False, max_v=1e8)
    per_10a = _num(data, "yield_per_10a", "단수(kg/10a)", allow_zero=False, max_v=1e6)
    loss = _num(data, "loss_rate", "예상 손실률(%)", default=0.0, min_v=0, max_v=100)
    price = None
    if data.get("price_per_kg") not in (None, ""):
        price = _num(data, "price_per_kg", "가격(원/kg)", min_v=0, max_v=1e9)

    gross_kg = m2 / 1000.0 * per_10a
    net_kg = gross_kg * (1 - loss / 100.0)
    values = [
        {"label": "손실 전 예상 수확량", "value": _r(gross_kg, 1), "unit": "kg"},
        {"label": "손실 반영 예상 수확량", "value": _r(net_kg, 1), "unit": "kg"},
        {"label": "톤(t)", "value": _r(net_kg / 1000.0, 3), "unit": "t"},
        {"label": "평당 수확량", "value": _r(net_kg / (m2 / PYEONG_M2), 2), "unit": "kg/평"},
    ]
    if price is not None:
        values.append({"label": "예상 조수입(판매 수입)", "value": _r(net_kg * price, 0), "unit": "원"})
    return {
        "formula": "예상 수확량 = 면적 ÷ 1,000 × 단수(kg/10a) × (1 − 손실률)",
        "values": values,
        "notes": [
            "10a는 1,000㎡예요. 단수는 지역·품종·작황에 따라 크게 달라지는 일반 참고값이에요.",
            "가격은 시세 변동이 크므로 참고용으로만 봐 주세요.",
        ],
    }


def calc_unit(data: dict) -> dict:
    category = (data.get("category") or "area").strip()
    frm = (data.get("from_unit") or "").strip()
    to = (data.get("to_unit") or "").strip()
    value = _num(data, "value", "변환할 값", allow_zero=True, max_v=1e12)
    table_map = {"area": AREA_UNITS, "weight": WEIGHT_UNITS, "volume": VOLUME_UNITS}
    if category not in table_map:
        raise CalcError("단위 종류는 면적(area)·무게(weight)·부피(volume) 중에서 골라 주세요.")
    table = table_map[category]
    if frm not in table or to not in table:
        raise CalcError("변환할 단위를 목록에서 골라 주세요.")
    result = value * table[frm][1] / table[to][1]
    return {
        "formula": f"값 × (변환 전 1단위의 기준값) ÷ (변환 후 1단위의 기준값)",
        "values": [
            {"label": f"{table[frm][0]}", "value": _r(value, 4), "unit": frm},
            {"label": f"{table[to][0]}", "value": _r(result, 6), "unit": to},
        ],
        "notes": [
            "면적: 1평=3.305785㎡, 1a=100㎡, 1ha=10,000㎡, 마지기=200평(660~661㎡) 기준",
            "무게: 1근=600g, 1돈=3.75g · 부피: 1되=1.8L, 1말=18L 기준",
            "마지기·되·말은 지역·품목에 따라 기준이 조금씩 다를 수 있어요.",
        ],
    }


CALC_FUNCS = {
    "area": calc_area,
    "pyeong": calc_pyeong,
    "seeding": calc_seeding,
    "spacing": calc_spacing,
    "yield": calc_yield,
    "unit": calc_unit,
}


# ---------------------------------------------------------------------------
# 라우트
# ---------------------------------------------------------------------------
def register_routes(app: Flask) -> None:
    # ----------------------------- 페이지 / 세션 -----------------------------
    @app.get("/")
    def index():
        user = current_user()
        auth_message = session.pop("auth_message", None)
        boot = {
            "user": user.to_dict() if user else None,
            "csrfToken": _ensure_csrf_token(),
            "authMessage": auth_message,
            "config": _client_meta(),
            "disclaimer": DISCLAIMER,
        }
        return render_template("index.html", boot=boot)

    @app.get("/api/session")
    def api_session():
        user = current_user()
        return jsonify(
            {
                "ok": True,
                "authenticated": user is not None,
                "user": user.to_dict() if user else None,
                "csrfToken": _ensure_csrf_token(),
                "config": _client_meta(),
            }
        )

    @app.get("/api/health")
    def api_health():
        db_state = "ok"
        try:
            db.session.execute(text("SELECT 1"))
        except SQLAlchemyError as exc:  # pragma: no cover
            db_state = f"error: {exc.__class__.__name__}"
        cfg = app_config()
        return jsonify(
            {
                "ok": db_state == "ok",
                "app": cfg.get("APP_NAME"),
                "db": db_state,
                "ai": ai_service.ai_status(cfg),
                "oauth": auth_oauth.oauth_status(cfg),
                "time": datetime.now(timezone.utc).isoformat(),
            }
        )

    # ----------------------------- OAuth 로그인 -----------------------------
    @app.get("/auth/<provider>")
    def oauth_start(provider: str):
        if provider not in ("google", "naver"):
            session["auth_message"] = "지원하지 않는 로그인 방식이에요."
            return redirect(url_for("index"))
        redirect_uri = _oauth_redirect_uri(provider)
        state = secrets.token_urlsafe(32)
        try:
            url = auth_oauth.build_authorize_url(app_config(), provider, redirect_uri, state)
        except auth_oauth.OAuthError as exc:
            session["auth_message"] = exc.user_message
            return redirect(url_for("index"))
        session["oauth_state"] = {"value": state, "provider": provider, "ts": time.time(), "redirect_uri": redirect_uri}
        return redirect(url)

    @app.get("/auth/<provider>/callback")
    def oauth_callback(provider: str):
        if provider not in ("google", "naver"):
            session["auth_message"] = "지원하지 않는 로그인 방식이에요."
            return redirect(url_for("index"))

        error = request.args.get("error")
        if error:
            if error == "access_denied":
                session["auth_message"] = "로그인을 취소하셨어요. 로그인하려면 아래 버튼을 다시 눌러 주세요."
            else:
                session["auth_message"] = "로그인 중 문제가 생겼어요. 잠시 후 다시 시도해 주세요."
            session.pop("oauth_state", None)
            return redirect(url_for("index"))

        saved = session.pop("oauth_state", None) or {}
        state = request.args.get("state") or ""
        code = request.args.get("code") or ""
        if (
            not saved
            or saved.get("provider") != provider
            or not state
            or not secrets.compare_digest(str(saved.get("value", "")), str(state))
            or (time.time() - float(saved.get("ts", 0)) > 600)
        ):
            session["auth_message"] = "로그인 요청이 만료됐거나 올바르지 않아요. 처음부터 다시 시도해 주세요."
            return redirect(url_for("index"))

        if not code:
            session["auth_message"] = "로그인 인증 정보를 받지 못했어요. 다시 시도해 주세요."
            return redirect(url_for("index"))

        redirect_uri = saved.get("redirect_uri") or _oauth_redirect_uri(provider)
        try:
            profile = auth_oauth.fetch_profile(app_config(), provider, code, redirect_uri, state)
        except auth_oauth.OAuthError as exc:
            app.logger.warning("OAuth 실패(%s): %s", provider, exc.detail)
            session["auth_message"] = exc.user_message
            return redirect(url_for("index"))

        user = User.query.filter_by(provider=profile["provider"], provider_user_id=profile["provider_user_id"]).first()
        if user is None:
            user = User(
                provider=profile["provider"],
                provider_user_id=profile["provider_user_id"],
                email=profile.get("email"),
                name=profile.get("name") or "농부 친구",
                nickname=profile.get("nickname"),
                profile_image=profile.get("profile_image"),
            )
            db.session.add(user)
        else:
            user.email = profile.get("email") or user.email
            user.name = profile.get("name") or user.name
            user.nickname = profile.get("nickname") or user.nickname
            user.profile_image = profile.get("profile_image") or user.profile_image
        user.last_login_at = utcnow()
        db.session.commit()

        # 세션 고정 공격 방지: 로그인 시 세션을 새로 만든다.
        session.clear()
        session["user_id"] = user.id
        session.permanent = True
        session["csrf_token"] = secrets.token_urlsafe(32)
        return redirect(url_for("index") + "#/home")

    # ----------------------------- 콘텐츠 (공개) -----------------------------
    @app.get("/api/content/crops")
    def content_crops():
        items = [
            {k: c[k] for k in ("id", "name", "emoji", "category", "season", "summary")}
            for c in CROPS
        ]
        return jsonify({"ok": True, "items": items, "count": len(items), "disclaimer": DISCLAIMER})

    @app.get("/api/content/crops/<crop_id>")
    def content_crop_detail(crop_id: str):
        crop = CROPS_BY_ID.get(crop_id)
        if not crop:
            return _json_error("해당 작물을 찾을 수 없어요.", 404, "not_found")
        return jsonify({"ok": True, "item": crop, "disclaimer": DISCLAIMER})

    @app.get("/api/content/smartfarm")
    def content_smartfarm():
        items = [
            {k: t[k] for k in ("id", "icon", "title", "summary")}
            for t in SMARTFARM_TOPICS
        ]
        return jsonify(
            {
                "ok": True,
                "items": items,
                "count": len(items),
                "notice": "실시간 센서 데이터가 아닌 일반 참고 정보예요. 실제 센서를 연결하지 않은 상태에서는 측정값을 표시하지 않아요.",
            }
        )

    @app.get("/api/content/smartfarm/<topic_id>")
    def content_smartfarm_detail(topic_id: str):
        topic = SMARTFARM_BY_ID.get(topic_id)
        if not topic:
            return _json_error("해당 스마트팜 주제를 찾을 수 없어요.", 404, "not_found")
        return jsonify({"ok": True, "item": topic, "disclaimer": DISCLAIMER})

    @app.get("/api/content/machinery")
    def content_machinery():
        items = [
            {k: m[k] for k in ("id", "icon", "name", "summary")}
            for m in MACHINERY
        ]
        return jsonify({"ok": True, "items": items, "count": len(items), "disclaimer": DISCLAIMER})

    @app.get("/api/content/machinery/<machine_id>")
    def content_machinery_detail(machine_id: str):
        machine = MACHINERY_BY_ID.get(machine_id)
        if not machine:
            return _json_error("해당 농기계를 찾을 수 없어요.", 404, "not_found")
        return jsonify({"ok": True, "item": machine, "disclaimer": DISCLAIMER})

    @app.get("/api/content/glossary")
    def content_glossary():
        q = request.args.get("q", "").strip()
        items = find_glossary(q or None)
        return jsonify({"ok": True, "items": items, "count": len(items), "query": q})

    @app.get("/api/content/search")
    def content_search():
        q = request.args.get("q", "").strip()
        return jsonify({"ok": True, "items": search_content(q), "query": q})

    # ----------------------------- 계산 도구 (공개) -----------------------------
    @app.post("/api/tools/calc")
    def tools_calc():
        data = request.get_json(silent=True) or {}
        kind = (data.get("kind") or "").strip()
        fn = CALC_FUNCS.get(kind)
        if fn is None:
            return _json_error("계산 종류를 찾을 수 없어요. area·pyeong·seeding·spacing·yield·unit 중에서 골라 주세요.", 400, "unknown_calc")
        try:
            result = fn(data)
        except CalcError as exc:
            return _json_error(str(exc), 400, "calc_invalid_input")
        result["kind"] = kind
        return jsonify({"ok": True, "kind": kind, "result": result})

    # ----------------------------- 업로드 -----------------------------
    @app.post("/api/uploads")
    @login_required
    def api_upload():
        user = current_user()
        if "image" not in request.files and "file" not in request.files:
            return _json_error("올릴 이미지 파일(image)이 없어요.", 400, "no_file")
        file_storage = request.files.get("image") or request.files.get("file")
        purpose = request.form.get("purpose", "chat")
        try:
            upload = validate_and_store_image(file_storage, user.id, purpose)
        except CalcError as exc:
            return _json_error(str(exc), 400, "invalid_image")
        return jsonify({"ok": True, "upload": upload.to_dict()}), 201

    @app.delete("/api/uploads/<int:upload_id>")
    @login_required
    def api_upload_delete(upload_id: int):
        user = current_user()
        upload = UploadedImage.query.filter_by(id=upload_id, user_id=user.id).first()
        if not upload:
            return _json_error("해당 이미지를 찾을 수 없어요.", 404, "not_found")
        # 이 이미지를 참조하는 메시지·분석 기록은 연결만 해제한다.
        Message.query.filter_by(upload_id=upload.id).update({"upload_id": None})
        PhotoAnalysis.query.filter_by(upload_id=upload.id).update({"upload_id": None})
        path = Path(app_config()["UPLOAD_FOLDER"]) / upload.stored_name
        try:
            if path.exists():
                path.unlink()
        except OSError:
            pass
        db.session.delete(upload)
        db.session.commit()
        return jsonify({"ok": True})

    @app.get("/uploads/<path:filename>")
    def serve_upload(filename: str):
        user = current_user()
        if user is None:
            return _json_error("로그인이 필요합니다.", 401, "login_required")
        # 다른 회원의 폴더 접근 차단
        parts = Path(filename).parts
        if not parts or parts[0] != str(user.id) or ".." in parts:
            return _json_error("이미지를 볼 권한이 없어요.", 403, "forbidden")
        return send_from_directory(app_config()["UPLOAD_FOLDER"], filename)

    # ----------------------------- AI 채팅 -----------------------------
    def _own_conversation(conv_id: int) -> Conversation | None:
        user = current_user()
        return Conversation.query.filter_by(id=conv_id, user_id=user.id).first()

    @app.get("/api/chat/conversations")
    @login_required
    def chat_list():
        user = current_user()
        rows = (
            Conversation.query.filter_by(user_id=user.id)
            .order_by(Conversation.updated_at.desc(), Conversation.id.desc())
            .all()
        )
        items = []
        for c in rows:
            d = c.to_dict()
            d["messageCount"] = Message.query.filter_by(conversation_id=c.id).count()
            items.append(d)
        return jsonify({"ok": True, "items": items})

    @app.post("/api/chat/conversations")
    @login_required
    def chat_create():
        user = current_user()
        data = request.get_json(silent=True) or {}
        title = (data.get("title") or "").strip()[:200] or "새 대화"
        conv = Conversation(user_id=user.id, title=title)
        db.session.add(conv)
        db.session.commit()
        return jsonify({"ok": True, "conversation": conv.to_dict(with_messages=True)}), 201

    @app.get("/api/chat/conversations/<int:conv_id>")
    @login_required
    def chat_detail(conv_id: int):
        conv = _own_conversation(conv_id)
        if not conv:
            return _json_error("대화를 찾을 수 없어요.", 404, "not_found")
        return jsonify({"ok": True, "conversation": conv.to_dict(with_messages=True)})

    @app.delete("/api/chat/conversations/<int:conv_id>")
    @login_required
    def chat_delete(conv_id: int):
        conv = _own_conversation(conv_id)
        if not conv:
            return _json_error("대화를 찾을 수 없어요.", 404, "not_found")
        db.session.delete(conv)
        db.session.commit()
        return jsonify({"ok": True})

    def _call_ai_for_conversation(conv: Conversation, image_bytes: bytes | None, image_mime: str | None):
        history = [{"role": m.role, "content": m.content} for m in conv.messages]
        result = ai_service.chat(app_config(), history, image_bytes=image_bytes, image_mime=image_mime)
        assistant = Message(
            conversation_id=conv.id,
            role="assistant",
            content=result["text"],
            model=f"{result['provider']}:{result['model']}"[:80],
        )
        db.session.add(assistant)
        conv.updated_at = utcnow()
        db.session.commit()
        return assistant, result

    @app.post("/api/chat/conversations/<int:conv_id>/messages")
    @login_required
    def chat_send(conv_id: int):
        user = current_user()
        conv = _own_conversation(conv_id)
        if not conv:
            return _json_error("대화를 찾을 수 없어요.", 404, "not_found")
        data = request.get_json(silent=True) or {}
        content = str(data.get("content") or "").strip()
        upload_id = data.get("upload_id")

        if upload_id not in (None, "", 0):
            try:
                upload_id = int(upload_id)
            except (TypeError, ValueError):
                return _json_error("첨부 이미지 정보가 올바르지 않아요.", 400, "invalid_upload")
            upload = UploadedImage.query.filter_by(id=upload_id, user_id=user.id).first()
            if not upload:
                return _json_error("첨부한 이미지를 찾을 수 없어요. 다시 올려 주세요.", 400, "invalid_upload")
        else:
            upload = None

        if not content and upload is None:
            return _json_error("질문을 입력해 주세요.", 400, "empty_message")
        if len(content) > MESSAGE_MAX_CHARS:
            return _json_error(f"질문은 {MESSAGE_MAX_CHARS}자 이하로 입력해 주세요.", 400, "too_long")

        user_msg = Message(conversation_id=conv.id, role="user", content=content, upload_id=upload.id if upload else None)
        db.session.add(user_msg)
        if conv.title in ("새 대화", "") and content:
            conv.title = (content[:40] + ("…" if len(content) > 40 else ""))
        conv.updated_at = utcnow()
        db.session.commit()

        image_bytes = image_mime = None
        if upload is not None:
            p = Path(app_config()["UPLOAD_FOLDER"]) / upload.stored_name
            if p.exists():
                image_bytes = p.read_bytes()
                image_mime = upload.mime

        try:
            assistant, result = _call_ai_for_conversation(conv, image_bytes, image_mime)
        except ai_service.AINotConfiguredError as exc:
            return _json_error(exc.user_message, 503, "ai_not_configured", userMessage=user_msg.to_dict(), conversationId=conv.id)
        except ai_service.AIProviderError as exc:
            return _json_error(exc.user_message, 502, "ai_provider_error", userMessage=user_msg.to_dict(), conversationId=conv.id)

        return jsonify(
            {
                "ok": True,
                "userMessage": user_msg.to_dict(),
                "assistantMessage": assistant.to_dict(),
                "provider": result["provider"],
                "model": result["model"],
                "conversation": {"id": conv.id, "title": conv.title},
            }
        )

    @app.post("/api/chat/conversations/<int:conv_id>/regenerate")
    @login_required
    def chat_regenerate(conv_id: int):
        user = current_user()
        conv = _own_conversation(conv_id)
        if not conv:
            return _json_error("대화를 찾을 수 없어요.", 404, "not_found")
        msgs = conv.messages
        if not msgs:
            return _json_error("다시 생성할 답변이 없어요.", 400, "nothing_to_regenerate")
        if msgs[-1].role == "assistant":
            db.session.delete(msgs[-1])
            db.session.commit()
        msgs = Message.query.filter_by(conversation_id=conv.id).order_by(Message.id).all()
        if not msgs or msgs[-1].role != "user":
            return _json_error("다시 생성할 질문이 없어요. 먼저 질문을 보내 주세요.", 400, "nothing_to_regenerate")

        last_user = msgs[-1]
        image_bytes = image_mime = None
        if last_user.upload_id:
            upload = UploadedImage.query.filter_by(id=last_user.upload_id, user_id=user.id).first()
            if upload:
                p = Path(app_config()["UPLOAD_FOLDER"]) / upload.stored_name
                if p.exists():
                    image_bytes = p.read_bytes()
                    image_mime = upload.mime

        try:
            assistant, result = _call_ai_for_conversation(conv, image_bytes, image_mime)
        except ai_service.AINotConfiguredError as exc:
            return _json_error(exc.user_message, 503, "ai_not_configured")
        except ai_service.AIProviderError as exc:
            return _json_error(exc.user_message, 502, "ai_provider_error")

        return jsonify(
            {
                "ok": True,
                "assistantMessage": assistant.to_dict(),
                "provider": result["provider"],
                "model": result["model"],
            }
        )

    # ----------------------------- 작물 사진 AI 분석 -----------------------------
    @app.post("/api/photo/analyze")
    @login_required
    def photo_analyze():
        user = current_user()
        upload_id = request.form.get("upload_id") or (request.get_json(silent=True) or {}).get("upload_id")
        if not upload_id:
            return _json_error("분석할 사진을 먼저 올려 주세요.", 400, "no_upload")
        try:
            upload_id = int(upload_id)
        except (TypeError, ValueError):
            return _json_error("사진 정보가 올바르지 않아요.", 400, "invalid_upload")
        upload = UploadedImage.query.filter_by(id=upload_id, user_id=user.id).first()
        if not upload:
            return _json_error("올린 사진을 찾을 수 없어요. 다시 올려 주세요.", 400, "invalid_upload")

        question = (request.form.get("question") or "").strip()[:500]
        crop_hint = (request.form.get("crop_hint") or "").strip()[:60]

        path = Path(app_config()["UPLOAD_FOLDER"]) / upload.stored_name
        if not path.exists():
            return _json_error("저장된 사진 파일을 찾을 수 없어요. 다시 올려 주세요.", 400, "file_missing")

        try:
            result = ai_service.analyze_crop_photo(
                app_config(), path.read_bytes(), upload.mime, question=question or None, crop_hint=crop_hint or None
            )
        except ai_service.AINotConfiguredError as exc:
            return _json_error(
                exc.user_message,
                503,
                "ai_not_configured",
                upload=upload.to_dict(),
                checklist=[
                    "사진은 정상적으로 업로드·저장됐어요. AI 키를 연결하면 자동 분석을 받을 수 있어요.",
                    "윗면·아랫면 잎, 줄기, 열매를 가까이에서 밝은 곳에 찍어 다시 올려 보세요.",
                    "물 준 시기, 비료, 최근 날씨, 증상이 생긴 시기를 함께 적으면 전문가 상담에 도움이 돼요.",
                ],
            )
        except ai_service.AIProviderError as exc:
            return _json_error(exc.user_message, 502, "ai_provider_error", upload=upload.to_dict())

        record = PhotoAnalysis(
            user_id=user.id,
            upload_id=upload.id,
            question=question or None,
            result=result["text"],
            provider=result["provider"],
            model=result["model"][:80],
        )
        db.session.add(record)
        db.session.commit()
        return jsonify({"ok": True, "analysis": record.to_dict(), "disclaimer": DISCLAIMER})

    @app.get("/api/photo/history")
    @login_required
    def photo_history():
        user = current_user()
        rows = (
            PhotoAnalysis.query.filter_by(user_id=user.id)
            .order_by(PhotoAnalysis.created_at.desc(), PhotoAnalysis.id.desc())
            .limit(30)
            .all()
        )
        return jsonify({"ok": True, "items": [r.to_dict() for r in rows]})

    @app.delete("/api/photo/<int:analysis_id>")
    @login_required
    def photo_delete(analysis_id: int):
        user = current_user()
        record = PhotoAnalysis.query.filter_by(id=analysis_id, user_id=user.id).first()
        if not record:
            return _json_error("분석 기록을 찾을 수 없어요.", 404, "not_found")
        db.session.delete(record)
        db.session.commit()
        return jsonify({"ok": True})

    # ----------------------------- 즐겨찾기 -----------------------------
    @app.get("/api/favorites")
    @login_required
    def favorites_list():
        user = current_user()
        q = Favorite.query.filter_by(user_id=user.id).order_by(Favorite.created_at.desc(), Favorite.id.desc())
        item_type = request.args.get("type")
        if item_type:
            if item_type not in ("crop", "smartfarm", "machinery"):
                return _json_error("즐겨찾기 종류가 올바르지 않아요.", 400, "invalid_type")
            q = q.filter_by(item_type=item_type)
        return jsonify({"ok": True, "items": [f.to_dict() for f in q.all()]})

    @app.post("/api/favorites")
    @login_required
    def favorites_add():
        user = current_user()
        data = request.get_json(silent=True) or {}
        item_type = str(data.get("itemType") or "").strip()
        item_id = str(data.get("itemId") or "").strip()
        title = None
        if item_type == "crop" and item_id in CROPS_BY_ID:
            title = CROPS_BY_ID[item_id]["name"]
        elif item_type == "smartfarm" and item_id in SMARTFARM_BY_ID:
            title = SMARTFARM_BY_ID[item_id]["title"]
        elif item_type == "machinery" and item_id in MACHINERY_BY_ID:
            title = MACHINERY_BY_ID[item_id]["name"]
        else:
            return _json_error("즐겨찾기에 추가할 수 있는 항목이 아니에요.", 400, "invalid_item")

        existing = Favorite.query.filter_by(user_id=user.id, item_type=item_type, item_id=item_id).first()
        if existing:
            return jsonify({"ok": True, "favorite": existing.to_dict(), "already": True})
        fav = Favorite(user_id=user.id, item_type=item_type, item_id=item_id, title=title)
        db.session.add(fav)
        try:
            db.session.commit()
        except SQLAlchemyError:
            db.session.rollback()
            existing = Favorite.query.filter_by(user_id=user.id, item_type=item_type, item_id=item_id).first()
            if existing:
                return jsonify({"ok": True, "favorite": existing.to_dict(), "already": True})
            raise
        return jsonify({"ok": True, "favorite": fav.to_dict()}), 201

    @app.delete("/api/favorites/<int:fav_id>")
    @login_required
    def favorites_delete(fav_id: int):
        user = current_user()
        fav = Favorite.query.filter_by(id=fav_id, user_id=user.id).first()
        if not fav:
            return _json_error("즐겨찾기를 찾을 수 없어요.", 404, "not_found")
        db.session.delete(fav)
        db.session.commit()
        return jsonify({"ok": True})

    # ----------------------------- 영농 일정표 -----------------------------
    def _parse_date(value: str) -> date:
        try:
            return datetime.strptime(str(value).strip(), "%Y-%m-%d").date()
        except (TypeError, ValueError):
            raise CalcError("날짜는 YYYY-MM-DD 형식으로 입력해 주세요. (예: 2027-05-10)")

    @app.get("/api/schedules")
    @login_required
    def schedules_list():
        user = current_user()
        rows = Schedule.query.filter_by(user_id=user.id).order_by(Schedule.date.asc(), Schedule.id.asc()).all()
        return jsonify({"ok": True, "items": [s.to_dict() for s in rows]})

    @app.post("/api/schedules")
    @login_required
    def schedules_create():
        user = current_user()
        data = request.get_json(silent=True) or {}
        title = str(data.get("title") or "").strip()
        if not title:
            return _json_error("일정 제목을 입력해 주세요.", 400, "invalid_input")
        if len(title) > 200:
            return _json_error("일정 제목은 200자 이하로 입력해 주세요.", 400, "invalid_input")
        try:
            d = _parse_date(data.get("date"))
        except CalcError as exc:
            return _json_error(str(exc), 400, "invalid_input")
        sched = Schedule(
            user_id=user.id,
            title=title,
            crop=str(data.get("crop") or "").strip()[:80] or None,
            region=str(data.get("region") or "").strip()[:80] or None,
            date=d,
            memo=str(data.get("memo") or "").strip()[:1000] or None,
            done=bool(data.get("done", False)),
        )
        db.session.add(sched)
        db.session.commit()
        return jsonify({"ok": True, "schedule": sched.to_dict()}), 201

    @app.put("/api/schedules/<int:sched_id>")
    @login_required
    def schedules_update(sched_id: int):
        user = current_user()
        sched = Schedule.query.filter_by(id=sched_id, user_id=user.id).first()
        if not sched:
            return _json_error("일정을 찾을 수 없어요.", 404, "not_found")
        data = request.get_json(silent=True) or {}
        if "title" in data:
            title = str(data.get("title") or "").strip()
            if not title:
                return _json_error("일정 제목을 입력해 주세요.", 400, "invalid_input")
            sched.title = title[:200]
        if "date" in data:
            try:
                sched.date = _parse_date(data.get("date"))
            except CalcError as exc:
                return _json_error(str(exc), 400, "invalid_input")
        if "crop" in data:
            sched.crop = str(data.get("crop") or "").strip()[:80] or None
        if "region" in data:
            sched.region = str(data.get("region") or "").strip()[:80] or None
        if "memo" in data:
            sched.memo = str(data.get("memo") or "").strip()[:1000] or None
        if "done" in data:
            sched.done = bool(data.get("done"))
        db.session.commit()
        return jsonify({"ok": True, "schedule": sched.to_dict()})

    @app.delete("/api/schedules/<int:sched_id>")
    @login_required
    def schedules_delete(sched_id: int):
        user = current_user()
        sched = Schedule.query.filter_by(id=sched_id, user_id=user.id).first()
        if not sched:
            return _json_error("일정을 찾을 수 없어요.", 404, "not_found")
        db.session.delete(sched)
        db.session.commit()
        return jsonify({"ok": True})

    # ----------------------------- 마이페이지 / 계정 -----------------------------
    @app.get("/api/me")
    @login_required
    def api_me():
        user = current_user()
        stats = {
            "conversations": Conversation.query.filter_by(user_id=user.id).count(),
            "messages": db.session.query(func.count(Message.id))
            .join(Conversation, Message.conversation_id == Conversation.id)
            .filter(Conversation.user_id == user.id)
            .scalar()
            or 0,
            "favorites": Favorite.query.filter_by(user_id=user.id).count(),
            "schedules": Schedule.query.filter_by(user_id=user.id).count(),
            "photoAnalyses": PhotoAnalysis.query.filter_by(user_id=user.id).count(),
        }
        return jsonify({"ok": True, "user": user.to_dict(), "stats": stats})

    @app.post("/api/logout")
    @login_required
    def api_logout():
        session.clear()
        return jsonify({"ok": True})

    @app.delete("/api/account")
    @login_required
    def api_account_delete():
        user = current_user()
        uid = user.id
        # 업로드 파일 삭제
        user_dir = Path(app_config()["UPLOAD_FOLDER"]) / str(uid)
        if user_dir.exists():
            shutil.rmtree(user_dir, ignore_errors=True)
        db.session.delete(user)  # 대화·메시지·즐겨찾기·일정·업로드·사진분석 cascade 삭제
        db.session.commit()
        session.clear()
        return jsonify({"ok": True, "message": "회원 탈퇴가 완료됐어요. 그동안 고딩 농부를 이용해 주셔서 감사해요."})


# ---------------------------------------------------------------------------
# 에러 핸들러
# ---------------------------------------------------------------------------
def register_error_handlers(app: Flask) -> None:
    @app.errorhandler(RequestEntityTooLarge)
    def too_large(_exc):
        mb = app_config().get("MAX_UPLOAD_MB", 8)
        msg = f"요청이 너무 커요. 이미지는 {mb}MB 이하로 올려 주세요."
        if _wants_json():
            return _json_error(msg, 413, "too_large")
        return msg, 413

    @app.errorhandler(404)
    def not_found(_exc):
        if _wants_json():
            return _json_error("요청한 주소를 찾을 수 없어요.", 404, "not_found")
        return redirect(url_for("index"))

    @app.errorhandler(405)
    def method_not_allowed(_exc):
        if _wants_json():
            return _json_error("허용되지 않는 요청 방식이에요.", 405, "method_not_allowed")
        return redirect(url_for("index"))

    @app.errorhandler(500)
    def server_error(exc):  # pragma: no cover
        db.session.rollback()
        app.logger.exception("서버 내부 오류: %s", exc)
        if _wants_json():
            return _json_error("서버에서 문제가 생겼어요. 잠시 후 다시 시도해 주세요.", 500, "server_error")
        return "서버 오류가 발생했어요.", 500


# gunicorn app:app / flask run 용 진입점
app = create_app()


if __name__ == "__main__":
    port = int(os.getenv("PORT", "5000"))
    debug = bool(app.config.get("DEBUG"))
    app.run(host="0.0.0.0", port=port, debug=debug)

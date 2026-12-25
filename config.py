"""환경변수 기반 설정 (config.py).

모든 비밀키는 서버 환경변수(.env 또는 배포 플랫폼 Environment)로만 읽는다.
브라우저로는 절대 내려보내지 않는다.
"""
from __future__ import annotations

import os
import secrets
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")


def _as_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on", "y"}


def _normalize_database_url(url: str | None) -> str:
    """Render/Heroku가 주는 postgres:// 형식을 SQLAlchemy 2.x용 postgresql://로 바꾼다."""
    if not url:
        db_path = (BASE_DIR / "instance" / "goding_farmer.db").as_posix()
        return f"sqlite:///{db_path}"
    url = url.strip()
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    if url.startswith("postgresql://") and "+psycopg2" not in url:
        url = "postgresql+psycopg2://" + url[len("postgresql://"):]
    return url


# config.py 안에서 매번 읽지 않고, create_app() 시점의 환경변수를 반영한다.
def build_config(overrides: dict | None = None) -> dict:
    debug = _as_bool(os.getenv("FLASK_DEBUG"), False)
    base_url = (os.getenv("BASE_URL") or "").strip().rstrip("/")

    secret_key = (os.getenv("SECRET_KEY") or "").strip()
    if not secret_key:
        # 개발 편의용 임시 키. 운영(DEBUG=0)에서는 서버 시작 시 경고를 남긴다.
        secret_key = "dev-only-" + secrets.token_hex(32)

    upload_dir = os.getenv("UPLOAD_FOLDER") or str(BASE_DIR / "uploads")
    session_dir = os.getenv("SESSION_FILE_DIR") or str(BASE_DIR / "flask_session")
    max_upload_mb = float(os.getenv("MAX_UPLOAD_MB", "8"))

    secure_cookie = _as_bool(os.getenv("SESSION_COOKIE_SECURE"), not debug and base_url.startswith("https://"))

    cfg = {
        # --- Flask core ---
        "DEBUG": debug,
        "TESTING": False,
        "SECRET_KEY": secret_key,
        "SECRET_KEY_GENERATED": not bool((os.getenv("SECRET_KEY") or "").strip()),
        "PREFERRED_URL_SCHEME": "https" if base_url.startswith("https://") else "http",
        "MAX_CONTENT_LENGTH": int(max_upload_mb * 1024 * 1024) + 512 * 1024,
        "MAX_UPLOAD_BYTES": int(max_upload_mb * 1024 * 1024),
        "MAX_UPLOAD_MB": max_upload_mb,
        "JSON_AS_ASCII": False,
        "BASE_URL": base_url,
        "APP_NAME": "고딩 농부 (GODING FARMER)",

        # --- DB ---
        "SQLALCHEMY_DATABASE_URI": _normalize_database_url(os.getenv("DATABASE_URL")),
        "SQLALCHEMY_TRACK_MODIFICATIONS": False,
        "SQLALCHEMY_ENGINE_OPTIONS": {"pool_pre_ping": True},
        "DB_IS_SQLITE": not bool(os.getenv("DATABASE_URL")),

        # --- 업로드 / 세션 저장소 ---
        "UPLOAD_FOLDER": upload_dir,
        "SESSION_TYPE": "filesystem",
        "SESSION_FILE_DIR": session_dir,
        "SESSION_PERMANENT": True,
        "SESSION_USE_SIGNER": True,
        "SESSION_KEY_PREFIX": "goding:",
        "PERMANENT_SESSION_LIFETIME": timedelta(days=14),
        "SESSION_COOKIE_NAME": "goding_session",
        "SESSION_COOKIE_HTTPONLY": True,
        "SESSION_COOKIE_SAMESITE": "Lax",
        "SESSION_COOKIE_SECURE": secure_cookie,
        # HTTPS 프록시(Render/Railway/Fly) 뒤에서도 redirect_uri가 https로 만들어지게 한다.
        "PROXY_FIX": True,

        # --- Google OAuth 2.0 / OpenID Connect ---
        "GOOGLE_CLIENT_ID": (os.getenv("GOOGLE_CLIENT_ID") or "").strip(),
        "GOOGLE_CLIENT_SECRET": (os.getenv("GOOGLE_CLIENT_SECRET") or "").strip(),
        "GOOGLE_REDIRECT_URI": (os.getenv("GOOGLE_REDIRECT_URI") or "").strip(),

        # --- Naver OAuth 2.0 ---
        "NAVER_CLIENT_ID": (os.getenv("NAVER_CLIENT_ID") or "").strip(),
        "NAVER_CLIENT_SECRET": (os.getenv("NAVER_CLIENT_SECRET") or "").strip(),
        "NAVER_REDIRECT_URI": (os.getenv("NAVER_REDIRECT_URI") or "").strip(),

        # --- AI ---
        "GEMINI_API_KEY": (os.getenv("GEMINI_API_KEY") or "").strip(),
        "GEMINI_MODEL": (os.getenv("GEMINI_MODEL") or "gemini-2.5-flash").strip(),
        "GEMINI_VISION_MODEL": (os.getenv("GEMINI_VISION_MODEL") or os.getenv("GEMINI_MODEL") or "gemini-2.5-flash").strip(),
        "OPENAI_API_KEY": (os.getenv("OPENAI_API_KEY") or "").strip(),
        "OPENAI_MODEL": (os.getenv("OPENAI_MODEL") or "gpt-4o-mini").strip(),
        "OPENAI_BASE_URL": (os.getenv("OPENAI_BASE_URL") or "https://api.openai.com/v1").strip().rstrip("/"),
        "AI_PROVIDER": (os.getenv("AI_PROVIDER") or "auto").strip().lower(),
        "AI_TIMEOUT_SECONDS": int(os.getenv("AI_TIMEOUT_SECONDS", "60")),
        "AI_MAX_OUTPUT_TOKENS": int(os.getenv("AI_MAX_OUTPUT_TOKENS", "1400")),
    }

    if overrides:
        cfg.update(overrides)
    return cfg


def google_redirect_uri(cfg: dict, url_root: str) -> str:
    if cfg.get("GOOGLE_REDIRECT_URI"):
        return cfg["GOOGLE_REDIRECT_URI"]
    base = cfg.get("BASE_URL") or url_root.rstrip("/")
    return f"{base}/auth/google/callback"


def naver_redirect_uri(cfg: dict, url_root: str) -> str:
    if cfg.get("NAVER_REDIRECT_URI"):
        return cfg["NAVER_REDIRECT_URI"]
    base = cfg.get("BASE_URL") or url_root.rstrip("/")
    return f"{base}/auth/naver/callback"

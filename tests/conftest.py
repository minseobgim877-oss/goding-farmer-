"""pytest 공통 픽스처 — 임시 SQLite DB·업로드/세션 폴더로 격리된 앱을 만든다."""
from __future__ import annotations

import io
import sys
from pathlib import Path

import pytest

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from app import create_app  # noqa: E402
from models import db, User  # noqa: E402


def make_test_config(tmp_path: Path) -> dict:
    return {
        "TESTING": True,
        "DEBUG": False,
        "SECRET_KEY": "test-secret-key-for-pytest-only",
        "SQLALCHEMY_DATABASE_URI": f"sqlite:///{(tmp_path / 'test.db').as_posix()}",
        "DB_IS_SQLITE": True,
        "UPLOAD_FOLDER": str(tmp_path / "uploads"),
        "SESSION_FILE_DIR": str(tmp_path / "sessions"),
        "SESSION_COOKIE_SECURE": False,
        "BASE_URL": "",
        "PROXY_FIX": False,
        "MAX_UPLOAD_MB": 0.5,
        "MAX_UPLOAD_BYTES": 300 * 1024,
        "GEMINI_API_KEY": "",
        "GEMINI_MODEL": "gemini-2.5-flash",
        "GEMINI_VISION_MODEL": "gemini-2.5-flash",
        "OPENAI_API_KEY": "",
        "OPENAI_MODEL": "gpt-4o-mini",
        "AI_PROVIDER": "auto",
        "GOOGLE_CLIENT_ID": "test-google-client-id.apps.googleusercontent.com",
        "GOOGLE_CLIENT_SECRET": "test-google-secret-DO-NOT-EXPOSE",
        "GOOGLE_REDIRECT_URI": "",
        "NAVER_CLIENT_ID": "test-naver-client-id",
        "NAVER_CLIENT_SECRET": "test-naver-secret-DO-NOT-EXPOSE",
        "NAVER_REDIRECT_URI": "",
    }


@pytest.fixture()
def app(tmp_path):
    application = create_app(make_test_config(tmp_path))
    yield application
    with application.app_context():
        db.session.remove()


@pytest.fixture()
def client(app):
    return app.test_client()


def get_csrf(client) -> str:
    client.get("/")
    with client.session_transaction() as s:
        return s["csrf_token"]


def csrf_headers(client) -> dict:
    return {"X-CSRF-Token": get_csrf(client)}


def create_user(app, provider="google", provider_user_id="g-001", name="테스트 농부", email="farmer@example.com") -> int:
    with app.app_context():
        user = User.query.filter_by(provider=provider, provider_user_id=provider_user_id).first()
        if user is None:
            user = User(provider=provider, provider_user_id=provider_user_id, name=name, email=email)
            db.session.add(user)
            db.session.commit()
        return user.id


def login_as(client, user_id: int, csrf: str = "test-csrf-token") -> dict:
    with client.session_transaction() as s:
        s["user_id"] = user_id
        s["csrf_token"] = csrf
        s.permanent = True
    return {"X-CSRF-Token": csrf}


def png_bytes(width=64, height=64, color=(40, 120, 60)) -> bytes:
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (width, height), color).save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture()
def png():
    return png_bytes()

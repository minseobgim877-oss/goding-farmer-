#!/usr/bin/env python3
"""고딩 농부 스모크 테스트 (pytest 없이 실행).

실행:
    python scripts/smoke_test.py

임시 SQLite DB와 임시 업로드/세션 폴더로 앱을 띄워 실제 요청을 보내고 결과를 검사한다.
외부 OAuth/AI 서버에는 접속하지 않으며, 키가 없다는 전제로 503/오리엔테이션 URL만 검증한다.
"""
from __future__ import annotations

import io
import os
import re
import sys
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urlparse

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))

from app import create_app  # noqa: E402
from models import Message, db  # noqa: E402

PASS = 0
FAIL = 0


def check(name: str, cond: bool, detail: str = "") -> None:
    global PASS, FAIL
    if cond:
        PASS += 1
        print(f"  ✅ {name}")
    else:
        FAIL += 1
        print(f"  ❌ {name} {('- ' + detail) if detail else ''}")


def make_png() -> bytes:
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (96, 96), (60, 140, 70)).save(buf, format="PNG")
    return buf.getvalue()


def main() -> int:
    tmp = tempfile.mkdtemp(prefix="goding_smoke_")
    cfg = {
        "TESTING": True,
        "DEBUG": False,
        "SECRET_KEY": "smoke-test-secret",
        "SQLALCHEMY_DATABASE_URI": f"sqlite:///{(Path(tmp) / 'smoke.db').as_posix()}",
        "UPLOAD_FOLDER": str(Path(tmp) / "uploads"),
        "SESSION_FILE_DIR": str(Path(tmp) / "sessions"),
        "SESSION_COOKIE_SECURE": False,
        "BASE_URL": "",
        "PROXY_FIX": False,
        "GEMINI_API_KEY": "",
        "OPENAI_API_KEY": "",
        "GOOGLE_CLIENT_ID": "smoke-google-client",
        "GOOGLE_CLIENT_SECRET": "smoke-google-secret",
        "NAVER_CLIENT_ID": "smoke-naver-client",
        "NAVER_CLIENT_SECRET": "smoke-naver-secret",
        "GOOGLE_REDIRECT_URI": "",
        "NAVER_REDIRECT_URI": "",
    }
    app = create_app(cfg)
    client = app.test_client()

    print("1) 앱·DB·헬스체크")
    res = client.get("/api/health")
    h = res.get_json()
    check("GET /api/health 200", res.status_code == 200 and h["ok"] is True and h["db"] == "ok")
    check("AI 키 미설정 상태 표시", h["ai"]["configured"] is False and "API 키 연결 필요" in h["ai"]["message"])

    print("2) 로그인 화면")
    html = client.get("/").get_data(as_text=True)
    plain = re.sub(r"<br\s*/?>", " ", html)
    check("환영 문구 표시", "안녕! 나는 고딩 농부야!" in plain and "농업에 대해 궁금한 게 있다면 나에게 물어봐!" in plain)
    check("로그인 버튼 정확히 2개(Google·네이버)", len(re.findall(r'class="btn-oauth btn-', html)) == 2)
    check("비밀키가 HTML에 없음", "smoke-google-secret" not in html and "smoke-naver-secret" not in html)

    with client.session_transaction() as s:
        token = s["csrf_token"]
    hdr = {"X-CSRF-Token": token}

    print("3) 비로그인 차단·CSRF")
    check("GET /api/me 비로그인 401", client.get("/api/me", headers=hdr).status_code == 401)
    check("POST /api/chat/conversations 비로그인 401", client.post("/api/chat/conversations", json={}, headers=hdr).status_code == 401)
    check("CSRF 토큰 없음 403", client.post("/api/tools/calc", json={"kind": "area", "width": 2, "height": 3}).status_code == 403)

    print("4) 콘텐츠·계산")
    check("작물 13종", client.get("/api/content/crops").get_json()["count"] == 13)
    check("스마트팜 11개 영역", client.get("/api/content/smartfarm").get_json()["count"] == 11)
    check("농기계 10종", client.get("/api/content/machinery").get_json()["count"] == 10)
    r = client.post("/api/tools/calc", json={"kind": "area", "shape": "rectangle", "width": 50, "height": 30}, headers=hdr).get_json()
    check("면적 계산 50×30=1500㎡", r["result"]["values"][0]["value"] == 1500)
    r = client.post("/api/tools/calc", json={"kind": "pyeong", "direction": "pyeong_to_m2", "value": 1}, headers=hdr).get_json()
    check("1평=3.3058㎡", r["result"]["values"][1]["value"] == 3.3058)

    print("5) OAuth redirect URL·state")
    res = client.get("/auth/google")
    loc = res.headers.get("Location", "")
    qs = parse_qs(urlparse(loc).query)
    check("Google authorize로 302", res.status_code == 302 and loc.startswith("https://accounts.google.com/o/oauth2/v2/auth?"))
    check("Google redirect_uri·state·scope 포함", qs.get("redirect_uri", [""])[0].endswith("/auth/google/callback") and bool(qs.get("state")) and "email" in qs.get("scope", [""])[0])
    res = client.get("/auth/naver")
    loc = res.headers.get("Location", "")
    check("Naver authorize로 302", res.status_code == 302 and loc.startswith("https://nid.naver.com/oauth2.0/authorize?"))
    res = client.get("/auth/google/callback?code=x&state=tampered")
    check("state 불일치 차단", res.status_code == 302)

    print("6) 로그인 사용자 흐름 (DB 사용자 직접 생성)")
    from models import User

    with app.app_context():
        u = User(provider="google", provider_user_id="smoke-user-1", name="스모크 농부", email="smoke@example.com")
        db.session.add(u)
        db.session.commit()
        uid = u.id
    with client.session_transaction() as s:
        s["user_id"] = uid
        s["csrf_token"] = "smoke-csrf"
        s.permanent = True
    hdr = {"X-CSRF-Token": "smoke-csrf"}
    check("GET /api/me 200", client.get("/api/me", headers=hdr).status_code == 200)

    conv = client.post("/api/chat/conversations", json={"title": "새 대화"}, headers=hdr).get_json()["conversation"]
    res = client.post(f"/api/chat/conversations/{conv['id']}/messages", json={"content": "고추 탄저병 예방법?"}, headers=hdr)
    j = res.get_json()
    check("AI 키 없음 → 503 + 'API 키 연결 필요'", res.status_code == 503 and j["code"] == "ai_not_configured" and "API 키 연결 필요" in j["error"])
    with app.app_context():
        roles = [m.role for m in Message.query.filter_by(conversation_id=conv["id"]).all()]
    check("가짜 AI 답변을 저장하지 않음", roles == ["user"])

    res = client.post("/api/uploads", data={"image": (io.BytesIO(make_png()), "leaf.png"), "purpose": "photo"},
                      headers=hdr, content_type="multipart/form-data")
    check("이미지 업로드 201", res.status_code == 201)
    up = res.get_json().get("upload", {})
    check("업로드 이미지 본인만 조회", client.get(up.get("url", ""), headers=hdr).status_code == 200)
    res = client.post("/api/uploads", data={"image": (io.BytesIO(b"not an image"), "fake.png")},
                      headers=hdr, content_type="multipart/form-data")
    check("위장 파일 업로드 거부", res.status_code == 400)
    res = client.post("/api/photo/analyze", data={"upload_id": str(up.get("id"))}, headers=hdr)
    check("사진 분석 키 없음 → 503", res.status_code == 503 and res.get_json()["code"] == "ai_not_configured")

    res = client.post("/api/schedules", json={"title": "모내기", "date": "2027-05-25"}, headers=hdr)
    check("영농 일정 추가 201", res.status_code == 201)
    sid = res.get_json()["schedule"]["id"]
    check("영농 일정 완료 체크", client.put(f"/api/schedules/{sid}", json={"done": True}, headers=hdr).get_json()["schedule"]["done"] is True)
    res = client.post("/api/favorites", json={"itemType": "crop", "itemId": "rice"}, headers=hdr)
    check("즐겨찾기 추가", res.status_code == 201 and res.get_json()["favorite"]["title"] == "벼")

    check("계정 탈퇴 200", client.delete("/api/account", headers=hdr).status_code == 200)
    with app.app_context():
        check("탈퇴 후 연관 데이터 삭제", Message.query.count() == 0 and User.query.count() == 0)
    check("탈퇴 후 401", client.get("/api/me", headers=hdr).status_code == 401)

    print(f"\n결과: {PASS}개 통과, {FAIL}개 실패")
    return 1 if FAIL else 0


if __name__ == "__main__":
    raise SystemExit(main())

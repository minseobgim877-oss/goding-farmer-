"""고딩 농부 (GODING FARMER) — 백엔드 자동 테스트.

외부 실제 키 없이도 검증 가능한 모든 것을 실제로 검증한다:
- 앱 임포트·DB 초기화·헬스체크
- 로그인 화면(정확히 2개 버튼) / 비로그인 401 차단 / CSRF 403
- 콘텐츠 API (작물 13·스마트팜 11·농기계 10·용어 40)
- 계산 API 6종 실제 계산값
- OAuth redirect URL 생성·state 검증·콜백(모의 HTTP)·신규 가입/기존 로그인·취소 오류
- AI 서비스: 키 미설정 시 503 "API 키 연결 필요", 모의 Gemini/OpenAI 호출·에러 매핑
- 업로드 검증(이미지 정상/위장 파일/큰 파일) 및 프라이빗 서빙
- 채팅·재생성·기록/삭제, 즐겨찾기, 영농 일정 CRUD, 사진 분석 503/성공, 회원별 데이터 분리
- 로그아웃·계정 탈퇴(연관 데이터·파일 삭제)
"""
from __future__ import annotations

import io
import json
import re
from urllib.parse import parse_qs, urlparse

import pytest

import ai_service
import auth_oauth
from conftest import make_test_config, create_user, login_as, png_bytes, get_csrf
from models import (
    Conversation, Favorite, Message, PhotoAnalysis, Schedule, UploadedImage, User, db,
)


# ---------------------------------------------------------------------------
# 0. 기본 / 보안 헤더 / 로그인 화면
# ---------------------------------------------------------------------------
def test_health_and_db_init(client):
    res = client.get("/api/health")
    assert res.status_code == 200
    data = res.get_json()
    assert data["ok"] is True
    assert data["db"] == "ok"
    assert data["ai"]["configured"] is False
    assert data["ai"]["message"].startswith("API 키 연결 필요")
    assert data["oauth"]["google"]["configured"] is True
    assert data["oauth"]["naver"]["configured"] is True


def test_login_page_has_exact_greeting_and_only_two_buttons(client):
    res = client.get("/")
    assert res.status_code == 200
    html = res.get_data(as_text=True)
    # 환영 문구 (줄바꿈 <br> 허용)
    plain = re.sub(r"<br\s*/?>", " ", html)
    assert "안녕! 나는 고딩 농부야!" in plain
    assert "농업에 대해 궁금한 게 있다면 나에게 물어봐!" in plain
    # OAuth 버튼 정확히 2개
    assert len(re.findall(r'class="btn-oauth btn-', html)) == 2
    assert "Google 계정으로 로그인" in html
    assert "네이버 계정으로 로그인" in html
    login_section = html.split('id="login-view"')[1].split('id="app-view"')[0]
    assert "<button" not in login_section  # 로그인 화면에는 버튼(링크 외) 없음
    # 서버 비밀키가 HTML에 노출되지 않는다
    assert "test-google-secret-DO-NOT-EXPOSE" not in html
    assert "test-naver-secret-DO-NOT-EXPOSE" not in html
    # 탑재된 Three.js ES 모듈 참조 및 로컬 서빙
    assert client.get("/static/js/farmer3d.js").status_code == 200
    vendor = client.get("/static/vendor/three.module.min.js")
    assert vendor.status_code == 200
    assert len(vendor.get_data()) > 500_000


def test_security_headers(client):
    res = client.get("/")
    assert res.headers.get("X-Content-Type-Options") == "nosniff"
    assert res.headers.get("X-Frame-Options") == "DENY"
    assert "script-src 'self'" in res.headers.get("Content-Security-Policy", "")
    assert "frame-ancestors 'none'" in res.headers.get("Content-Security-Policy", "")


def test_anonymous_api_blocked_with_401(client):
    get_csrf(client)
    with client.session_transaction() as s:
        token = s["csrf_token"]
    h = {"X-CSRF-Token": token}

    for method, path in [
        ("get", "/api/me"),
        ("get", "/api/chat/conversations"),
        ("get", "/api/favorites"),
        ("get", "/api/schedules"),
        ("get", "/api/photo/history"),
        ("delete", "/api/account"),
    ]:
        res = getattr(client, method)(path, headers=h)
        assert res.status_code == 401, path
        assert res.get_json()["code"] == "login_required"

    # 쓰기 API도 401 (로그인 전)
    res = client.post("/api/chat/conversations", json={"title": "x"}, headers=h)
    assert res.status_code == 401
    res = client.post("/api/favorites", json={"itemType": "crop", "itemId": "rice"}, headers=h)
    assert res.status_code == 401
    res = client.post("/api/schedules", json={"title": "x", "date": "2027-01-01"}, headers=h)
    assert res.status_code == 401
    res = client.post("/api/logout", json={}, headers=h)
    assert res.status_code == 401
    res = client.post("/api/tools/calc", json={"kind": "area", "width": 1, "height": 1}, headers=h)
    # 계산 API는 공개지만 CSRF 토큰이 있으므로 정상 동작
    assert res.status_code == 200


def test_csrf_missing_or_wrong_is_403(client):
    # 토큰 없음
    res = client.post("/api/tools/calc", json={"kind": "area", "width": 1, "height": 1})
    assert res.status_code == 403
    assert res.get_json()["code"] == "csrf_failed"
    # 잘못된 토큰
    res = client.post("/api/tools/calc", json={"kind": "area", "width": 1, "height": 1}, headers={"X-CSRF-Token": "wrong"})
    assert res.status_code == 403
    # 올바른 토큰
    token = get_csrf(client)
    res = client.post("/api/tools/calc", json={"kind": "area", "width": 1, "height": 1}, headers={"X-CSRF-Token": token})
    assert res.status_code == 200


# ---------------------------------------------------------------------------
# 1. 콘텐츠 API
# ---------------------------------------------------------------------------
def test_content_counts_and_names(client):
    crops = client.get("/api/content/crops").get_json()
    assert crops["count"] == 13
    names = [c["name"] for c in crops["items"]]
    for n in ["벼", "옥수수", "고추", "토마토", "딸기", "상추", "감자", "고구마", "사과", "배", "포도", "오이", "파프리카"]:
        assert n in names

    sf = client.get("/api/content/smartfarm").get_json()
    assert sf["count"] == 11
    assert "실시간 센서" in sf["notice"]

    mach = client.get("/api/content/machinery").get_json()
    assert mach["count"] == 10
    mnames = [m["name"] for m in mach["items"]]
    for n in ["트랙터", "경운기", "관리기", "이앙기", "콤바인", "농업용 드론", "분무기", "파종기", "수확기", "농업용 운반차"]:
        assert n in mnames

    gl = client.get("/api/content/glossary").get_json()
    assert gl["count"] >= 25
    q = client.get("/api/content/glossary?q=윤작").get_json()
    assert q["count"] >= 1
    assert any("윤작" in g["term"] for g in q["items"])


def test_content_detail_full_fields(client):
    crop = client.get("/api/content/crops/apple").get_json()["item"]
    for key in ["overview", "environment", "growth_stages", "water", "nutrients", "pests", "harvest", "storage", "tips", "askExamples"]:
        assert crop.get(key), key
    assert len(crop["growth_stages"]) >= 4

    sf = client.get("/api/content/smartfarm/sensors").get_json()["item"]
    assert sf["reference"] and sf["caution"] and len(sf["keyPoints"]) >= 3
    # 가짜 실시간 수치 방지 문구 확인
    assert "실제 센서 데이터를 받지 않아요" in sf["reference"]

    mach = client.get("/api/content/machinery/drone").get_json()["item"]
    assert mach["purpose"] and mach["principle"] and mach["maintenance"] and mach["safety"]
    assert client.get("/api/content/crops/unknown").status_code == 404
    assert client.get("/api/content/machinery/unknown").status_code == 404


# ---------------------------------------------------------------------------
# 2. 계산 API
# ---------------------------------------------------------------------------
def _calc(client, token, payload):
    return client.post("/api/tools/calc", json=payload, headers={"X-CSRF-Token": token})


def _value(res_json, label, unit=None):
    for v in res_json["result"]["values"]:
        if v["label"] == label and (unit is None or v["unit"] == unit):
            return v["value"]
    raise AssertionError(f"label not found: {label}")


def test_calc_area_shapes(client):
    t = get_csrf(client)
    r = _calc(client, t, {"kind": "area", "shape": "rectangle", "width": 50, "height": 30})
    assert r.status_code == 200
    j = r.get_json()
    assert _value(j, "면적", "㎡") == 1500.0
    assert abs(_value(j, "평", "평") - 1500 / 3.305785) < 0.02
    assert _value(j, "아르(a)", "a") == 15.0

    r = _calc(client, t, {"kind": "area", "shape": "trapezoid", "top": 20, "bottom": 40, "height": 30})
    assert _value(r.get_json(), "면적", "㎡") == 900.0

    r = _calc(client, t, {"kind": "area", "shape": "circle", "diameter": 20})
    assert abs(_value(r.get_json(), "면적", "㎡") - 314.16) < 0.05

    bad = _calc(client, t, {"kind": "area", "shape": "rectangle", "width": "abc", "height": 10})
    assert bad.status_code == 400 and bad.get_json()["code"] == "calc_invalid_input"
    bad = _calc(client, t, {"kind": "area", "shape": "rectangle", "width": 0, "height": 10})
    assert bad.status_code == 400
    bad = _calc(client, t, {"kind": "nope"})
    assert bad.status_code == 400


def test_calc_pyeong_roundtrip(client):
    t = get_csrf(client)
    r = _calc(client, t, {"kind": "pyeong", "direction": "pyeong_to_m2", "value": 1}).get_json()
    assert _value(r, "제곱미터", "㎡") == 3.3058
    assert _value(r, "평", "평") == 1
    r = _calc(client, t, {"kind": "pyeong", "direction": "m2_to_pyeong", "value": 100}).get_json()
    assert abs(_value(r, "평", "평") - 30.2526) < 0.05


def test_calc_seeding_and_spacing(client):
    t = get_csrf(client)
    # 1,000㎡, 줄 0.6m × 포기 0.25m = 6,666.67주 → 발아 85%, 여유 10% → 8,627립 → 천립중 25g → 215.7g
    r = _calc(client, t, {
        "kind": "seeding", "mode": "spacing", "area_m2": 1000, "row_spacing_m": 0.6, "plant_spacing_m": 0.25,
        "germination_rate": 85, "thousand_grain_weight": 25, "extra_rate": 10,
    }).get_json()
    plants = _value(r, "심을 주수(포기 수)", "주")
    seeds = _value(r, "필요 종자 입수(발아율·여유분 반영)", "립")
    weight_g = _value(r, "필요 종자 무게", "g")
    assert plants == 6667
    assert seeds == 8627
    assert abs(weight_g - 215.7) < 0.5

    r = _calc(client, t, {"kind": "seeding", "mode": "rate", "area_m2": 1000, "rate_g_per_m2": 5}).get_json()
    assert _value(r, "필요 종자량", "kg") == 5.0

    r = _calc(client, t, {"kind": "spacing", "area_m2": 1000, "row_spacing_m": 0.6, "plant_spacing_m": 0.25}).get_json()
    assert _value(r, "총 심을 주수", "주") == 6666
    assert _value(r, "10a(1,000㎡)당 주수", "주/10a") == 6667
    assert _value(r, "포기당 차지 면적", "㎡") == 0.15


def test_calc_yield_and_unit(client):
    t = get_csrf(client)
    # 1,000㎡, 단수 500kg/10a, 손실 10% → 450kg, 가격 3,000원 → 1,350,000원
    r = _calc(client, t, {"kind": "yield", "area_m2": 1000, "yield_per_10a": 500, "loss_rate": 10, "price_per_kg": 3000}).get_json()
    assert _value(r, "손실 반영 예상 수확량", "kg") == 450.0
    assert _value(r, "톤(t)", "t") == 0.45
    assert _value(r, "예상 조수입(판매 수입)", "원") == 1350000

    r = _calc(client, t, {"kind": "unit", "category": "area", "value": 1, "from_unit": "ha", "to_unit": "pyeong"}).get_json()
    assert abs(_value(r, "평", "pyeong") - 3024.98) < 0.1
    r = _calc(client, t, {"kind": "unit", "category": "weight", "value": 1, "from_unit": "geun", "to_unit": "g"}).get_json()
    assert _value(r, "그램(g)", "g") == 600
    r = _calc(client, t, {"kind": "unit", "category": "volume", "value": 1, "from_unit": "mal", "to_unit": "l"}).get_json()
    assert _value(r, "리터(L)", "l") == 18
    bad = _calc(client, t, {"kind": "unit", "category": "area", "value": 1, "from_unit": "kg", "to_unit": "pyeong"})
    assert bad.status_code == 400


# ---------------------------------------------------------------------------
# 3. OAuth (모의 HTTP로 실제 코드 경로 검증)
# ---------------------------------------------------------------------------
class FakeResp:
    def __init__(self, status_code=200, json_data=None, text=""):
        self.status_code = status_code
        self._json = json_data
        self.text = text or (json.dumps(json_data) if json_data is not None else "")

    def json(self):
        if self._json is None:
            raise ValueError("no json")
        return self._json


def test_google_redirect_url_and_state(client):
    res = client.get("/auth/google")
    assert res.status_code == 302
    loc = res.headers["Location"]
    assert loc.startswith("https://accounts.google.com/o/oauth2/v2/auth?")
    qs = parse_qs(urlparse(loc).query)
    assert qs["client_id"] == ["test-google-client-id.apps.googleusercontent.com"]
    assert qs["redirect_uri"] == ["http://localhost/auth/google/callback"]
    assert qs["response_type"] == ["code"]
    assert "openid" in qs["scope"][0] and "email" in qs["scope"][0] and "profile" in qs["scope"][0]
    assert qs["state"][0]
    # 비밀키(secret)는 URL에 절대 나오면 안 된다
    assert "test-google-secret" not in loc
    with client.session_transaction() as s:
        saved = s["oauth_state"]
    assert saved["provider"] == "google"
    assert saved["value"] == qs["state"][0]


def test_naver_redirect_url(client):
    res = client.get("/auth/naver")
    assert res.status_code == 302
    loc = res.headers["Location"]
    assert loc.startswith("https://nid.naver.com/oauth2.0/authorize?")
    qs = parse_qs(urlparse(loc).query)
    assert qs["client_id"] == ["test-naver-client-id"]
    assert qs["redirect_uri"] == ["http://localhost/auth/naver/callback"]
    assert qs["response_type"] == ["code"]
    assert qs["state"][0]
    assert "test-naver-secret" not in loc


def test_oauth_not_configured_redirects_with_korean_message(tmp_path):
    from app import create_app

    cfg = make_test_config(tmp_path)
    cfg.update({"GOOGLE_CLIENT_ID": "", "GOOGLE_CLIENT_SECRET": "", "NAVER_CLIENT_ID": "", "NAVER_CLIENT_SECRET": ""})
    app = create_app(cfg)
    c = app.test_client()
    res = c.get("/auth/google")
    assert res.status_code == 302
    assert res.headers["Location"].endswith("/")
    html = c.get("/").get_data(as_text=True)
    assert "Google 로그인 설정이 아직 완료되지 않았어요" in html


def test_google_callback_creates_and_reuses_user(client, monkeypatch):
    calls = {"token": None, "info": None}

    def fake_post(url, data=None, headers=None, timeout=None):
        calls["token"] = (url, data)
        return FakeResp(200, {"access_token": "fake-access-token", "token_type": "Bearer", "expires_in": 3600})

    def fake_get(url, headers=None, timeout=None):
        calls["info"] = (url, headers)
        return FakeResp(200, {"sub": "google-uid-12345", "email": "minseob@example.com", "name": "김민섭", "picture": "https://example.com/p.png"})

    monkeypatch.setattr(auth_oauth.requests, "post", fake_post)
    monkeypatch.setattr(auth_oauth.requests, "get", fake_get)

    res = client.get("/auth/google")
    state = parse_qs(urlparse(res.headers["Location"]).query)["state"][0]
    cb = client.get(f"/auth/google/callback?code=fake-code&state={state}")
    assert cb.status_code == 302
    assert cb.headers["Location"].endswith("/#/home")

    # 토큰 교환 요청이 Google 공식 엔드포인트로 올바르게 갔는지
    assert calls["token"][0] == "https://oauth2.googleapis.com/token"
    assert calls["token"][1]["code"] == "fake-code"
    assert calls["token"][1]["client_secret"] == "test-google-secret-DO-NOT-EXPOSE"
    assert calls["token"][1]["grant_type"] == "authorization_code"
    assert calls["info"][0] == "https://openidconnect.googleapis.com/v1/userinfo"
    assert calls["info"][1]["Authorization"] == "Bearer fake-access-token"

    with client.session_transaction() as s:
        uid = s["user_id"]
        assert s.get("oauth_state") is None
        assert s.get("csrf_token")
    # 로그인 후 홈 화면에 사용자 정보 표시
    html = client.get("/").get_data(as_text=True)
    assert '"name": "김민섭"' in html or '"name":"김민섭"' in html

    # 두 번째 로그인: 같은 계정이면 회원이 늘지 않고 기존 계정으로 로그인
    res = client.get("/auth/google")
    state2 = parse_qs(urlparse(res.headers["Location"]).query)["state"][0]
    cb2 = client.get(f"/auth/google/callback?code=fake-code2&state={state2}")
    assert cb2.status_code == 302
    with client.app_context() if hasattr(client, "app_context") else client.application.app_context():
        users = User.query.filter_by(provider="google", provider_user_id="google-uid-12345").all()
        assert len(users) == 1
        assert users[0].id == uid
        assert len(User.query.all()) == 1


def test_naver_callback_creates_user(client, monkeypatch):
    def fake_post(url, data=None, headers=None, timeout=None):
        assert url == "https://nid.naver.com/oauth2.0/token"
        assert data["grant_type"] == "authorization_code"
        assert data["client_secret"] == "test-naver-secret-DO-NOT-EXPOSE"
        return FakeResp(200, {"access_token": "naver-token", "token_type": "bearer"})

    def fake_get(url, headers=None, timeout=None):
        assert url == "https://openapi.naver.com/v1/nid/me"
        assert headers["Authorization"] == "Bearer naver-token"
        return FakeResp(200, {"resultcode": "00", "message": "success", "result": {"id": "naver-id-999", "email": "naver@example.com", "name": "네이버농부", "nickname": "농부님"}})

    monkeypatch.setattr(auth_oauth.requests, "post", fake_post)
    monkeypatch.setattr(auth_oauth.requests, "get", fake_get)

    res = client.get("/auth/naver")
    qs = parse_qs(urlparse(res.headers["Location"]).query)
    state = qs["state"][0]
    cb = client.get(f"/auth/naver/callback?code=nv-code&state={state}")
    assert cb.status_code == 302
    assert cb.headers["Location"].endswith("/#/home")
    with client.application.app_context():
        u = User.query.filter_by(provider="naver", provider_user_id="naver-id-999").first()
        assert u is not None and u.nickname == "농부님"
    with client.session_transaction() as s:
        assert s["user_id"] == u.id


def test_oauth_cancel_and_state_mismatch_are_korean_messages(client, monkeypatch):
    # 사용자가 취소(error=access_denied)
    client.get("/auth/google")
    cb = client.get("/auth/google/callback?error=access_denied")
    assert cb.status_code == 302 and cb.headers["Location"].endswith("/")
    html = client.get("/").get_data(as_text=True)
    assert "로그인을 취소하셨어요" in html

    # state 불일치 (CSRF)
    called = {"n": 0}

    def fake_post(*a, **k):
        called["n"] += 1
        return FakeResp(200, {"access_token": "x"})

    monkeypatch.setattr(auth_oauth.requests, "post", fake_post)
    client.get("/auth/google")
    cb = client.get("/auth/google/callback?code=abc&state=wrong-state")
    assert cb.status_code == 302
    html = client.get("/").get_data(as_text=True)
    assert "로그인 요청이 만료됐거나 올바르지 않아요" in html
    assert called["n"] == 0  # state 검증 실패 시 토큰 교환을 아예 하지 않는다


def test_oauth_provider_error_maps_to_korean_message(monkeypatch):
    def fake_post(url, data=None, headers=None, timeout=None):
        return FakeResp(400, {"error": "invalid_grant", "error_description": "Malformed auth code."})

    monkeypatch.setattr(auth_oauth.requests, "post", fake_post)
    cfg = make_test_config(__import__("pathlib").Path("/tmp/nonexistent-goding"))
    with pytest.raises(auth_oauth.OAuthError) as exc:
        auth_oauth.fetch_profile(cfg, "google", "bad-code", "http://localhost/auth/google/callback")
    assert "Google 인증 정보를 확인하지 못했어요" in exc.value.user_message

    def fake_post_naver(url, data=None, headers=None, timeout=None):
        return FakeResp(200, {"error": "invalid_request", "error_description": "bad"})

    monkeypatch.setattr(auth_oauth.requests, "post", fake_post_naver)
    with pytest.raises(auth_oauth.OAuthError) as exc2:
        auth_oauth.fetch_profile(cfg, "naver", "bad-code", "http://localhost/auth/naver/callback", "st")
    assert "네이버 인증 정보를 확인하지 못했어요" in exc2.value.user_message


# ---------------------------------------------------------------------------
# 4. AI 서비스 (실제 호출은 모의 HTTP로 검증)
# ---------------------------------------------------------------------------
def test_ai_status_and_not_configured_errors(app, client, monkeypatch):
    with app.app_context():
        cfg = dict(app.config)
        assert ai_service.ai_status(cfg)["configured"] is False
        with pytest.raises(ai_service.AINotConfiguredError) as e1:
            ai_service.chat(cfg, [{"role": "user", "content": "안녕"}])
        assert "API 키 연결 필요" in e1.value.user_message
        with pytest.raises(ai_service.AINotConfiguredError):
            ai_service.analyze_crop_photo(cfg, b"\x89PNG\r\n\x1a\n", "image/png")

        # Gemini 키만 있으면 Gemini 선택, OpenAI만 있으면 OpenAI 선택
        cfg2 = dict(cfg, GEMINI_API_KEY="k", OPENAI_API_KEY="")
        assert ai_service.pick_provider(cfg2) == "gemini"
        cfg3 = dict(cfg, GEMINI_API_KEY="", OPENAI_API_KEY="k")
        assert ai_service.pick_provider(cfg3) == "openai"
        assert ai_service.ai_status(cfg3)["provider"] == "openai"


def test_gemini_request_shape_and_error_mapping(app, monkeypatch):
    captured = {}

    def fake_request(method, url, timeout=None, **kwargs):
        captured.update({"method": method, "url": url, "timeout": timeout, **kwargs})
        return FakeResp(200, {"candidates": [{"content": {"parts": [{"text": "고추 탄저병은 비 오기 전 예방이 중요해요."}]}, "finishReason": "STOP"}]})

    monkeypatch.setattr(ai_service.requests, "request", fake_request)
    with app.app_context():
        cfg = dict(app.config, GEMINI_API_KEY="test-gemini-key", GEMINI_MODEL="gemini-2.5-flash")
        out = ai_service.chat(cfg, [{"role": "user", "content": "고추 탄저병 예방법 알려줘"}], image_bytes=b"imgbytes", image_mime="image/jpeg")
        assert out["provider"] == "gemini" and "탄저병" in out["text"]
        assert captured["url"] == "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"
        assert captured["headers"]["x-goog-api-key"] == "test-gemini-key"
        assert "test-gemini-key" not in json.dumps(captured["json"])
        body = captured["json"]
        # 시스템 프롬프트에 농약·PLS 규정 우선 규칙이 들어 있다
        sys_text = body["system_instruction"]["parts"][0]["text"]
        assert "PLS" in sys_text and "표시사항" in sys_text
        assert "확인되지 않은 내용을 사실처럼 단정하지 않는다" in sys_text
        parts = body["contents"][-1]["parts"]
        assert parts[0]["text"].startswith("고추 탄저병")
        assert parts[1]["inline_data"]["mime_type"] == "image/jpeg"
        assert parts[1]["inline_data"]["data"]

        # 429 → 한도 초과 한국어 메시지
        monkeypatch.setattr(ai_service.requests, "request", lambda *a, **k: FakeResp(429, {"error": {"message": "quota"}}))
        with pytest.raises(ai_service.AIProviderError) as exc:
            ai_service.chat(cfg, [{"role": "user", "content": "질문"}])
        assert "사용 한도를 초과" in exc.value.user_message

        # 연결 실패 → 한국어 메시지
        def raise_conn(*a, **k):
            raise ai_service.requests.exceptions.ConnectionError("boom")

        monkeypatch.setattr(ai_service.requests, "request", raise_conn)
        with pytest.raises(ai_service.AIProviderError) as exc2:
            ai_service.chat(cfg, [{"role": "user", "content": "질문"}])
        assert "연결하지 못했어요" in exc2.value.user_message


def test_openai_request_shape_and_fallback(app, monkeypatch):
    captured = {}

    def fake_request(method, url, timeout=None, **kwargs):
        captured.update({"url": url, **kwargs})
        return FakeResp(200, {"choices": [{"message": {"content": "OpenAI 답변입니다."}}]})

    monkeypatch.setattr(ai_service.requests, "request", fake_request)
    with app.app_context():
        cfg = dict(app.config, OPENAI_API_KEY="test-openai-key", OPENAI_MODEL="gpt-4o-mini")
        out = ai_service.chat(cfg, [{"role": "user", "content": "토양 pH 관리"}])
        assert out["provider"] == "openai" and out["text"] == "OpenAI 답변입니다."
        assert captured["url"] == "https://api.openai.com/v1/chat/completions"
        assert captured["headers"]["Authorization"] == "Bearer test-openai-key"
        assert captured["json"]["messages"][0]["role"] == "system"
        assert "test-openai-key" not in json.dumps(captured["json"])

        # Gemini 실패 + OpenAI 키 있음 → OpenAI로 폴백
        calls = []

        def fake_fallback(method, url, timeout=None, **kwargs):
            calls.append(url)
            if "generativelanguage" in url:
                return FakeResp(500, {"error": {"message": "down"}})
            return FakeResp(200, {"choices": [{"message": {"content": "폴백 답변"}}]})

        monkeypatch.setattr(ai_service.requests, "request", fake_fallback)
        cfg_both = dict(cfg, GEMINI_API_KEY="gk")
        out2 = ai_service.chat(cfg_both, [{"role": "user", "content": "질문"}])
        assert out2["provider"] == "openai" and out2["text"] == "폴백 답변"
        assert len(calls) == 2

        # 사진 분석: 멀티모달 payload + 확정 진단 금지 프롬프트
        calls.clear()
        captured.clear()
        monkeypatch.setattr(ai_service.requests, "request", fake_request)
        out3 = ai_service.analyze_crop_photo(cfg, png_bytes(), "image/png", question="잎이 노래요", crop_hint="고추")
        assert out3["text"]
        sys_text = captured["json"]["messages"][0]["content"]
        assert "확정 진단하지 않는다" in sys_text
        user_content = captured["json"]["messages"][1]["content"]
        assert any(p.get("type") == "image_url" for p in user_content)
        assert "고추" in user_content[0]["text"] and "잎이 노래요" in user_content[0]["text"]


# ---------------------------------------------------------------------------
# 5. 채팅 / 즐겨찾기 / 일정 / 사진 / 업로드 (로그인 사용자)
# ---------------------------------------------------------------------------
@pytest.fixture()
def authed(app, client):
    uid = create_user(app, "google", "g-user-1", "민섭", "minseob@example.com")
    headers = login_as(client, uid)
    return {"uid": uid, "headers": headers, "client": client, "app": app}


def test_chat_flow_503_then_success_with_mock_ai(authed, monkeypatch):
    client = authed["client"]
    h = authed["headers"]

    # 1) 대화 생성
    res = client.post("/api/chat/conversations", json={"title": "새 대화"}, headers=h)
    assert res.status_code == 201
    conv_id = res.get_json()["conversation"]["id"]

    # 2) AI 키 없음 → 503 + 한국어 "API 키 연결 필요", 가짜 답변 없음
    res = client.post(f"/api/chat/conversations/{conv_id}/messages", json={"content": "고추 탄저병은 어떻게 예방해?"}, headers=h)
    assert res.status_code == 503
    j = res.get_json()
    assert j["code"] == "ai_not_configured"
    assert "API 키 연결 필요" in j["error"]
    assert j["userMessage"]["role"] == "user"
    with authed["app"].app_context():
        msgs = Message.query.filter_by(conversation_id=conv_id).all()
        assert len(msgs) == 1 and msgs[0].role == "user"  # 가짜 assistant 메시지 없음

    # 3) AI 연결(모의) 후 다시 생성 → 실제 AI 호출 경로
    seen = {}

    def fake_chat(cfg, history, image_bytes=None, image_mime=None):
        seen["history"] = history
        return {"text": "탄저병은 비 오기 전 예방이 중요해요.", "provider": "gemini", "model": "gemini-2.5-flash"}

    monkeypatch.setattr(ai_service, "chat", fake_chat)
    res = client.post(f"/api/chat/conversations/{conv_id}/regenerate", json={}, headers=h)
    assert res.status_code == 200
    assert res.get_json()["assistantMessage"]["content"].startswith("탄저병은")
    assert seen["history"][-1] == {"role": "user", "content": "고추 탄저병은 어떻게 예방해?"}

    # 4) 새 질문 보내기 → assistant 저장, 제목 갱신
    res = client.post(f"/api/chat/conversations/{conv_id}/messages", json={"content": "웃거름은 언제 줘?"}, headers=h)
    assert res.status_code == 200
    j = res.get_json()
    assert j["assistantMessage"]["role"] == "assistant"
    assert j["conversation"]["title"].startswith("고추 탄저병")

    # 5) 기록 조회 / 목록
    detail = client.get(f"/api/chat/conversations/{conv_id}", headers=h).get_json()["conversation"]
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant", "user", "assistant"]
    lst = client.get("/api/chat/conversations", headers=h).get_json()["items"]
    assert lst[0]["id"] == conv_id and lst[0]["messageCount"] == 4

    # 6) 빈 메시지 / 너무 긴 메시지
    assert client.post(f"/api/chat/conversations/{conv_id}/messages", json={"content": "  "}, headers=h).status_code == 400
    assert client.post(f"/api/chat/conversations/{conv_id}/messages", json={"content": "가" * 4001}, headers=h).status_code == 400

    # 7) AI 서버 오류 → 502 (가짜 답변 금지)
    def boom(cfg, history, image_bytes=None, image_mime=None):
        raise ai_service.AIProviderError("Gemini 사용 한도를 초과했어요.")

    monkeypatch.setattr(ai_service, "chat", boom)
    res = client.post(f"/api/chat/conversations/{conv_id}/messages", json={"content": "또 질문"}, headers=h)
    assert res.status_code == 502 and res.get_json()["code"] == "ai_provider_error"

    # 8) 삭제
    assert client.delete(f"/api/chat/conversations/{conv_id}", headers=h).status_code == 200
    assert client.get(f"/api/chat/conversations/{conv_id}", headers=h).status_code == 404


def test_user_data_isolation(app, client):
    uid1 = create_user(app, "google", "iso-1", "사용자1", "u1@example.com")
    uid2 = create_user(app, "naver", "iso-2", "사용자2", "u2@example.com")

    h1 = login_as(client, uid1, "csrf-u1")
    conv = client.post("/api/chat/conversations", json={"title": "u1 대화"}, headers=h1).get_json()["conversation"]
    fav = client.post("/api/favorites", json={"itemType": "crop", "itemId": "rice"}, headers=h1).get_json()["favorite"]
    sch = client.post("/api/schedules", json={"title": "u1 일정", "date": "2027-05-01"}, headers=h1).get_json()["schedule"]
    up = client.post("/api/uploads", data={"image": (io.BytesIO(png_bytes()), "a.png"), "purpose": "chat"},
                     headers=h1, content_type="multipart/form-data").get_json()["upload"]
    url1 = up["url"]

    # 사용자2로 전환
    h2 = login_as(client, uid2, "csrf-u2")
    assert client.get("/api/chat/conversations", headers=h2).get_json()["items"] == []
    assert client.get("/api/favorites", headers=h2).get_json()["items"] == []
    assert client.get("/api/schedules", headers=h2).get_json()["items"] == []
    # 다른 사람의 리소스 id로 접근 → 404
    assert client.get(f"/api/chat/conversations/{conv['id']}", headers=h2).status_code == 404
    assert client.delete(f"/api/chat/conversations/{conv['id']}", headers=h2).status_code == 404
    assert client.delete(f"/api/favorites/{fav['id']}", headers=h2).status_code == 404
    assert client.put(f"/api/schedules/{sch['id']}", json={"done": True}, headers=h2).status_code == 404
    assert client.delete(f"/api/schedules/{sch['id']}", headers=h2).status_code == 404
    assert client.delete(f"/api/uploads/{up['id']}", headers=h2).status_code == 404
    # 다른 사람의 업로드 사진 서빙 → 403 (현재 세션은 사용자2)
    res = client.get(url1, headers=h2)
    assert res.status_code == 403
    # 본인 세션으로 다시 로그인하면 볼 수 있다
    h1 = login_as(client, uid1, "csrf-u1-again")
    res = client.get(url1, headers=h1)
    assert res.status_code == 200 and res.mimetype == "image/jpeg"
    # 비로그인 업로드 접근 → 401
    client.post("/api/logout", json={}, headers=h1)
    assert client.get(url1).status_code == 401


def test_upload_validation(app, client, png):
    uid = create_user(app, "google", "up-user", "업로더", "up@example.com")
    h = login_as(client, uid)

    # 정상 PNG → JPEG로 재인코딩 저장
    res = client.post("/api/uploads", data={"image": (io.BytesIO(png), "leaf.png"), "purpose": "chat"},
                      headers=h, content_type="multipart/form-data")
    assert res.status_code == 201
    up = res.get_json()["upload"]
    assert up["mime"] == "image/jpeg" and up["url"].startswith(f"/uploads/{uid}/")
    with app.app_context():
        row = db.session.get(UploadedImage, up["id"])
        assert row is not None and row.size > 0
        stored = __import__("pathlib").Path(app.config["UPLOAD_FOLDER"]) / row.stored_name
        assert stored.exists()
        assert stored.read_bytes()[:3] == b"\xff\xd8\xff"  # 실제 JPEG

    # 위장 파일 (텍스트를 .png로)
    res = client.post("/api/uploads", data={"image": (io.BytesIO(b"<script>alert(1)</script>"), "evil.png")},
                      headers=h, content_type="multipart/form-data")
    assert res.status_code == 400 and res.get_json()["code"] == "invalid_image"
    # 허용되지 않는 확장자
    res = client.post("/api/uploads", data={"image": (io.BytesIO(b"MZ\x90\x00"), "virus.exe")},
                      headers=h, content_type="multipart/form-data")
    assert res.status_code == 400
    # PNG 매직바이트지만 내용이 손상된 경우
    res = client.post("/api/uploads", data={"image": (io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"0" * 100), "broken.png")},
                      headers=h, content_type="multipart/form-data")
    assert res.status_code == 400
    # 크기 초과 (테스트 설정 300KB)
    big = b"\x89PNG\r\n\x1a\n" + b"\x00" * (350 * 1024)
    res = client.post("/api/uploads", data={"image": (io.BytesIO(big), "big.png")},
                      headers=h, content_type="multipart/form-data")
    assert res.status_code == 400
    assert "너무 커요" in res.get_json()["error"]
    # 파일 없음
    res = client.post("/api/uploads", data={}, headers=h, content_type="multipart/form-data")
    assert res.status_code == 400

    # 삭제 → 파일도 사라진다
    res = client.delete(f"/api/uploads/{up['id']}", headers=h)
    assert res.status_code == 200
    assert client.get(up["url"], headers=h).status_code == 404


def test_chat_with_image_and_photo_analysis(authed, monkeypatch, png):
    client = authed["client"]
    h = authed["headers"]
    appx = authed["app"]

    up = client.post("/api/uploads", data={"image": (io.BytesIO(png), "plant.png"), "purpose": "photo"},
                     headers=h, content_type="multipart/form-data").get_json()["upload"]

    # AI 키 없음 → 503 + 정직한 체크리스트, 분석 기록은 저장되지 않음
    res = client.post("/api/photo/analyze", data={"upload_id": str(up["id"]), "question": "잎이 노래요", "crop_hint": "고추"}, headers=h)
    assert res.status_code == 503
    j = res.get_json()
    assert j["code"] == "ai_not_configured"
    assert "API 키 연결 필요" in j["error"]
    assert isinstance(j["checklist"], list) and len(j["checklist"]) >= 2
    with appx.app_context():
        assert PhotoAnalysis.query.count() == 0

    # 멀티모달 Vision 호출(모의) → 성공 + 기록 저장
    seen = {}

    def fake_analyze(cfg, image_bytes, image_mime, question=None, crop_hint=None):
        seen.update({"bytes": len(image_bytes), "mime": image_mime, "question": question, "hint": crop_hint})
        return {"text": "1. 작물 추정: 고추\n2. 관찰되는 증상: 잎에 노란 점\n3. 의심되는 문제: ...", "provider": "gemini", "model": "gemini-2.5-flash"}

    monkeypatch.setattr(ai_service, "analyze_crop_photo", fake_analyze)
    res = client.post("/api/photo/analyze", data={"upload_id": str(up["id"]), "question": "잎이 노래요", "crop_hint": "고추"}, headers=h)
    assert res.status_code == 200
    analysis = res.get_json()["analysis"]
    assert "작물 추정" in analysis["result"] and analysis["imageUrl"] == up["url"]
    assert seen["mime"] == "image/jpeg" and seen["bytes"] > 0 and seen["hint"] == "고추"

    hist = client.get("/api/photo/history", headers=h).get_json()["items"]
    assert len(hist) == 1 and hist[0]["id"] == analysis["id"]

    # 채팅에 사진 첨부 (모의 AI로 이미지 전달 확인)
    monkeypatch.setattr(ai_service, "chat", lambda cfg, history, image_bytes=None, image_mime=None: {"text": "사진을 봤어요.", "provider": "gemini", "model": "m"})
    conv = client.post("/api/chat/conversations", json={"title": "새 대화"}, headers=h).get_json()["conversation"]
    res = client.post(f"/api/chat/conversations/{conv['id']}/messages", json={"content": "이 사진 봐줘", "upload_id": up["id"]}, headers=h)
    assert res.status_code == 200
    assert res.get_json()["userMessage"]["imageUrl"] == up["url"]

    # 다른 회원의 upload_id를 첨부하려 하면 400
    uid2 = create_user(appx, "google", "other-user", "다른사람", "o@example.com")
    h2 = login_as(client, uid2, "csrf-other")
    res = client.post(f"/api/chat/conversations/{conv['id']}/messages", json={"content": "x", "upload_id": up["id"]}, headers=h2)
    assert res.status_code == 404  # 대화 소유자가 아니므로

    # 원래 사용자 세션으로 돌아와 분석 기록 삭제
    h = login_as(client, authed["uid"], "csrf-main-again")
    assert client.delete(f"/api/photo/{analysis['id']}", headers=h).status_code == 200
    assert client.get("/api/photo/history", headers=h).get_json()["items"] == []


def test_favorites_crud(authed):
    client = authed["client"]
    h = authed["headers"]
    assert client.get("/api/favorites", headers=h).get_json()["items"] == []

    r = client.post("/api/favorites", json={"itemType": "crop", "itemId": "apple", "title": "무시된 제목"}, headers=h)
    assert r.status_code == 201
    fav = r.get_json()["favorite"]
    assert fav["title"] == "사과"  # 서버가 콘텐츠에서 제목을 가져온다
    # 중복 추가는 already
    r2 = client.post("/api/favorites", json={"itemType": "crop", "itemId": "apple"}, headers=h)
    assert r2.status_code == 200 and r2.get_json()["already"] is True
    assert len(client.get("/api/favorites", headers=h).get_json()["items"]) == 1

    for t, i in [("smartfarm", "ventilation"), ("machinery", "drone")]:
        assert client.post("/api/favorites", json={"itemType": t, "itemId": i}, headers=h).status_code == 201
    assert len(client.get("/api/favorites?type=machinery", headers=h).get_json()["items"]) == 1

    # 없는 항목은 400
    assert client.post("/api/favorites", json={"itemType": "crop", "itemId": "없는작물"}, headers=h).status_code == 400
    # 삭제
    assert client.delete(f"/api/favorites/{fav['id']}", headers=h).status_code == 200
    assert client.delete(f"/api/favorites/{fav['id']}", headers=h).status_code == 404


def test_schedules_crud(authed):
    client = authed["client"]
    h = authed["headers"]
    assert client.get("/api/schedules", headers=h).get_json()["items"] == []

    # 잘못된 입력
    assert client.post("/api/schedules", json={"title": "", "date": "2027-05-01"}, headers=h).status_code == 400
    assert client.post("/api/schedules", json={"title": "파종", "date": "2027/05/01"}, headers=h).status_code == 400
    assert client.post("/api/schedules", json={"title": "파종"}, headers=h).status_code == 400

    r = client.post("/api/schedules", json={"title": "고추 웃거름", "date": "2027-06-10", "crop": "고추", "region": "경북 안동", "memo": "표시사항 확인"}, headers=h)
    assert r.status_code == 201
    s = r.get_json()["schedule"]
    assert s["date"] == "2027-06-10" and s["done"] is False

    r2 = client.post("/api/schedules", json={"title": "벼 모내기", "date": "2027-05-25", "crop": "벼"}, headers=h)
    s2 = r2.get_json()["schedule"]
    items = client.get("/api/schedules", headers=h).get_json()["items"]
    assert [x["title"] for x in items] == ["벼 모내기", "고추 웃거름"]  # 날짜 오름차순

    # 수정(완료 체크 + 제목)
    r = client.put(f"/api/schedules/{s['id']}", json={"done": True, "title": "고추 웃거름(수정)"}, headers=h)
    assert r.status_code == 200
    upd = r.get_json()["schedule"]
    assert upd["done"] is True and upd["title"] == "고추 웃거름(수정)"

    # 삭제
    assert client.delete(f"/api/schedules/{s2['id']}", headers=h).status_code == 200
    assert len(client.get("/api/schedules", headers=h).get_json()["items"]) == 1


def test_me_logout_and_account_delete(app, client, png):
    uid = create_user(app, "naver", "del-user-1", "탈퇴할사람", "del@example.com")
    h = login_as(client, uid)

    # 데이터 생성
    conv = client.post("/api/chat/conversations", json={"title": "대화"}, headers=h).get_json()["conversation"]
    client.post("/api/favorites", json={"itemType": "crop", "itemId": "rice"}, headers=h)
    client.post("/api/schedules", json={"title": "일정", "date": "2027-01-01"}, headers=h)
    up = client.post("/api/uploads", data={"image": (io.BytesIO(png), "a.png"), "purpose": "photo"},
                     headers=h, content_type="multipart/form-data").get_json()["upload"]
    with app.app_context():
        db.session.add(PhotoAnalysis(user_id=uid, upload_id=up["id"], result="결과", provider="gemini", model="m"))
        db.session.add(Message(conversation_id=conv["id"], role="assistant", content="저장된 답변"))
        db.session.commit()

    me = client.get("/api/me", headers=h).get_json()
    assert me["user"]["providerLabel"] == "네이버"
    assert me["stats"] == {"conversations": 1, "messages": 1, "favorites": 1, "schedules": 1, "photoAnalyses": 1}

    # 로그아웃 → 세션 사라짐 → 401
    assert client.post("/api/logout", json={}, headers=h).status_code == 200
    assert client.get("/api/me", headers=h).status_code == 401

    # 다시 로그인 → 계정 탈퇴
    h = login_as(client, uid)
    user_dir = __import__("pathlib").Path(app.config["UPLOAD_FOLDER"]) / str(uid)
    assert user_dir.exists()
    res = client.delete("/api/account", headers=h)
    assert res.status_code == 200
    assert "회원 탈퇴가 완료" in res.get_json()["message"]
    assert not user_dir.exists()
    with app.app_context():
        assert db.session.get(User, uid) is None
        assert Conversation.query.count() == 0
        assert Message.query.count() == 0
        assert Favorite.query.count() == 0
        assert Schedule.query.count() == 0
        assert PhotoAnalysis.query.count() == 0
        assert UploadedImage.query.count() == 0
    assert client.get("/api/me", headers=h).status_code == 401


# ---------------------------------------------------------------------------
# 6. 프론트엔드 정적 파일 검증 (구성 요소 존재)
# ---------------------------------------------------------------------------
def test_frontend_assets_contain_required_features(client):
    index = client.get("/").get_data(as_text=True)
    for text in ["홈", "AI 채팅", "작물 도감", "스마트팜", "농기계 정보", "사진 분석", "농업 도구", "마이페이지"]:
        assert text in index

    farmer = client.get("/static/js/farmer3d.js").get_data(as_text=True)
    for action in ["idle", "wave", "greet", "nod", "think", "explain", "point", "joy", "farewell"]:
        assert f"'{action}'" in farmer or f"{action}:" in farmer
    assert "createSvgFarmer" in farmer and "createWebGLFarmer" in farmer  # 자동 폴백
    assert "setSpeaking" in farmer and "pulseMouth" in farmer

    chat_js = client.get("/static/js/views/chat.js").get_data(as_text=True)
    for topic in ["농업 기초 지식", "작물 재배", "파종 및 수확", "토양 관리", "비료 및 양분", "병충해 정보", "스마트팜", "수경재배", "농업 자동화", "농기계", "농업 기술", "농업 창업", "시설원예"]:
        assert topic in chat_js

    voice_js = client.get("/static/js/voice.js").get_data(as_text=True)
    assert "speechSynthesis" in voice_js and "SpeechRecognition" in voice_js

    tools_js = client.get("/static/js/views/tools.js").get_data(as_text=True)
    for tool in ["면적 계산기", "평↔㎡ 변환", "파종량 계산기", "재식거리 계산기", "예상 수확량", "단위 변환기", "영농 일정표", "용어 사전"]:
        assert tool in tools_js

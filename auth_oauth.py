"""실제 Google / Naver OAuth 2.0 로그인 (auth_oauth.py).

- Google: OAuth 2.0 + OpenID Connect (accounts.google.com → oauth2.googleapis.com/token → openidconnect.googleapis.com/userinfo)
- Naver: 네이버 로그인 (nid.naver.com/oauth2.0/authorize → token → openapi.naver.com/v1/nid/me)
- state는 세션에 저장한 값과 대조(CSRF 방지)하며, Client Secret은 서버에서만 사용한다.
"""
from __future__ import annotations

import json
from urllib.parse import urlencode

import requests

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
GOOGLE_SCOPE = "openid email profile"

NAVER_AUTH_URL = "https://nid.naver.com/oauth2.0/authorize"
NAVER_TOKEN_URL = "https://nid.naver.com/oauth2.0/token"
NAVER_PROFILE_URL = "https://openapi.naver.com/v1/nid/me"

HTTP_TIMEOUT = 15


class OAuthError(Exception):
    """OAuth 과정에서 생긴 오류. user_message는 사용자에게 보여 줄 한국어 안내문."""

    def __init__(self, user_message: str, detail: str = ""):
        super().__init__(detail or user_message)
        self.user_message = user_message
        self.detail = detail


def is_configured(cfg: dict, provider: str) -> bool:
    if provider == "google":
        return bool(cfg.get("GOOGLE_CLIENT_ID") and cfg.get("GOOGLE_CLIENT_SECRET"))
    if provider == "naver":
        return bool(cfg.get("NAVER_CLIENT_ID") and cfg.get("NAVER_CLIENT_SECRET"))
    return False


def oauth_status(cfg: dict) -> dict:
    return {
        "google": {"configured": is_configured(cfg, "google"), "label": "Google"},
        "naver": {"configured": is_configured(cfg, "naver"), "label": "네이버"},
    }


def build_authorize_url(cfg: dict, provider: str, redirect_uri: str, state: str) -> str:
    if provider == "google":
        if not is_configured(cfg, "google"):
            raise OAuthError(
                "Google 로그인 설정이 아직 완료되지 않았어요. 서버에 GOOGLE_CLIENT_ID와 GOOGLE_CLIENT_SECRET을 설정해 주세요."
            )
        params = {
            "client_id": cfg["GOOGLE_CLIENT_ID"],
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": GOOGLE_SCOPE,
            "state": state,
            "prompt": "select_account",
            "include_granted_scopes": "true",
        }
        return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"

    if provider == "naver":
        if not is_configured(cfg, "naver"):
            raise OAuthError(
                "네이버 로그인 설정이 아직 완료되지 않았어요. 서버에 NAVER_CLIENT_ID와 NAVER_CLIENT_SECRET을 설정해 주세요."
            )
        params = {
            "response_type": "code",
            "client_id": cfg["NAVER_CLIENT_ID"],
            "redirect_uri": redirect_uri,
            "state": state,
        }
        return f"{NAVER_AUTH_URL}?{urlencode(params)}"

    raise OAuthError("지원하지 않는 로그인 방식이에요.")


def _post_form(url: str, data: dict, provider_label: str, headers: dict | None = None) -> dict:
    try:
        resp = requests.post(url, data=data, headers=headers or {}, timeout=HTTP_TIMEOUT)
    except requests.exceptions.Timeout as exc:
        raise OAuthError(f"{provider_label} 서버 응답이 오래 걸려 로그인에 실패했어요. 다시 시도해 주세요.", str(exc)) from exc
    except requests.exceptions.RequestException as exc:
        raise OAuthError(f"{provider_label} 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.", str(exc)) from exc

    try:
        payload = resp.json()
    except ValueError:
        payload = {}
    if resp.status_code >= 400:
        detail = str(payload.get("error_description") or payload.get("error") or resp.text[:200])
        raise OAuthError(
            f"{provider_label} 인증 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요. (오류 코드 {resp.status_code})",
            detail,
        )
    return payload


def _get_json(url: str, access_token: str, provider_label: str, headers: dict | None = None) -> dict:
    hdrs = {"Authorization": f"Bearer {access_token}"}
    if headers:
        hdrs.update(headers)
    try:
        resp = requests.get(url, headers=hdrs, timeout=HTTP_TIMEOUT)
    except requests.exceptions.Timeout as exc:
        raise OAuthError(f"{provider_label} 서버 응답이 오래 걸려 로그인에 실패했어요. 다시 시도해 주세요.", str(exc)) from exc
    except requests.exceptions.RequestException as exc:
        raise OAuthError(f"{provider_label} 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.", str(exc)) from exc
    if resp.status_code >= 400:
        raise OAuthError(
            f"{provider_label} 사용자 정보를 가져오지 못했어요. 다시 로그인해 주세요. (오류 코드 {resp.status_code})",
            resp.text[:200],
        )
    try:
        return resp.json()
    except ValueError as exc:
        raise OAuthError(f"{provider_label} 응답을 해석하지 못했어요. 다시 시도해 주세요.", str(exc)) from exc


def fetch_profile(cfg: dict, provider: str, code: str, redirect_uri: str, state: str | None = None) -> dict:
    """인증 코드를 토큰으로 바꾸고 사용자 프로필을 돌려준다.

    반환: {"provider": "google"|"naver", "provider_user_id": str, "email": str|None,
           "name": str, "nickname": str|None, "profile_image": str|None}
    """
    if provider == "google":
        if not is_configured(cfg, "google"):
            raise OAuthError("Google 로그인 설정이 완료되지 않았어요.")
        token = _post_form(
            GOOGLE_TOKEN_URL,
            {
                "code": code,
                "client_id": cfg["GOOGLE_CLIENT_ID"],
                "client_secret": cfg["GOOGLE_CLIENT_SECRET"],
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
            "Google",
        )
        access_token = token.get("access_token")
        if not access_token:
            raise OAuthError("Google 로그인 토큰을 받지 못했어요. 다시 시도해 주세요.", json.dumps(token)[:200])
        info = _get_json(GOOGLE_USERINFO_URL, access_token, "Google")
        sub = info.get("sub")
        if not sub:
            raise OAuthError("Google 계정 정보를 확인하지 못했어요. 다시 시도해 주세요.", json.dumps(info)[:200])
        return {
            "provider": "google",
            "provider_user_id": str(sub),
            "email": info.get("email"),
            "name": info.get("name") or "농부 친구",
            "nickname": None,
            "profile_image": info.get("picture"),
        }

    if provider == "naver":
        if not is_configured(cfg, "naver"):
            raise OAuthError("네이버 로그인 설정이 완료되지 않았어요.")
        token = _post_form(
            NAVER_TOKEN_URL,
            {
                "grant_type": "authorization_code",
                "client_id": cfg["NAVER_CLIENT_ID"],
                "client_secret": cfg["NAVER_CLIENT_SECRET"],
                "code": code,
                "state": state or "",
            },
            "네이버",
        )
        if token.get("error"):
            raise OAuthError(
                "네이버 인증 정보를 확인하지 못했어요. 다시 로그인해 주세요.",
                f"{token.get('error')}: {token.get('error_description', '')}",
            )
        access_token = token.get("access_token")
        if not access_token:
            raise OAuthError("네이버 로그인 토큰을 받지 못했어요. 다시 시도해 주세요.", json.dumps(token)[:200])
        payload = _get_json(NAVER_PROFILE_URL, access_token, "네이버")
        result = payload.get("result") or {}
        naver_id = result.get("id")
        if payload.get("resultcode") not in (None, "00") or not naver_id:
            raise OAuthError("네이버 계정 정보를 확인하지 못했어요. 다시 시도해 주세요.", json.dumps(payload)[:200])
        return {
            "provider": "naver",
            "provider_user_id": str(naver_id),
            "email": result.get("email"),
            "name": result.get("name") or result.get("nickname") or "농부 친구",
            "nickname": result.get("nickname"),
            "profile_image": result.get("profile_image"),
        }

    raise OAuthError("지원하지 않는 로그인 방식이에요.")

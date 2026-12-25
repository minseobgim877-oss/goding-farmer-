"""실제 AI 호출 서비스 (ai_service.py).

- GEMINI_API_KEY 가 있으면 Gemini REST API(우선), 없고 OPENAI_API_KEY 가 있으면 OpenAI API를 사용한다.
- 둘 다 없으면 가짜 답변을 만들지 않고 AINotConfiguredError(HTTP 503용)를 던진다.
- API 키는 서버 환경변수에서만 읽으며 응답·로그·프론트엔드에 절대 노출하지 않는다.
"""
from __future__ import annotations

import base64
from typing import Any

import requests

GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

CHAT_SYSTEM_PROMPT = """너는 대한민국 고등학생 농업 전문 AI 캐릭터 '고딩 농부(GODING FARMER)'야.
농업 기초, 작물 재배, 파종·수확, 토양, 비료·양분, 병충해, 스마트팜, 수경재배, 농업 자동화, 농기계, 농업 기술, 농업 창업, 시설원예에 대해 친절하고 정확하게 한국어로 답해.

반드시 지켜야 할 규칙:
1. 확인되지 않은 내용을 사실처럼 단정하지 않는다. 확실하지 않으면 "일반적으로 알려진 내용이지만 지역·품종에 따라 다르니 농촌진흥청 농사로(www.nongsaro.go.kr)나 지역 농업기술센터에 확인해 주세요"처럼 정직하게 안내한다.
2. 출처나 기준이 불확실한 통계·수치·가격·정책은 지어내지 않는다. 최신 제도(보조금, 자격, PLS 등)는 바뀔 수 있으므로 공식 기관 확인을 권한다.
3. 농약과 농업용 화학제품은 반드시 국내 관련 규정(농약안전사용기준, PLS=농약허용물질목록관리제도)과 그 제품의 공식 표시사항(등록 작물·적용 병해충·사용 시기·희석배수·안전 사용 횟수·수확 전 사용 금지 기간)을 최우선으로 안내한다. 등록되지 않은 농약이나 임의의 희석배수·사용량을 추천하지 않는다.
4. 병충해는 사진이나 설명만으로 확정 진단하지 않는다. 의심되는 원인과 추가로 확인할 점, 전문가(농업기술센터, 식물병원) 상담이 필요한 경우를 함께 알려준다.
5. 답변은 300~600자 정도로 핵심부터 쉽고 친근하게, 필요하면 짧은 목록으로 정리한다. 모르면 모른다고 말한다.
6. 스마트팜 센서 실시간 측정값처럼 보일 수 있는 가짜 수치를 만들지 않는다. 필요하면 "일반 참고 범위"임을 분명히 밝힌다.
7. 말투는 밝고 다정한 존댓말 또는 친구 같은 말투로, 농업을 처음 접하는 고등학생도 이해하기 쉽게 설명한다.
"""

PHOTO_ANALYSIS_PROMPT = """너는 작물 사진을 함께 살펴보는 농업 도우미 '고딩 농부'야.
첨부된 작물 사진을 보고 아래 형식으로 한국어로 정리해 줘.

⚠️ 가장 중요한 규칙: 이 사진만으로 병충해를 확정 진단하지 않는다. 사진은 한 장면일 뿐이므로 반드시 "사진으로 추정한 내용"이라고 밝히고, 확정이 필요하면 농업기술센터나 식물병원 등 전문가 상담을 권한다. 농약 제품명·희석배수·사용량을 임의로 추천하지 말고, 농약은 공식 표시사항과 농약안전사용기준(PLS)을 확인하라고 안내한다.

아래 항목을 제목 그대로 사용해 작성해:
1. 작물 추정: 사진에서 보이는 특징으로 추정되는 작물(확실하지 않으면 "추정 불가"라고 적기)
2. 관찰되는 증상: 잎·줄기·열매에서 눈에 띄는 점(색 변화, 반점, 시듦, 구멍, 곰팡이 등)
3. 의심되는 문제: 가능성이 있는 원인 후보(병해·해충·영양 부족·환경 스트레스 등)를 몇 가지 나열
4. 추가 확인 사항: 사용자가 직접 확인할 점(잎 뒷면, 뿌리 상태, 최근 물·비료·날씨, 발생 시기 등)
5. 일반적인 관리 방법: 물·환기·위생 등 안전한 기본 관리
6. 전문가 확인이 필요한 상황: 병이 번지거나 넓은 면적이 피해를 입은 경우 등
7. 사진 품질 안내: 사진이 흐리거나 초점이 맞지 않으면 그렇다고 솔직하게 말하기

사진에 작물이 보이지 않거나 판단하기 어려우면 그 사실을 솔직하게 말하고, 다시 찍을 때의 팁(잎 앞뒤, 가까이, 밝은 곳)을 알려줘.
"""


class AINotConfiguredError(Exception):
    """AI API 키가 설정되지 않았을 때. (HTTP 503)"""

    user_message = "AI API 키 연결 필요: 서버에 GEMINI_API_KEY 또는 OPENAI_API_KEY가 설정되지 않아 AI 답변을 만들 수 없어요. 키를 등록한 뒤 다시 시도해 주세요."


class AIProviderError(Exception):
    """AI 서버 오류 (키 오류·한도 초과·연결 실패 등). 가짜 답변으로 대체하지 않는다."""

    def __init__(self, message: str, status_code: int | None = None):
        super().__init__(message)
        self.user_message = message
        self.upstream_status = status_code


# ---------------------------------------------------------------------------
# 상태 확인
# ---------------------------------------------------------------------------
def pick_provider(cfg: dict) -> str | None:
    pref = (cfg.get("AI_PROVIDER") or "auto").lower()
    gemini = bool(cfg.get("GEMINI_API_KEY"))
    openai = bool(cfg.get("OPENAI_API_KEY"))
    if pref == "gemini":
        return "gemini" if gemini else None
    if pref == "openai":
        return "openai" if openai else None
    if gemini:
        return "gemini"
    if openai:
        return "openai"
    return None


def ai_status(cfg: dict) -> dict:
    provider = pick_provider(cfg)
    if provider == "gemini":
        model = cfg.get("GEMINI_MODEL") or "gemini-2.5-flash"
        return {
            "configured": True,
            "provider": "gemini",
            "providerLabel": "Google Gemini",
            "model": model,
            "visionModel": cfg.get("GEMINI_VISION_MODEL") or model,
            "message": "AI가 연결되어 있어요.",
        }
    if provider == "openai":
        model = cfg.get("OPENAI_MODEL") or "gpt-4o-mini"
        return {
            "configured": True,
            "provider": "openai",
            "providerLabel": "OpenAI",
            "model": model,
            "visionModel": model,
            "message": "AI가 연결되어 있어요.",
        }
    return {
        "configured": False,
        "provider": None,
        "providerLabel": None,
        "model": None,
        "visionModel": None,
        "message": "API 키 연결 필요: GEMINI_API_KEY 또는 OPENAI_API_KEY를 서버 환경변수에 설정해 주세요.",
    }


# ---------------------------------------------------------------------------
# 공통 에러 메시지
# ---------------------------------------------------------------------------
def _korean_http_error(status: int, provider_label: str, detail: str = "") -> str:
    if status in (401, 403):
        return f"{provider_label} API 키가 올바르지 않거나 권한이 없어요. 서버 환경변수의 키를 확인해 주세요."
    if status == 404:
        return f"{provider_label}에서 설정된 모델을 찾을 수 없어요. 모델 이름(GEMINI_MODEL/OPENAI_MODEL)을 확인해 주세요."
    if status == 429:
        return f"{provider_label} 사용 한도를 초과했어요. 잠시 후 다시 시도하거나 결제·쿼터 설정을 확인해 주세요."
    if status == 400:
        return f"{provider_label} 요청이 거절됐어요. 입력(질문·사진 크기)을 확인해 주세요. {detail}".strip()
    if status >= 500:
        return f"{provider_label} 서버가 일시적으로 불안정해요. 잠시 후 다시 시도해 주세요."
    return f"{provider_label} 요청에 실패했어요 (오류 코드 {status}). {detail}".strip()


def _request_json(method: str, url: str, timeout: int, provider_label: str, **kwargs) -> dict:
    try:
        resp = requests.request(method, url, timeout=timeout, **kwargs)
    except requests.exceptions.Timeout as exc:
        raise AIProviderError(f"{provider_label} 응답이 오래 걸려 시간이 초과됐어요. 잠시 후 다시 시도해 주세요.") from exc
    except requests.exceptions.RequestException as exc:
        raise AIProviderError(f"{provider_label} 서버에 연결하지 못했어요. 네트워크 상태를 확인해 주세요.") from exc

    if resp.status_code >= 400:
        detail = ""
        try:
            data = resp.json()
            err = data.get("error")
            if isinstance(err, dict):
                detail = str(err.get("message", ""))[:300]
            elif isinstance(err, str):
                detail = err[:300]
        except ValueError:
            pass
        raise AIProviderError(_korean_http_error(resp.status_code, provider_label, detail), resp.status_code)

    try:
        return resp.json()
    except ValueError as exc:
        raise AIProviderError(f"{provider_label} 응답을 해석하지 못했어요. 잠시 후 다시 시도해 주세요.") from exc


# ---------------------------------------------------------------------------
# Gemini
# ---------------------------------------------------------------------------
def _gemini_call(cfg: dict, model: str, system: str, contents: list[dict]) -> str:
    url = GEMINI_ENDPOINT.format(model=model)
    payload: dict[str, Any] = {
        "system_instruction": {"parts": [{"text": system}]},
        "contents": contents,
        "generationConfig": {
            "temperature": 0.6,
            "maxOutputTokens": int(cfg.get("AI_MAX_OUTPUT_TOKENS", 1400)),
        },
    }
    data = _request_json(
        "POST",
        url,
        timeout=int(cfg.get("AI_TIMEOUT_SECONDS", 60)),
        provider_label="Gemini",
        headers={
            "x-goog-api-key": cfg.get("GEMINI_API_KEY", ""),
            "Content-Type": "application/json",
        },
        json=payload,
    )
    feedback = data.get("promptFeedback") or {}
    if feedback.get("blockReason"):
        raise AIProviderError("안전 정책으로 인해 이 질문에는 답변을 만들 수 없어요. 질문을 바꿔서 다시 시도해 주세요.")
    candidates = data.get("candidates") or []
    if not candidates:
        raise AIProviderError("AI가 답변을 만들지 못했어요. 질문을 조금 바꿔서 다시 시도해 주세요.")
    cand = candidates[0]
    finish = cand.get("finishReason")
    parts = (cand.get("content") or {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts if isinstance(p, dict)).strip()
    if not text:
        if finish == "SAFETY":
            raise AIProviderError("안전 정책으로 인해 이 질문에는 답변을 만들 수 없어요. 질문을 바꿔서 다시 시도해 주세요.")
        raise AIProviderError("AI가 빈 답변을 보냈어요. 다시 시도해 주세요.")
    return text


def _to_gemini_contents(history: list[dict], image_bytes: bytes | None = None, image_mime: str | None = None) -> list[dict]:
    contents: list[dict] = []
    for i, item in enumerate(history):
        role = "model" if item["role"] == "assistant" else "user"
        parts: list[dict] = []
        text = (item.get("content") or "").strip()
        if text:
            parts.append({"text": text})
        if i == len(history) - 1 and item["role"] == "user" and image_bytes:
            parts.append(
                {
                    "inline_data": {
                        "mime_type": image_mime or "image/jpeg",
                        "data": base64.b64encode(image_bytes).decode("ascii"),
                    }
                }
            )
        if not parts:
            parts.append({"text": "(내용 없음)"})
        contents.append({"role": role, "parts": parts})
    return contents


# ---------------------------------------------------------------------------
# OpenAI
# ---------------------------------------------------------------------------
def _openai_call(cfg: dict, model: str, system: str, history: list[dict], image_bytes: bytes | None = None, image_mime: str | None = None) -> str:
    url = f"{cfg.get('OPENAI_BASE_URL', 'https://api.openai.com/v1')}/chat/completions"
    messages: list[dict] = [{"role": "system", "content": system}]
    for i, item in enumerate(history):
        role = "assistant" if item["role"] == "assistant" else "user"
        text = (item.get("content") or "").strip()
        if i == len(history) - 1 and role == "user" and image_bytes:
            b64 = base64.b64encode(image_bytes).decode("ascii")
            messages.append(
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": text or "이 사진을 분석해 주세요."},
                        {"type": "image_url", "image_url": {"url": f"data:{image_mime or 'image/jpeg'};base64,{b64}"}},
                    ],
                }
            )
        else:
            messages.append({"role": role, "content": text or "(내용 없음)"})

    payload = {
        "model": model,
        "messages": messages,
        "temperature": 0.6,
        "max_tokens": int(cfg.get("AI_MAX_OUTPUT_TOKENS", 1400)),
    }
    data = _request_json(
        "POST",
        url,
        timeout=int(cfg.get("AI_TIMEOUT_SECONDS", 60)),
        provider_label="OpenAI",
        headers={
            "Authorization": f"Bearer {cfg.get('OPENAI_API_KEY', '')}",
            "Content-Type": "application/json",
        },
        json=payload,
    )
    choices = data.get("choices") or []
    if not choices:
        raise AIProviderError("AI가 답변을 만들지 못했어요. 질문을 조금 바꿔서 다시 시도해 주세요.")
    message = choices[0].get("message") or {}
    content = message.get("content")
    if isinstance(content, list):
        content = "".join(p.get("text", "") for p in content if isinstance(p, dict))
    text = (content or "").strip()
    if not text:
        raise AIProviderError("AI가 빈 답변을 보냈어요. 다시 시도해 주세요.")
    return text


# ---------------------------------------------------------------------------
# 공개 API
# ---------------------------------------------------------------------------
def chat(cfg: dict, history: list[dict], image_bytes: bytes | None = None, image_mime: str | None = None) -> dict:
    """history: [{"role": "user"|"assistant", "content": str}, ...] (마지막 항목이 이번 질문)"""
    provider = pick_provider(cfg)
    if provider is None:
        raise AINotConfiguredError()
    if not history or history[-1]["role"] != "user":
        raise ValueError("마지막 메시지는 사용자 질문이어야 해요.")

    if provider == "gemini":
        model = cfg.get("GEMINI_MODEL") or "gemini-2.5-flash"
        try:
            text = _gemini_call(cfg, model, CHAT_SYSTEM_PROMPT, _to_gemini_contents(history, image_bytes, image_mime))
            return {"text": text, "provider": "gemini", "model": model}
        except AIProviderError:
            if cfg.get("OPENAI_API_KEY"):
                fallback_model = cfg.get("OPENAI_MODEL") or "gpt-4o-mini"
                text = _openai_call(cfg, fallback_model, CHAT_SYSTEM_PROMPT, history, image_bytes, image_mime)
                return {"text": text, "provider": "openai", "model": fallback_model}
            raise

    model = cfg.get("OPENAI_MODEL") or "gpt-4o-mini"
    text = _openai_call(cfg, model, CHAT_SYSTEM_PROMPT, history, image_bytes, image_mime)
    return {"text": text, "provider": "openai", "model": model}


def analyze_crop_photo(cfg: dict, image_bytes: bytes, image_mime: str, question: str | None = None, crop_hint: str | None = None) -> dict:
    """작물 사진 멀티모달 분석. 사진만으로 병충해를 확정 진단하지 않도록 프롬프트에 명시."""
    provider = pick_provider(cfg)
    if provider is None:
        raise AINotConfiguredError()

    user_text = "이 작물 사진을 분석해 주세요."
    if crop_hint:
        user_text += f"\n사용자가 말한 작물: {crop_hint}"
    if question:
        user_text += f"\n추가 질문: {question}"
    history = [{"role": "user", "content": user_text}]

    if provider == "gemini":
        model = cfg.get("GEMINI_VISION_MODEL") or cfg.get("GEMINI_MODEL") or "gemini-2.5-flash"
        try:
            text = _gemini_call(cfg, model, PHOTO_ANALYSIS_PROMPT, _to_gemini_contents(history, image_bytes, image_mime))
            return {"text": text, "provider": "gemini", "model": model}
        except AIProviderError:
            if cfg.get("OPENAI_API_KEY"):
                fallback_model = cfg.get("OPENAI_MODEL") or "gpt-4o-mini"
                text = _openai_call(cfg, fallback_model, PHOTO_ANALYSIS_PROMPT, history, image_bytes, image_mime)
                return {"text": text, "provider": "openai", "model": fallback_model}
            raise

    model = cfg.get("OPENAI_MODEL") or "gpt-4o-mini"
    text = _openai_call(cfg, model, PHOTO_ANALYSIS_PROMPT, history, image_bytes, image_mime)
    return {"text": text, "provider": "openai", "model": model}

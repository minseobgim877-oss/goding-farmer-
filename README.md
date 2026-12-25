# 🌱 고딩 농부 (GODING FARMER)

> **농업의 모든 것, AI와 함께.**
> 3D 어린이 농부 캐릭터가 농업 질문에 한국어 음성으로 답해 주는 종합 농업 AI 웹사이트 — 외부 배포용 풀스택 프로젝트

대한민국 사용자를 대상으로 만든 농업 전문 AI 웹사이트입니다. 로그인 화면 중앙의 **3D 어린이 농부 캐릭터**(밀짚모자·초록 멜빵 작업복·장갑·장화·작은 모종삽·어린 새싹)가 인사하고, AI 답변을 **한국어 음성 + 입모양 립싱크**로 설명합니다. 가짜 로그인·가짜 AI 답변·가짜 센서 수치는 넣지 않았고, 아직 키가 연결되지 않은 기능은 “연결 필요”를 정직하게 표시합니다.

---

## ✨ 주요 기능

| 영역 | 내용 |
| --- | --- |
| 로그인 | **실제 Google OAuth 2.0 / OpenID Connect**, **실제 네이버 로그인(OAuth 2.0)**. 로그인 화면에는 `Google 계정으로 로그인`·`네이버 계정으로 로그인` **딱 2개 버튼**. state(CSRF) 검증, 신규 가입/기존 로그인, 취소·오류 한국어 안내, 세션 고정 방지 |
| 홈 | 큰 3D 캐릭터 + 인사말 + 주요 기능 카드 6개 + 캐릭터 동작 9가지 체험 + AI 연결 상태 |
| AI 채팅 | 실제 Gemini(우선) / OpenAI(폴백) API. 13개 분야 태그, 새 대화, 기록 저장·조회·삭제, 복사, 다시 생성, 사진 첨부, 답변 음성 재생. 키 미설정 시 **HTTP 503 + “API 키 연결 필요”** (가짜 답변 없음) |
| 3D 캐릭터 | `static/js/farmer3d.js` — Three.js(로컬 vendor) 프로시저럴 3D 모델. 동작 9종(대기·손 흔들기·인사·고개 끄덕임·생각·설명·가리키기·기쁨·마무리 인사), 눈 깜빡임, 립싱크. **WebGL 미지원/실패 시 자동으로 2D SVG 농부(간단 모드)로 폴백** |
| 음성 대화 | Web Speech API: 한국어 TTS 재생/일시정지/다시 듣기/음소거/음량/속도/자막, 마이크 음성 인식(미지원 시 텍스트 입력 유지) |
| 작물 도감 | 13종(벼·옥수수·고추·토마토·딸기·상추·감자·고구마·사과·배·포도·오이·파프리카) — 소개·재배 환경·생육 단계·물 관리·양분 관리·병충해·수확 및 저장·AI에게 질문하기·즐겨찾기 |
| 스마트팜 | 11개 영역(소개·온도·습도·조도·환기·관수·양액·수경재배·시설원예·센서·자동화 장비) — **실시간 센서 수치 없음**, 일반 참고 기준임을 명시 |
| 농기계 | 10종(트랙터·경운기·관리기·이앙기·콤바인·농업용 드론·분무기·파종기·수확기·농업용 운반차) — 소개·용도·작동 원리·관리·안전 주의사항 |
| 사진 분석 | 작물 사진 업로드·미리보기·삭제, 멀티모달 Vision 분석(작물 추정·관찰 증상·의심 문제·추가 확인·일반 관리·전문가 확인 필요). **사진만으로 병충해 확정 진단 금지** 프롬프트. 키 미설정 시 503 + 정직한 체크리스트 |
| 농업 도구 8종 | 면적 계산기, 평↔㎡ 변환, 파종량, 재식거리, 예상 수확량, 단위 변환, 영농 일정표(저장·완료 체크·삭제), 용어 사전(40개·검색) — 전부 서버에서 실제 계산 |
| 마이페이지 | 프로필·로그인 계정 확인, 대화 기록, 즐겨찾기, 영농 일정, 사진 분석 기록, 로그아웃, 계정 탈퇴(연관 데이터·파일 삭제) |
| 보안 | HttpOnly·SameSite=Lax 세션 쿠키(+HTTPS 시 Secure), 서버 세션(Flask-Session), CSRF 토큰, 비로그인 API 401, 회원별 `user_id` 데이터 분리, 업로드 확장자·MIME·매직바이트·크기 검증 + 재인코딩, 보안 헤더(CSP 등), `.env`로 비밀키 관리 |

---

## 🧱 기술 스택

- **백엔드**: Python 3.10+ / Flask 3 / Flask-SQLAlchemy(SQLAlchemy 2) / Flask-Session / requests / Pillow
- **DB**: SQLite 기본(`instance/goding_farmer.db`) → 환경변수 `DATABASE_URL`만 넣으면 **PostgreSQL 즉시 전환**
- **프론트엔드**: HTML5 + CSS3 + Vanilla JS(ES Modules) + Three.js r160 ES module (로컬 `static/vendor/`에 포함, **빌드 불필요**, 외부 CDN·외부 폰트 없음)
- **배포**: gunicorn + Dockerfile / render.yaml / Procfile(Railway) / fly.toml

---

## 📁 폴더 구조

```
goding_farmer_fullstack/
├── app.py                  # Flask 앱 팩토리·라우트·계산 로직·업로드 검증·CSRF·보안 헤더
├── config.py               # 환경변수 설정 (.env 로드)
├── models.py               # SQLAlchemy 모델 (User, Conversation, Message, UploadedImage, Favorite, Schedule, PhotoAnalysis)
├── auth_oauth.py           # 실제 Google / Naver OAuth 2.0
├── ai_service.py           # 실제 Gemini / OpenAI 호출 + 시스템 프롬프트 + 에러 매핑
├── data_seed.py            # 작물 13·스마트팜 11·농기계 10·용어 40
├── templates/index.html    # 로그인 화면 + 메인 앱 셸
├── static/
│   ├── css/style.css
│   ├── js/app.js           # 진입점·라우터·음성 독
│   ├── js/farmer3d.js      # 3D 농부 캐릭터(Three.js) + 2D SVG 자동 폴백
│   ├── js/voice.js         # TTS / 음성 인식
│   ├── js/api.js, ui.js
│   ├── js/views/…          # home, chat, content(작물·스마트팜·농기계), photo, tools, mypage
│   └── vendor/three.module.min.js
├── tests/                  # pytest 자동 테스트 29개
├── scripts/smoke_test.py   # pytest 없이 실행하는 스모크 테스트 30개
├── requirements.txt / requirements-dev.txt
├── .env.example            # 환경변수 예시 (실제 키 없음)
├── Dockerfile / .dockerignore
├── render.yaml / Procfile / fly.toml
├── .gitignore
└── uploads/                # 업로드 사진 (회원별 하위 폴더)
```

---

## 🚀 빠른 시작 (로컬)

```bash
# 1) 가상환경 + 패키지 설치 (Python 3.10 이상)
python -m venv .venv
# Windows: .venv\Scripts\activate    /  macOS·Linux: source .venv/bin/activate
pip install -r requirements.txt

# 2) 환경변수 파일 만들기
cp .env.example .env        # Windows: copy .env.example .env
#   .env 를 열어 SECRET_KEY, FLASK_DEBUG=1, SESSION_COOKIE_SECURE=0 으로 두고
#   Google/Naver Client ID·Secret, GEMINI_API_KEY(또는 OPENAI_API_KEY)를 채웁니다.

# 3) 실행
python app.py               # → http://127.0.0.1:5000
```

- 키 없이도 실행됩니다. 이때 로그인 버튼은 “설정 필요” 안내로 돌아오고, AI 채팅·사진 분석은 503 “API 키 연결 필요”를 표시하며, 콘텐츠·계산기·일정표·용어 사전은 그대로 동작합니다.
- OAuth 리디렉션 주소는 `BASE_URL`이 비어 있으면 요청 주소 기준으로 자동 생성됩니다(로컬 `http://localhost:5000/auth/google/callback`, `/auth/naver/callback`).

---

## 🔑 환경변수 요약

| 변수 | 설명 |
| --- | --- |
| `SECRET_KEY` | 세션 서명 키 (운영 필수, 32바이트 이상 임의 문자열) |
| `FLASK_DEBUG` | 개발 1 / 운영 0 |
| `BASE_URL` | 배포 주소(끝 `/` 없이). OAuth 리디렉션 주소 자동 생성 기준 |
| `SESSION_COOKIE_SECURE` | HTTPS 배포면 1, 로컬 http면 0 |
| `DATABASE_URL` | 비우면 SQLite. PostgreSQL URL을 넣으면 즉시 전환 (`postgres://` 자동 변환) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth 2.0 웹 클라이언트 |
| `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` | 네이버 로그인 애플리케이션 |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Google AI Studio API 키 (기본 모델 `gemini-2.5-flash`) |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | OpenAI API 키 (기본 모델 `gpt-4o-mini`, Gemini 없을 때 또는 Gemini 실패 시 폴백) |
| `AI_PROVIDER` | `auto`(기본, Gemini 우선) / `gemini` / `openai` |
| `MAX_UPLOAD_MB` | 사진 최대 크기(MB, 기본 8) |

자세한 발급·배포 절차는 함께 제공되는 **`GODING_FARMER_SETUP_GUIDE.md`** 를 따라 하세요.

---

## 🧪 테스트

```bash
pip install -r requirements-dev.txt
python -m pytest -q              # 29개 테스트 (외부 키 없이 모의 HTTP로 OAuth·AI 코드 경로까지 검증)
python scripts/smoke_test.py     # 30개 스모크 체크 (pytest 없이)
python -m py_compile app.py config.py models.py auth_oauth.py ai_service.py data_seed.py
```

검증 범위: 앱 임포트·DB 초기화·헬스체크, 로그인 화면(정확히 2버튼), 비로그인 401·CSRF 403, 콘텐츠 개수,
계산 6종 실제 값, OAuth redirect URL·state 검증·콜백(모의)·취소 오류, AI 503/모의 Gemini·OpenAI·폴백·에러 매핑,
업로드 검증·프라이빗 서빙, 채팅·재생성·기록·삭제, 회원별 데이터 분리, 즐겨찾기·일정 CRUD, 사진 분석 503/성공, 로그아웃·계정 탈퇴.
**실제 Google/네이버 로그인 완료와 실제 AI 응답은 키를 넣은 뒤 사용자가 직접 확인해야 합니다.**

---

## ⚖️ 참고

- 수록된 농업 정보는 일반적인 재배 참고 정보이며, 농약·비료는 제품 표시사항과 농약안전사용기준(PLS)을 우선 확인하도록 안내합니다.
- Three.js는 MIT 라이선스이며 `static/vendor/three.module.min.js`에 원본 라이선스 헤더를 유지해 포함했습니다.

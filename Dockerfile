# 고딩 농부 (GODING FARMER) — Docker 이미지
# 빌드:  docker build -t goding-farmer .
# 실행:  docker run -p 8000:8000 --env-file .env goding-farmer
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PORT=8000

WORKDIR /app

# psycopg2-binary는 휠로 설치되므로 별도 빌드 도구가 필요 없습니다.
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# 런타임 폴더 (SQLite·세션·업로드). 영구 볼륨이 있으면 /app/instance 와 /app/uploads 를 마운트하세요.
RUN mkdir -p /app/instance /app/uploads /app/flask_session

EXPOSE 8000

# SQLite·파일 세션을 쓰므로 워커 1개 + 스레드 4개 (PostgreSQL로 바꾸면 workers를 늘려도 됩니다)
CMD ["sh", "-c", "gunicorn --bind 0.0.0.0:${PORT} --workers 1 --threads 4 --timeout 120 --access-logfile - app:app"]

# The API server with everything the Mac setup uses: Claude Code and Codex for the AI steps, Chrome for the
# draft pictures sent to ClickUp, pg_dump for daily backups, and faster-whisper for turning recordings into text.
FROM python:3.12-slim-trixie
RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium fonts-noto-cjk postgresql-client-17 nodejs npm git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN npm install -g --no-audit --no-fund @anthropic-ai/claude-code @openai/codex && npm cache clean --force
WORKDIR /app
COPY requirements.txt requirements-whisper.txt ./
RUN pip install --no-cache-dir -r requirements.txt
# Build with WHISPER=false to leave out turning recordings into text on the server itself.
ARG WHISPER=true
RUN if [ "$WHISPER" = "true" ]; then pip install --no-cache-dir -r requirements-whisper.txt; fi
COPY app.py whisper_local.py survey_form.json ./
RUN useradd --create-home app && mkdir -p /data && chown app /data
USER app
# /data keeps recordings, backups and speech models; /home/app keeps the Claude and Codex sign-ins and skills.
ENV AX_RECORDINGS_DIR=/data/recordings AX_BACKUP_DIR=/data/backups HF_HOME=/data/models \
    AX_CHROME_PATH=/usr/bin/chromium AX_CHROME_FLAGS=--no-sandbox
CMD ["uvicorn","app:app","--host","0.0.0.0","--port","8000"]

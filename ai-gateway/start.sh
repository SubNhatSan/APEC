#!/usr/bin/env bash
set -euo pipefail

# Use Hugging Face Spaces persistent /data volume if mounted and writable
if [ -d "/data" ] && [ -w "/data" ]; then
    export OLLAMA_MODELS="/data/.ollama/models"
    mkdir -p "$OLLAMA_MODELS"
    echo "[start.sh] Using persistent model cache at $OLLAMA_MODELS"
else
    export OLLAMA_MODELS="${OLLAMA_MODELS:-/home/user/.ollama/models}"
    mkdir -p "$OLLAMA_MODELS"
    echo "[start.sh] Using container model cache at $OLLAMA_MODELS"
fi

# Enforce strict single-model RAM/VRAM policy at Ollama engine level
export OLLAMA_HOST="127.0.0.1:11434"
export OLLAMA_MAX_LOADED_MODELS="${OLLAMA_MAX_LOADED_MODELS:-1}"
export OLLAMA_NUM_PARALLEL="${OLLAMA_NUM_PARALLEL:-1}"
export OLLAMA_MAX_QUEUE="${OLLAMA_MAX_QUEUE:-16}"
export OLLAMA_KEEP_ALIVE="${OLLAMA_KEEP_ALIVE:-5m}"

echo "[start.sh] Starting Ollama daemon..."
ollama serve > /tmp/ollama.log 2>&1 &
OLLAMA_PID=$!

cleanup() {
    echo "[start.sh] Shutting down Ollama (PID $OLLAMA_PID)..."
    kill "$OLLAMA_PID" 2>/dev/null || true
}
trap cleanup EXIT SIGINT SIGTERM

# Wait for Ollama HTTP API to become ready
echo "[start.sh] Waiting for Ollama API at http://127.0.0.1:11434..."
for i in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:11434/api/tags > /dev/null 2>&1; then
        echo "[start.sh] Ollama is ready."
        break
    fi
    sleep 1
done

# Optional background preload of text model (non-blocking so HF Space health check passes immediately)
if [ "${AI_PRELOAD_TEXT_MODEL:-false}" = "true" ] && [ -n "${OLLAMA_TEXT_MODEL:-}" ]; then
    echo "[start.sh] Triggering background pull for text model: $OLLAMA_TEXT_MODEL"
    (ollama pull "$OLLAMA_TEXT_MODEL" >> /tmp/ollama-pull.log 2>&1 || true) &
fi

export OLLAMA_HOST="http://127.0.0.1:11434"
echo "[start.sh] Starting APEC AI Gateway on port ${PORT:-7860}..."
exec node /home/user/app/server.js

# ==============================================================================
# APEC EduGame AI Gateway — Hugging Face Docker Spaces Ready
# Stack: Ollama (Quantized Qwen2.5-7B-Instruct + Qwen2-VL-7B-Instruct) + Node 22
# Target: Hugging Face Spaces CPU Basic (2 vCPU, 16 GB RAM, Port 7860)
# ==============================================================================
FROM ollama/ollama:latest

# Install Node.js 22 LTS + curl/ca-certificates for lightweight zero-dep gateway
RUN apt-get update && \
    apt-get install -y --no-install-recommends curl ca-certificates gnupg && \
    mkdir -p /etc/apt/keyrings && \
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg && \
    echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list && \
    apt-get update && \
    apt-get install -y --no-install-recommends nodejs && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

# Create non-root user UID 1000 required by Hugging Face Spaces
RUN useradd -m -u 1000 user

ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH \
    PORT=7860 \
    HOST=0.0.0.0 \
    OLLAMA_HOST=http://127.0.0.1:11434 \
    OLLAMA_MODELS=/home/user/.ollama/models \
    OLLAMA_MAX_LOADED_MODELS=1 \
    OLLAMA_NUM_PARALLEL=1 \
    OLLAMA_MAX_QUEUE=16 \
    OLLAMA_KEEP_ALIVE=5m \
    OLLAMA_FLASH_ATTENTION=1 \
    OLLAMA_TEXT_MODEL=qwen2.5:7b-instruct-q4_K_M \
    OLLAMA_VISION_MODEL=hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M \
    AI_TEXT_NUM_CTX=2048 \
    AI_VISION_NUM_CTX=2048 \
    AI_MAX_PREDICT_TOKENS=1024 \
    AI_NUM_THREAD=2 \
    AI_AUTO_PULL=true \
    AI_PRELOAD_TEXT_MODEL=false \
    AI_ENVIRONMENT=huggingface-spaces

WORKDIR /home/user/app

COPY --chown=user:user package.json server.js start.sh ./
COPY --chown=user:user src ./src

RUN mkdir -p /home/user/.ollama/models && \
    chown -R user:user /home/user && \
    sed -i 's/\r$//' /home/user/app/start.sh && \
    chmod +x /home/user/app/start.sh

USER user

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS http://127.0.0.1:7860/health || exit 1

ENTRYPOINT ["/bin/bash", "/home/user/app/start.sh"]

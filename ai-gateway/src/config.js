const os = require('os');

const toPositiveInt = (value, fallback) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const toBoolean = (value, fallback) => {
    if (value === undefined || value === '') return fallback;
    return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
};

const normalizeBaseUrl = (url, fallback) => {
    const raw = (url || fallback || '').trim();
    return raw.replace(/\/+$/, '');
};

function loadConfig(env = process.env) {
    return {
        port: toPositiveInt(env.PORT, 7860),
        host: (env.HOST || '0.0.0.0').trim(),
        ollamaHost: normalizeBaseUrl(env.OLLAMA_HOST, 'http://127.0.0.1:11434'),
        // Exact requested models with quantization for 16GB RAM CPU Basic HF Spaces
        textModel: (env.OLLAMA_TEXT_MODEL || 'qwen2.5:7b-instruct-q4_K_M').trim(),
        visionModel: (env.OLLAMA_VISION_MODEL || 'hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M').trim(),
        apiKey: (env.AI_GATEWAY_API_KEY || '').trim(),
        // Memory & inference bounds optimized for 2 vCPU / 16 GB RAM
        textNumCtx: toPositiveInt(env.AI_TEXT_NUM_CTX, 2048),
        visionNumCtx: toPositiveInt(env.AI_VISION_NUM_CTX, 2048),
        maxPredictTokens: toPositiveInt(env.AI_MAX_PREDICT_TOKENS, 1024),
        numThread: toPositiveInt(env.AI_NUM_THREAD, Math.max(2, Math.min(os.cpus().length || 2, 8))),
        keepAlive: (env.AI_KEEP_ALIVE || '5m').trim(),
        requestTimeoutMs: toPositiveInt(env.AI_REQUEST_TIMEOUT_MS, 180000),
        unloadTimeoutMs: toPositiveInt(env.AI_UNLOAD_TIMEOUT_MS, 15000),
        maxQueueSize: toPositiveInt(env.AI_QUEUE_MAX_SIZE, 12),
        maxBodyBytes: toPositiveInt(env.AI_MAX_BODY_BYTES, 8 * 1024 * 1024),
        autoPullModels: toBoolean(env.AI_AUTO_PULL, true),
        environment: (env.AI_ENVIRONMENT || (env.SPACE_ID ? 'huggingface-spaces' : 'local')).trim()
    };
}

module.exports = { loadConfig };

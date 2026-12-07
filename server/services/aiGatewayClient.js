class AiGatewayClientError extends Error {
    constructor(message, { statusCode = 502, code = 'AI_GATEWAY_ERROR', retryable = false } = {}) {
        super(message);
        this.name = 'AiGatewayClientError';
        this.statusCode = statusCode;
        this.code = code;
        this.retryable = retryable;
    }
}

const toPositiveInt = (val, fallback) => {
    const n = Number.parseInt(val, 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
};

const stripTrailingSlash = (url) => String(url || '').trim().replace(/\/+$/, '');

function resolveAiGatewayConfig(env = process.env) {
    const rawMode = String(env.AI_GATEWAY_MODE || '').trim().toLowerCase();
    const explicitUrl = stripTrailingSlash(env.AI_GATEWAY_URL);
    const localUrl = stripTrailingSlash(env.AI_GATEWAY_LOCAL_URL || 'http://127.0.0.1:7860');
    const hfUrl = stripTrailingSlash(env.AI_GATEWAY_HF_URL);

    let mode = 'local';
    let baseUrl = localUrl;

    if (explicitUrl) {
        baseUrl = explicitUrl;
        mode = explicitUrl.includes('.hf.space') || rawMode === 'hf' || rawMode === 'huggingface'
            ? 'huggingface'
            : (rawMode || 'custom');
    } else if (rawMode === 'hf' || rawMode === 'huggingface') {
        mode = 'huggingface';
        baseUrl = hfUrl;
    } else if (rawMode === 'local') {
        mode = 'local';
        baseUrl = localUrl;
    } else if (hfUrl && env.NODE_ENV === 'production') {
        mode = 'huggingface';
        baseUrl = hfUrl;
    }

    return {
        mode,
        baseUrl,
        apiKey: String(env.AI_GATEWAY_API_KEY || '').trim(),
        hfToken: String(env.HF_TOKEN || env.AI_HF_TOKEN || '').trim(),
        timeoutMs: toPositiveInt(env.AI_TIMEOUT_MS, 180000),
        healthTimeoutMs: toPositiveInt(env.AI_HEALTH_TIMEOUT_MS, 8000),
        coldStartRetries: toPositiveInt(env.AI_COLD_START_RETRIES, 2),
        coldStartDelayMs: toPositiveInt(env.AI_COLD_START_DELAY_MS, 3000)
    };
}

function buildAuthHeaders(config) {
    const headers = { 'Content-Type': 'application/json' };
    if (config.apiKey) {
        headers['x-ai-api-key'] = config.apiKey;
    }
    if (config.hfToken) {
        // Required when calling a Private Hugging Face Space
        headers.Authorization = `Bearer ${config.hfToken}`;
    } else if (config.apiKey) {
        headers.Authorization = `Bearer ${config.apiKey}`;
    }
    return headers;
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createAiGatewayClient(env = process.env, { fetchImpl = global.fetch } = {}) {
    const getConfig = () => resolveAiGatewayConfig(env);

    async function request(pathname, { method = 'GET', body = null, timeoutMs = null, allowColdStartRetry = true } = {}) {
        const config = getConfig();
        if (!config.baseUrl) {
            throw new AiGatewayClientError(
                'AI Gateway chưa được cấu hình endpoint (thiếu AI_GATEWAY_URL hoặc AI_GATEWAY_HF_URL).',
                { statusCode: 503, code: 'AI_NOT_CONFIGURED' }
            );
        }

        const effectiveTimeout = timeoutMs || (method === 'GET' ? config.healthTimeoutMs : config.timeoutMs);
        const maxAttempts = allowColdStartRetry ? config.coldStartRetries + 1 : 1;
        const url = `${config.baseUrl}${pathname}`;
        const headers = buildAuthHeaders(config);

        let lastError = null;

        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), effectiveTimeout);

            try {
                const res = await fetchImpl(url, {
                    method,
                    headers,
                    body: body ? JSON.stringify(body) : undefined,
                    signal: controller.signal
                });

                const contentType = res.headers?.get?.('content-type') || '';
                const parsed = contentType.includes('application/json')
                    ? await res.json().catch(() => null)
                    : await res.text().catch(() => '');

                if (res.ok) {
                    return parsed;
                }

                // Cold start / Space waking / transient gateway error
                const isColdStartStatus = res.status === 502 || res.status === 503 || res.status === 504;
                const isQueueFull = parsed?.code === 'QUEUE_FULL';
                const message = (typeof parsed === 'object' && parsed?.message)
                    ? parsed.message
                    : (isColdStartStatus
                        ? 'Máy chủ AI đang khởi động lại (cold start) hoặc chuyển đổi mô hình. Vui lòng thử lại sau ít giây.'
                        : `AI Gateway trả về lỗi HTTP ${res.status}.`);

                lastError = new AiGatewayClientError(message, {
                    statusCode: res.status,
                    code: (typeof parsed === 'object' && parsed?.code) || (isColdStartStatus ? 'AI_COLD_START' : 'AI_UPSTREAM_ERROR'),
                    retryable: isColdStartStatus && !isQueueFull
                });

                if (lastError.retryable && attempt < maxAttempts) {
                    await delay(config.coldStartDelayMs * attempt);
                    continue;
                }

                throw lastError;
            } catch (err) {
                if (err instanceof AiGatewayClientError) {
                    throw err;
                }

                const isTimeout = err && err.name === 'AbortError';
                lastError = new AiGatewayClientError(
                    isTimeout
                        ? `Yêu cầu AI vượt quá thời gian chờ (${Math.round(effectiveTimeout / 1000)}s). Mô hình đang xử lý trên CPU, hãy thử lại với đầu vào ngắn gọn hơn.`
                        : `Không thể kết nối tới AI Gateway (${config.mode}): ${err.message}`,
                    {
                        statusCode: isTimeout ? 504 : 503,
                        code: isTimeout ? 'AI_TIMEOUT' : 'AI_UNREACHABLE',
                        retryable: !isTimeout
                    }
                );

                if (lastError.retryable && attempt < maxAttempts) {
                    await delay(config.coldStartDelayMs * attempt);
                    continue;
                }

                throw lastError;
            } finally {
                clearTimeout(timer);
            }
        }

        throw lastError;
    }

    return {
        getConfig,
        getStatus: () => request('/v1/status', { method: 'GET', allowColdStartRetry: false }),
        getHealth: () => request('/health', { method: 'GET', allowColdStartRetry: false }),
        searchSets: (payload) => request('/v1/ai/search-sets', { method: 'POST', body: payload }),
        explainQuestion: (payload) => request('/v1/ai/explain-question', { method: 'POST', body: payload }),
        generateSimilar: (payload) => request('/v1/ai/generate-similar', { method: 'POST', body: payload }),
        generateFromImage: (payload) => request('/v1/ai/vision-questions', { method: 'POST', body: payload })
    };
}

module.exports = {
    AiGatewayClientError,
    resolveAiGatewayConfig,
    createAiGatewayClient
};

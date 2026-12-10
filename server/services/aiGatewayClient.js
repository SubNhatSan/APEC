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
        mode = rawMode === 'zerogpu'
            ? 'zerogpu'
            : (explicitUrl.includes('.hf.space') || rawMode === 'hf' || rawMode === 'huggingface'
                ? 'huggingface'
                : (rawMode || 'custom'));
    } else if (rawMode === 'zerogpu') {
        mode = 'zerogpu';
        baseUrl = hfUrl;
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

function parseGradioSseResponse(sseText) {
    const blocks = String(sseText || '').split(/\r?\n\r?\n/);
    let completeData = '';
    let errorData = '';

    for (const block of blocks) {
        const lines = block.split(/\r?\n/);
        let eventName = '';
        const dataLines = [];
        for (const line of lines) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (eventName === 'complete' && dataLines.length) {
            completeData = dataLines.join('\n');
        } else if (eventName === 'error') {
            errorData = dataLines.join('\n') || 'Unknown error';
        }
    }

    if (errorData && !completeData) {
        throw new AiGatewayClientError(
            `Hugging Face ZeroGPU báo lỗi xử lý: ${errorData}`,
            { statusCode: 502, code: 'ZEROGPU_INFERENCE_ERROR' }
        );
    }

    const lastData = completeData;

    if (!lastData) {
        throw new AiGatewayClientError('Không nhận được dữ liệu phản hồi từ Hugging Face ZeroGPU.', {
            statusCode: 502,
            code: 'EMPTY_ZEROGPU_RESPONSE'
        });
    }

    let arr;
    try {
        arr = JSON.parse(lastData);
    } catch (_) {
        throw new AiGatewayClientError('Phản hồi SSE từ Gradio không đúng định dạng JSON.', {
            statusCode: 502,
            code: 'INVALID_GRADIO_SSE'
        });
    }

    const firstItem = Array.isArray(arr) ? arr[0] : arr;
    const envelope = typeof firstItem === 'string' ? JSON.parse(firstItem) : firstItem;

    if (!envelope || envelope.ok === false) {
        throw new AiGatewayClientError(envelope?.message || 'Lỗi xử lý AI trên ZeroGPU.', {
            statusCode: envelope?.statusCode || 502,
            code: envelope?.code || 'ZEROGPU_ERROR'
        });
    }

    return envelope.result;
}

function createAiGatewayClient(env = process.env, { fetchImpl = global.fetch } = {}) {
    const getConfig = () => resolveAiGatewayConfig(env);

    async function requestGradio(apiName, payload) {
        const config = getConfig();
        if (!config.baseUrl) {
            throw new AiGatewayClientError(
                'AI Gateway ZeroGPU chưa được cấu hình (thiếu AI_GATEWAY_HF_URL hoặc AI_GATEWAY_URL).',
                { statusCode: 503, code: 'AI_NOT_CONFIGURED' }
            );
        }

        const headers = { 'Content-Type': 'application/json' };
        if (config.hfToken) {
            headers.Authorization = `Bearer ${config.hfToken}`;
        }

        const maxAttempts = config.coldStartRetries + 1;
        let lastError = null;

        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), config.timeoutMs);

            try {
                // Step 1: Submit job to Gradio ZeroGPU queue
                const submitRes = await fetchImpl(`${config.baseUrl}/gradio_api/call/${apiName}`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        data: [config.apiKey || '', JSON.stringify(payload || {})]
                    }),
                    signal: controller.signal
                });

                if (!submitRes.ok) {
                    const isCold = submitRes.status === 502 || submitRes.status === 503 || submitRes.status === 504;
                    lastError = new AiGatewayClientError(
                        isCold
                            ? 'Máy chủ AI trên Hugging Face đang khởi động (cold start). Vui lòng thử lại sau ít giây.'
                            : `ZeroGPU Space trả về lỗi HTTP ${submitRes.status}.`,
                        { statusCode: submitRes.status, code: isCold ? 'AI_COLD_START' : 'AI_UPSTREAM_ERROR', retryable: isCold }
                    );
                    if (lastError.retryable && attempt < maxAttempts) {
                        await delay(config.coldStartDelayMs * attempt);
                        continue;
                    }
                    throw lastError;
                }

                const submitData = await submitRes.json();
                const eventId = submitData?.event_id;
                if (!eventId) {
                    throw new AiGatewayClientError('Không nhận được event_id từ Gradio ZeroGPU.', {
                        statusCode: 502,
                        code: 'MISSING_EVENT_ID'
                    });
                }

                // Step 2: Read SSE stream result
                const resultRes = await fetchImpl(`${config.baseUrl}/gradio_api/call/${apiName}/${eventId}`, {
                    method: 'GET',
                    headers: config.hfToken ? { Authorization: `Bearer ${config.hfToken}` } : {},
                    signal: controller.signal
                });

                if (!resultRes.ok) {
                    throw new AiGatewayClientError(`Không thể đọc kết quả từ ZeroGPU (HTTP ${resultRes.status}).`, {
                        statusCode: resultRes.status,
                        code: 'ZEROGPU_RESULT_ERROR'
                    });
                }

                const sseText = await resultRes.text();
                return parseGradioSseResponse(sseText);
            } catch (err) {
                if (err instanceof AiGatewayClientError) throw err;
                const isTimeout = err && err.name === 'AbortError';
                lastError = new AiGatewayClientError(
                    isTimeout
                        ? `Yêu cầu AI vượt quá thời gian chờ (${Math.round(config.timeoutMs / 1000)}s).`
                        : `Không thể kết nối tới ZeroGPU Space: ${err.message}`,
                    { statusCode: isTimeout ? 504 : 503, code: isTimeout ? 'AI_TIMEOUT' : 'AI_UNREACHABLE', retryable: !isTimeout }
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

    async function getGradioHealth() {
        const config = getConfig();
        if (!config.baseUrl) {
            throw new AiGatewayClientError('Thiếu AI_GATEWAY_HF_URL.', { statusCode: 503, code: 'AI_NOT_CONFIGURED' });
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), config.healthTimeoutMs);
        try {
            const res = await fetchImpl(`${config.baseUrl}/gradio_api/info`, {
                method: 'GET',
                headers: config.hfToken ? { Authorization: `Bearer ${config.hfToken}` } : {},
                signal: controller.signal
            });
            return {
                status: res.ok ? 'ok' : 'warming',
                ollamaReachable: res.ok,
                activeModel: null,
                queueLength: 0,
                models: {
                    text: 'Qwen/Qwen2.5-7B-Instruct',
                    vision: 'Qwen/Qwen2-VL-7B-Instruct'
                }
            };
        } finally {
            clearTimeout(timer);
        }
    }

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

    const isZeroGpu = () => getConfig().mode === 'zerogpu';

    return {
        getConfig,
        getStatus: () => (isZeroGpu() ? getGradioHealth() : request('/v1/status', { method: 'GET', allowColdStartRetry: false })),
        getHealth: () => (isZeroGpu() ? getGradioHealth() : request('/health', { method: 'GET', allowColdStartRetry: false })),
        searchSets: (payload) => (isZeroGpu() ? requestGradio('search_sets', payload) : request('/v1/ai/search-sets', { method: 'POST', body: payload })),
        explainQuestion: (payload) => (isZeroGpu() ? requestGradio('explain_question', payload) : request('/v1/ai/explain-question', { method: 'POST', body: payload })),
        generateSimilar: (payload) => (isZeroGpu() ? requestGradio('generate_similar', payload) : request('/v1/ai/generate-similar', { method: 'POST', body: payload })),
        generateFromImage: (payload) => (isZeroGpu() ? requestGradio('vision_questions', payload) : request('/v1/ai/vision-questions', { method: 'POST', body: payload }))
    };
}

module.exports = {
    AiGatewayClientError,
    resolveAiGatewayConfig,
    createAiGatewayClient
};

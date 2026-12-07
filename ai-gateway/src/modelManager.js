const { ALLOWED_DIFFICULTIES } = require('./prompts');

class GatewayError extends Error {
    constructor(message, { statusCode = 500, code = 'AI_GATEWAY_ERROR', details = null } = {}) {
        super(message);
        this.name = 'GatewayError';
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
    }
}

function extractJsonObject(rawText) {
    if (!rawText || typeof rawText !== 'string') {
        throw new GatewayError('Mô hình AI không trả về dữ liệu văn bản.', {
            statusCode: 502,
            code: 'EMPTY_MODEL_RESPONSE'
        });
    }

    const trimmed = rawText.trim();
    const candidates = [trimmed];

    const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fencedMatch && fencedMatch[1]) {
        candidates.push(fencedMatch[1].trim());
    }

    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
        candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
    }

    for (const candidate of candidates) {
        try {
            const parsed = JSON.parse(candidate);
            if (parsed && typeof parsed === 'object') {
                return parsed;
            }
        } catch (_) {
            // Try next candidate
        }
    }

    throw new GatewayError('Không thể phân tích JSON hợp lệ từ phản hồi của mô hình AI.', {
        statusCode: 502,
        code: 'INVALID_MODEL_JSON',
        details: trimmed.slice(0, 400)
    });
}

function normalizeGeneratedQuestion(raw, fallbackTopic = 'Khác', fallbackDifficulty = 'medium') {
    if (!raw || typeof raw !== 'object') return null;

    const questionText = String(raw.questionText || raw.question || '').trim();
    if (!questionText) return null;

    let options = Array.isArray(raw.options)
        ? raw.options.map((opt) => String(opt || '').trim()).filter(Boolean)
        : [];

    if (options.length < 4 && raw.options && typeof raw.options === 'object') {
        options = ['A', 'B', 'C', 'D']
            .map((key) => String(raw.options[key] || '').trim())
            .filter(Boolean);
    }

    if (options.length < 4) return null;
    options = options.slice(0, 4);

    let correctAnswer = String(raw.correctAnswer || raw.answer || '').trim();
    const letterIndex = ['A', 'B', 'C', 'D'].indexOf(correctAnswer.toUpperCase());
    if (letterIndex !== -1 && !options.includes(correctAnswer)) {
        correctAnswer = options[letterIndex];
    } else if (!options.includes(correctAnswer)) {
        const prefixMatch = correctAnswer.match(/^([A-D])[.):\s-]+(.+)$/i);
        if (prefixMatch) {
            const stripped = prefixMatch[2].trim();
            correctAnswer = options.find((o) => o === stripped) || options[['A', 'B', 'C', 'D'].indexOf(prefixMatch[1].toUpperCase())] || options[0];
        } else {
            const fuzzy = options.find((o) => o.toLowerCase() === correctAnswer.toLowerCase());
            correctAnswer = fuzzy || options[0];
        }
    }

    const rawDiff = String(raw.difficulty || fallbackDifficulty || 'medium').toLowerCase().trim();
    const difficulty = ALLOWED_DIFFICULTIES.includes(rawDiff) ? rawDiff : 'medium';

    return {
        questionText,
        options,
        correctAnswer,
        difficulty,
        topic: String(raw.topic || fallbackTopic || 'Khác').trim() || 'Khác',
        explanation: String(raw.explanation || '').trim()
    };
}

class ModelManager {
    constructor(config, { fetchImpl = global.fetch } = {}) {
        this.config = config;
        this.fetch = fetchImpl;
        this.activeModel = null;
        this.state = 'idle'; // idle | switching | pulling | inferring
        this.activeRole = null; // text | vision | null
        this.queue = [];
        this.processing = false;
        this.stats = {
            totalRequests: 0,
            totalSwitches: 0,
            totalUnloads: 0,
            lastInferenceMs: null,
            lastError: null
        };
    }

    getModelForRole(role) {
        if (role === 'vision') return this.config.visionModel;
        return this.config.textModel;
    }

    getStatus() {
        return {
            environment: this.config.environment,
            state: this.state,
            activeModel: this.activeModel,
            activeRole: this.activeRole,
            queueLength: this.queue.length,
            maxQueueSize: this.config.maxQueueSize,
            models: {
                text: this.config.textModel,
                vision: this.config.visionModel
            },
            limits: {
                maxLoadedModels: 1,
                textNumCtx: this.config.textNumCtx,
                visionNumCtx: this.config.visionNumCtx,
                maxPredictTokens: this.config.maxPredictTokens,
                keepAlive: this.config.keepAlive
            },
            stats: { ...this.stats }
        };
    }

    async fetchWithTimeout(url, options, timeoutMs) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            return await this.fetch(url, { ...options, signal: controller.signal });
        } catch (err) {
            if (err && err.name === 'AbortError') {
                throw new GatewayError(`Yêu cầu AI vượt quá thời gian chờ (${Math.round(timeoutMs / 1000)}s).`, {
                    statusCode: 504,
                    code: 'INFERENCE_TIMEOUT'
                });
            }
            throw new GatewayError(`Không thể kết nối tới Ollama tại ${this.config.ollamaHost}: ${err.message}`, {
                statusCode: 503,
                code: 'OLLAMA_UNREACHABLE'
            });
        } finally {
            clearTimeout(timer);
        }
    }

    async checkOllamaHealth() {
        try {
            const res = await this.fetchWithTimeout(`${this.config.ollamaHost}/api/ps`, { method: 'GET' }, 4000);
            if (!res.ok) return { reachable: false, loadedModels: [] };
            const data = await res.json();
            const loadedModels = Array.isArray(data?.models) ? data.models.map((m) => m.name || m.model) : [];
            if (loadedModels.length === 1 && !this.processing) {
                this.activeModel = loadedModels[0];
            } else if (loadedModels.length === 0 && !this.processing) {
                this.activeModel = null;
                this.activeRole = null;
            }
            return { reachable: true, loadedModels };
        } catch (_) {
            return { reachable: false, loadedModels: [] };
        }
    }

    async unloadModel(modelName) {
        if (!modelName) return;
        this.state = 'switching';
        try {
            const res = await this.fetchWithTimeout(
                `${this.config.ollamaHost}/api/generate`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model: modelName,
                        prompt: '',
                        stream: false,
                        keep_alive: 0
                    })
                },
                this.config.unloadTimeoutMs
            );
            if (res.ok) {
                this.stats.totalUnloads += 1;
            }
        } catch (err) {
            // Best-effort unload; OLLAMA_MAX_LOADED_MODELS=1 acts as second safety net
            console.warn(`[AI Gateway] Unload warning for ${modelName}:`, err.message);
        } finally {
            if (this.activeModel === modelName) {
                this.activeModel = null;
                this.activeRole = null;
            }
        }
    }

    async ensureExclusiveModel(role) {
        const targetModel = this.getModelForRole(role);

        // Query /api/ps to catch any externally loaded model and evict anything != targetModel
        const ps = await this.checkOllamaHealth();
        const modelsToUnload = new Set();
        if (this.activeModel && this.activeModel !== targetModel) {
            modelsToUnload.add(this.activeModel);
        }
        for (const loaded of ps.loadedModels) {
            if (loaded && loaded !== targetModel) {
                modelsToUnload.add(loaded);
            }
        }

        if (modelsToUnload.size > 0) {
            this.stats.totalSwitches += 1;
            for (const oldModel of modelsToUnload) {
                await this.unloadModel(oldModel);
            }
        }

        return targetModel;
    }

    async pullModelIfAllowed(modelName) {
        if (!this.config.autoPullModels) {
            throw new GatewayError(`Mô hình "${modelName}" chưa được tải sẵn trong Ollama.`, {
                statusCode: 503,
                code: 'MODEL_NOT_INSTALLED'
            });
        }
        this.state = 'pulling';
        const res = await this.fetchWithTimeout(
            `${this.config.ollamaHost}/api/pull`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: modelName, stream: false })
            },
            Math.max(this.config.requestTimeoutMs * 3, 600000)
        );
        if (!res.ok) {
            const errText = await res.text().catch(() => '');
            throw new GatewayError(`Không thể tải mô hình "${modelName}": ${errText || res.status}`, {
                statusCode: 502,
                code: 'MODEL_PULL_FAILED'
            });
        }
    }

    async invokeChat({ role, system, user, images = [], temperature = 0.2, maxTokens }) {
        return this.enqueue(async () => {
            const startedAt = Date.now();
            this.stats.totalRequests += 1;
            const targetModel = await this.ensureExclusiveModel(role);

            const numCtx = role === 'vision' ? this.config.visionNumCtx : this.config.textNumCtx;
            const numPredict = Math.min(maxTokens || this.config.maxPredictTokens, this.config.maxPredictTokens);

            const messages = [];
            if (system) messages.push({ role: 'system', content: system });
            const userMessage = { role: 'user', content: user };
            if (Array.isArray(images) && images.length > 0) {
                userMessage.images = images;
            }
            messages.push(userMessage);

            const payload = {
                model: targetModel,
                messages,
                stream: false,
                format: 'json',
                keep_alive: this.config.keepAlive,
                options: {
                    num_ctx: numCtx,
                    num_predict: numPredict,
                    num_thread: this.config.numThread,
                    temperature
                }
            };

            const executeOnce = async () => {
                this.state = 'inferring';
                this.activeModel = targetModel;
                this.activeRole = role;
                return this.fetchWithTimeout(
                    `${this.config.ollamaHost}/api/chat`,
                    {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                    },
                    this.config.requestTimeoutMs
                );
            };

            let res = await executeOnce();
            if (res.status === 404) {
                await this.pullModelIfAllowed(targetModel);
                res = await executeOnce();
            }

            if (!res.ok) {
                const bodyText = await res.text().catch(() => '');
                throw new GatewayError(`Ollama trả về lỗi (${res.status}): ${bodyText.slice(0, 300)}`, {
                    statusCode: 502,
                    code: 'OLLAMA_INFERENCE_ERROR'
                });
            }

            const data = await res.json();
            const content = data?.message?.content || data?.response || '';
            const parsed = extractJsonObject(content);

            const durationMs = Date.now() - startedAt;
            this.stats.lastInferenceMs = durationMs;
            this.stats.lastError = null;

            return {
                data: parsed,
                model: targetModel,
                role,
                durationMs
            };
        });
    }

    enqueue(taskFn) {
        if (this.queue.length >= this.config.maxQueueSize) {
            return Promise.reject(
                new GatewayError('Hàng đợi AI đang quá tải, vui lòng thử lại sau ít giây.', {
                    statusCode: 503,
                    code: 'QUEUE_FULL'
                })
            );
        }

        return new Promise((resolve, reject) => {
            this.queue.push({ taskFn, resolve, reject });
            this.drainQueue();
        });
    }

    async drainQueue() {
        if (this.processing) return;
        this.processing = true;

        while (this.queue.length > 0) {
            const next = this.queue.shift();
            try {
                const result = await next.taskFn();
                next.resolve(result);
            } catch (err) {
                this.stats.lastError = err.message;
                next.reject(err);
            } finally {
                this.state = 'idle';
            }
        }

        this.processing = false;
    }
}

module.exports = {
    GatewayError,
    ModelManager,
    extractJsonObject,
    normalizeGeneratedQuestion
};

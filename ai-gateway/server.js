const http = require('http');
const crypto = require('crypto');
const { loadConfig } = require('./src/config');
const {
    GatewayError,
    ModelManager,
    normalizeGeneratedQuestion
} = require('./src/modelManager');
const {
    buildSearchSetsPrompt,
    buildExplainQuestionPrompt,
    buildSimilarQuestionsPrompt,
    buildVisionQuestionsPrompt
} = require('./src/prompts');

function timingSafeMatch(provided, expected) {
    if (!expected) return true;
    if (!provided || typeof provided !== 'string') return false;
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

function sendJson(res, statusCode, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body)
    });
    res.end(body);
}

function readJsonBody(req, maxBytes) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;

        req.on('data', (chunk) => {
            total += chunk.length;
            if (total > maxBytes) {
                req.destroy();
                reject(new GatewayError('Dữ liệu gửi lên vượt quá giới hạn dung lượng cho phép.', {
                    statusCode: 413,
                    code: 'PAYLOAD_TOO_LARGE'
                }));
                return;
            }
            chunks.push(chunk);
        });

        req.on('end', () => {
            if (chunks.length === 0) {
                resolve({});
                return;
            }
            try {
                const raw = Buffer.concat(chunks).toString('utf8');
                resolve(JSON.parse(raw));
            } catch (_) {
                reject(new GatewayError('Payload JSON không hợp lệ.', {
                    statusCode: 400,
                    code: 'INVALID_JSON'
                }));
            }
        });

        req.on('error', (err) => {
            reject(new GatewayError(`Lỗi đọc dữ liệu request: ${err.message}`, {
                statusCode: 400,
                code: 'REQUEST_READ_ERROR'
            }));
        });
    });
}

function extractApiKey(req) {
    const headerKey = req.headers['x-ai-api-key'];
    if (typeof headerKey === 'string' && headerKey.trim()) {
        return headerKey.trim();
    }
    const auth = req.headers.authorization;
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
        return auth.slice(7).trim();
    }
    return '';
}

function stripDataUrlPrefix(base64) {
    return String(base64 || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
}

function createGatewayServer(customConfig = null, options = {}) {
    const config = customConfig || loadConfig();
    const manager = options.manager || new ModelManager(config, options);

    const server = http.createServer(async (req, res) => {
        const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
        const pathname = url.pathname;
        const method = req.method || 'GET';

        try {
            // Fast unauthenticated health check for Hugging Face Spaces & Render probes
            if (method === 'GET' && (pathname === '/' || pathname === '/health' || pathname === '/healthz')) {
                const ollama = await manager.checkOllamaHealth();
                return sendJson(res, 200, {
                    status: 'ok',
                    service: 'apec-ai-gateway',
                    ollamaReachable: ollama.reachable,
                    loadedModels: ollama.loadedModels,
                    ...manager.getStatus()
                });
            }

            // Authenticate all /v1/* endpoints when AI_GATEWAY_API_KEY is configured
            if (config.apiKey && !timingSafeMatch(extractApiKey(req), config.apiKey)) {
                return sendJson(res, 401, {
                    code: 'UNAUTHORIZED',
                    message: 'API key của AI Gateway không hợp lệ hoặc bị thiếu.'
                });
            }

            if (method === 'GET' && pathname === '/v1/status') {
                const ollama = await manager.checkOllamaHealth();
                return sendJson(res, 200, {
                    status: ollama.reachable ? 'ready' : 'warming',
                    ollamaReachable: ollama.reachable,
                    loadedModels: ollama.loadedModels,
                    ...manager.getStatus()
                });
            }

            if (method === 'POST' && pathname === '/v1/ai/search-sets') {
                const body = await readJsonBody(req, config.maxBodyBytes);
                const query = String(body.query || '').trim();
                const sets = Array.isArray(body.sets) ? body.sets : [];

                if (!query) {
                    throw new GatewayError('Vui lòng nhập nội dung cần tìm kiếm.', {
                        statusCode: 400,
                        code: 'MISSING_QUERY'
                    });
                }

                const prompt = buildSearchSetsPrompt({ query, sets });
                const result = await manager.invokeChat({
                    role: 'text',
                    system: prompt.system,
                    user: prompt.user,
                    temperature: 0.15,
                    maxTokens: 256
                });

                const validIds = new Set(sets.map((s) => String(s.id || s._id)));
                const rankedSetIds = Array.isArray(result.data.rankedSetIds)
                    ? result.data.rankedSetIds.map((id) => String(id)).filter((id) => validIds.has(id))
                    : [];

                return sendJson(res, 200, {
                    normalizedIntent: String(result.data.normalizedIntent || query).trim(),
                    detectedTopics: Array.isArray(result.data.detectedTopics)
                        ? result.data.detectedTopics.map((t) => String(t).trim()).filter(Boolean).slice(0, 3)
                        : [],
                    keywords: Array.isArray(result.data.keywords)
                        ? result.data.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 8)
                        : [],
                    difficulty: String(result.data.difficulty || 'any').trim(),
                    rankedSetIds,
                    summary: String(result.data.summary || '').trim(),
                    model: result.model,
                    durationMs: result.durationMs
                });
            }

            if (method === 'POST' && pathname === '/v1/ai/explain-question') {
                const body = await readJsonBody(req, config.maxBodyBytes);
                const questionText = String(body.questionText || '').trim();
                const optionsList = Array.isArray(body.options) ? body.options.map((o) => String(o || '').trim()) : [];
                const correctAnswer = String(body.correctAnswer || '').trim();
                const topic = String(body.topic || 'Khác').trim();

                if (!questionText || optionsList.length < 2 || !correctAnswer) {
                    throw new GatewayError('Cần cung cấp nội dung câu hỏi, các phương án và đáp án đúng.', {
                        statusCode: 400,
                        code: 'INVALID_QUESTION_INPUT'
                    });
                }

                const prompt = buildExplainQuestionPrompt({
                    questionText,
                    options: optionsList,
                    correctAnswer,
                    topic
                });

                const result = await manager.invokeChat({
                    role: 'text',
                    system: prompt.system,
                    user: prompt.user,
                    temperature: 0.25,
                    maxTokens: 512
                });

                return sendJson(res, 200, {
                    explanation: String(result.data.explanation || '').trim(),
                    keyConcept: String(result.data.keyConcept || '').trim(),
                    tip: String(result.data.tip || '').trim(),
                    model: result.model,
                    durationMs: result.durationMs
                });
            }

            if (method === 'POST' && pathname === '/v1/ai/generate-similar') {
                const body = await readJsonBody(req, config.maxBodyBytes);
                const questionText = String(body.questionText || '').trim();
                const optionsList = Array.isArray(body.options) ? body.options.map((o) => String(o || '').trim()) : [];
                const correctAnswer = String(body.correctAnswer || '').trim();
                const topic = String(body.topic || 'Khác').trim();
                const difficulty = String(body.difficulty || 'medium').trim();
                const count = Math.min(Math.max(Number(body.count) || 3, 1), 5);

                if (!questionText) {
                    throw new GatewayError('Vui lòng cung cấp câu hỏi mẫu hoặc chủ đề đầu vào.', {
                        statusCode: 400,
                        code: 'MISSING_SEED_QUESTION'
                    });
                }

                const prompt = buildSimilarQuestionsPrompt({
                    questionText,
                    options: optionsList,
                    correctAnswer,
                    topic,
                    difficulty,
                    count
                });

                const result = await manager.invokeChat({
                    role: 'text',
                    system: prompt.system,
                    user: prompt.user,
                    temperature: 0.45,
                    maxTokens: 1024
                });

                const rawList = Array.isArray(result.data.questions) ? result.data.questions : [];
                const questions = rawList
                    .map((item) => normalizeGeneratedQuestion(item, topic, difficulty))
                    .filter(Boolean)
                    .slice(0, count);

                if (questions.length === 0) {
                    throw new GatewayError('Mô hình AI chưa sinh được câu hỏi hợp lệ. Vui lòng thử lại.', {
                        statusCode: 502,
                        code: 'EMPTY_GENERATED_QUESTIONS'
                    });
                }

                return sendJson(res, 200, {
                    questions,
                    model: result.model,
                    durationMs: result.durationMs
                });
            }

            if (method === 'POST' && pathname === '/v1/ai/vision-questions') {
                const body = await readJsonBody(req, config.maxBodyBytes);
                const imageBase64 = stripDataUrlPrefix(body.imageBase64);
                const topic = String(body.topic || '').trim();
                const difficulty = String(body.difficulty || 'medium').trim();
                const count = Math.min(Math.max(Number(body.count) || 3, 1), 5);
                const instructions = String(body.instructions || '').trim();

                if (!imageBase64) {
                    throw new GatewayError('Vui lòng tải lên hình ảnh hợp lệ (base64).', {
                        statusCode: 400,
                        code: 'MISSING_IMAGE'
                    });
                }

                const prompt = buildVisionQuestionsPrompt({
                    topic,
                    difficulty,
                    count,
                    instructions
                });

                const result = await manager.invokeChat({
                    role: 'vision',
                    system: prompt.system,
                    user: prompt.user,
                    images: [imageBase64],
                    temperature: 0.3,
                    maxTokens: 1024
                });

                const detectedTopic = String(result.data.detectedTopic || topic || 'Khác').trim();
                const rawList = Array.isArray(result.data.questions) ? result.data.questions : [];
                const questions = rawList
                    .map((item) => normalizeGeneratedQuestion(item, detectedTopic, difficulty))
                    .filter(Boolean)
                    .slice(0, count);

                if (questions.length === 0) {
                    throw new GatewayError('VLM chưa trích xuất được câu hỏi hợp lệ từ hình ảnh này. Hãy thử ảnh rõ nét hơn.', {
                        statusCode: 502,
                        code: 'EMPTY_VISION_QUESTIONS'
                    });
                }

                return sendJson(res, 200, {
                    imageSummary: String(result.data.imageSummary || '').trim(),
                    detectedTopic,
                    questions,
                    model: result.model,
                    durationMs: result.durationMs
                });
            }

            return sendJson(res, 404, {
                code: 'NOT_FOUND',
                message: `Không tìm thấy endpoint ${method} ${pathname}`
            });
        } catch (err) {
            const statusCode = err instanceof GatewayError ? err.statusCode : 500;
            const code = err instanceof GatewayError ? err.code : 'INTERNAL_ERROR';
            console.error(`[AI Gateway] ${method} ${pathname} -> ${statusCode} (${code}):`, err.message);
            return sendJson(res, statusCode, {
                code,
                message: err.message || 'Lỗi xử lý AI Gateway.',
                ...(err.details ? { details: err.details } : {})
            });
        }
    });

    return { server, manager, config };
}

if (require.main === module) {
    const { server, config } = createGatewayServer();
    server.listen(config.port, config.host, () => {
        console.log(`🤖 APEC AI Gateway listening on http://${config.host}:${config.port}`);
        console.log(`   Environment : ${config.environment}`);
        console.log(`   Ollama Host : ${config.ollamaHost}`);
        console.log(`   Text Model  : ${config.textModel}`);
        console.log(`   Vision Model: ${config.visionModel}`);
        console.log(`   VRAM Policy : Single active model (max_loaded=1, serialized queue)`);
    });
}

module.exports = { createGatewayServer };

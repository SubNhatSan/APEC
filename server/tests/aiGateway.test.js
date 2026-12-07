const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const {
    resolveAiGatewayConfig,
    createAiGatewayClient
} = require('../services/aiGatewayClient');
const { createAiRouter } = require('../routes/ai');

test('resolveAiGatewayConfig switches cleanly between local and huggingface via env vars', () => {
    const localCfg = resolveAiGatewayConfig({
        AI_GATEWAY_MODE: 'local',
        AI_GATEWAY_LOCAL_URL: 'http://127.0.0.1:7860/'
    });
    assert.equal(localCfg.mode, 'local');
    assert.equal(localCfg.baseUrl, 'http://127.0.0.1:7860');

    const hfCfg = resolveAiGatewayConfig({
        AI_GATEWAY_MODE: 'huggingface',
        AI_GATEWAY_HF_URL: 'https://apec-edugame-ai.hf.space/'
    });
    assert.equal(hfCfg.mode, 'huggingface');
    assert.equal(hfCfg.baseUrl, 'https://apec-edugame-ai.hf.space');

    const overrideCfg = resolveAiGatewayConfig({
        AI_GATEWAY_MODE: 'local',
        AI_GATEWAY_URL: 'https://custom-space.hf.space'
    });
    assert.equal(overrideCfg.mode, 'huggingface');
    assert.equal(overrideCfg.baseUrl, 'https://custom-space.hf.space');
});

test('aiGatewayClient retries on HF cold start 503 and sends dual auth headers', async () => {
    let calls = 0;
    let capturedHeaders = null;

    const mockFetch = async (_url, opts) => {
        calls += 1;
        capturedHeaders = opts.headers;
        if (calls === 1) {
            return {
                ok: false,
                status: 503,
                headers: new Headers({ 'content-type': 'application/json' }),
                json: async () => ({ code: 'SPACE_WAKING', message: 'Space starting' })
            };
        }
        return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({ explanation: 'Đáp án đúng vì 1+1=2.' })
        };
    };

    const client = createAiGatewayClient(
        {
            AI_GATEWAY_MODE: 'huggingface',
            AI_GATEWAY_HF_URL: 'https://demo.hf.space',
            AI_GATEWAY_API_KEY: 'gateway-key-123',
            HF_TOKEN: 'hf_private_token',
            AI_COLD_START_RETRIES: '2',
            AI_COLD_START_DELAY_MS: '10'
        },
        { fetchImpl: mockFetch }
    );

    const res = await client.explainQuestion({
        questionText: '1 + 1 = ?',
        options: ['1', '2', '3', '4'],
        correctAnswer: '2'
    });

    assert.equal(calls, 2);
    assert.equal(res.explanation, 'Đáp án đúng vì 1+1=2.');
    assert.equal(capturedHeaders['x-ai-api-key'], 'gateway-key-123');
    assert.equal(capturedHeaders.Authorization, 'Bearer hf_private_token');
});

test('AI routes handle library-search (AI + fallback) and protect Studio endpoints with JWT', async () => {
    const prevSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'test_jwt_secret_for_ai_routes_1234567890';

    const sampleSets = [
        { _id: 'set-math', title: 'Toán 12 - Đạo hàm', topic: 'Toán', description: 'Ôn tập đạo hàm cơ bản', isPublic: true },
        { _id: 'set-hist', title: 'Lịch sử Việt Nam', topic: 'Lịch sử', description: 'Kháng chiến chống Pháp', isPublic: true }
    ];

    const FakeQuestionSet = {
        find: () => ({
            populate: () => ({
                sort: async () => sampleSets
            })
        })
    };

    let shouldFailAi = false;
    const fakeAiClient = {
        getConfig: () => ({ mode: 'local', baseUrl: 'http://127.0.0.1:7860' }),
        getHealth: async () => ({ ollamaReachable: true, activeModel: 'qwen2.5:7b-instruct-q4_K_M', queueLength: 0 }),
        searchSets: async () => {
            if (shouldFailAi) throw new Error('AI offline');
            return {
                normalizedIntent: 'Ôn tập đạo hàm Toán 12',
                detectedTopics: ['Toán'],
                keywords: ['đạo hàm', 'toán 12'],
                difficulty: 'easy',
                rankedSetIds: ['set-math'],
                summary: 'Gợi ý bộ đề Toán 12 - Đạo hàm.',
                model: 'qwen2.5:7b-instruct-q4_K_M'
            };
        },
        explainQuestion: async () => ({
            explanation: 'Đạo hàm của x^2 là 2x.',
            keyConcept: 'Quy tắc lũy thừa',
            tip: 'Hạ số mũ xuống và giảm bậc đi 1.',
            model: 'qwen2.5:7b-instruct-q4_K_M'
        }),
        generateSimilar: async () => ({
            questions: [{
                questionText: 'Đạo hàm của x^3 là gì?',
                options: ['3x^2', '2x^2', 'x^2', '3x'],
                correctAnswer: '3x^2',
                difficulty: 'easy',
                topic: 'Toán',
                explanation: 'Áp dụng (x^n)\' = n*x^(n-1).'
            }],
            model: 'qwen2.5:7b-instruct-q4_K_M'
        }),
        generateFromImage: async () => ({
            imageSummary: 'Trang sách bài tập Toán',
            detectedTopic: 'Toán',
            questions: [{
                questionText: 'Giá trị của sin(30°) bằng bao nhiêu?',
                options: ['1/2', '1', '0', 'sqrt(3)/2'],
                correctAnswer: '1/2',
                difficulty: 'easy',
                topic: 'Toán',
                explanation: 'Theo bảng giá trị lượng giác đặc biệt, sin(30°) = 1/2.'
            }],
            model: 'hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M'
        })
    };

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api/ai', createAiRouter({ aiClient: fakeAiClient, QuestionSetModel: FakeQuestionSet }));

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const validToken = jwt.sign({ id: 'user-1', role: 'teacher' }, process.env.JWT_SECRET);

    try {
        // 1. Public library-search succeeds with AI
        const searchRes = await fetch(`${baseUrl}/api/ai/library-search`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: 'mình cần ôn đạo hàm toán 12' })
        });
        assert.equal(searchRes.status, 200);
        const searchBody = await searchRes.json();
        assert.equal(searchBody.aiMeta.usedAi, true);
        assert.equal(searchBody.sets[0]._id, 'set-math');

        // 2. Public library-search gracefully falls back when AI fails
        shouldFailAi = true;
        const fallbackRes = await fetch(`${baseUrl}/api/ai/library-search`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: 'lịch sử' })
        });
        assert.equal(fallbackRes.status, 200);
        const fallbackBody = await fallbackRes.json();
        assert.equal(fallbackBody.aiMeta.usedAi, false);
        assert.equal(fallbackBody.sets[0]._id, 'set-hist');

        // 3. Studio explain endpoint requires JWT
        const unauthExplain = await fetch(`${baseUrl}/api/ai/explain-question`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ questionText: 'Test', options: ['A', 'B'], correctAnswer: 'A' })
        });
        assert.equal(unauthExplain.status, 401);

        // 4. Authenticated explain, similar, vision succeed
        const explainRes = await fetch(`${baseUrl}/api/ai/explain-question`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', token: validToken },
            body: JSON.stringify({ questionText: 'Đạo hàm x^2?', options: ['2x', 'x', '2', 'x^2'], correctAnswer: '2x' })
        });
        assert.equal(explainRes.status, 200);
        assert.ok((await explainRes.json()).explanation.includes('2x'));

        const visionRes = await fetch(`${baseUrl}/api/ai/vision-questions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', token: validToken },
            body: JSON.stringify({ imageBase64: 'data:image/png;base64,AAAA', mimeType: 'image/png', count: 1 })
        });
        assert.equal(visionRes.status, 200);
        const visionBody = await visionRes.json();
        assert.equal(visionBody.questions.length, 1);
        assert.equal(visionBody.model, 'hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M');
    } finally {
        await new Promise((r) => server.close(r));
        if (prevSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = prevSecret;
    }
});


test('aiGatewayClient supports Hugging Face ZeroGPU Gradio SSE protocol', async () => {
    const mockFetch = async (url) => {
        if (url.endsWith('/gradio_api/call/explain_question')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({ event_id: 'evt-999' })
            };
        }
        if (url.endsWith('/gradio_api/call/explain_question/evt-999')) {
            const payload = JSON.stringify({
                ok: true,
                result: {
                    explanation: 'ZeroGPU giải thích: 2 + 2 = 4.',
                    keyConcept: 'Phép cộng',
                    tip: 'Cộng 2 với 2',
                    model: 'Qwen/Qwen2.5-7B-Instruct'
                }
            });
            return {
                ok: true,
                status: 200,
                text: async () => `event: complete\ndata: ${JSON.stringify([payload])}\n\n`
            };
        }
        throw new Error(`Unexpected URL: ${url}`);
    };

    const client = createAiGatewayClient(
        {
            AI_GATEWAY_MODE: 'zerogpu',
            AI_GATEWAY_HF_URL: 'https://samnc28-apec-slm.hf.space',
            AI_GATEWAY_API_KEY: 'my-secret'
        },
        { fetchImpl: mockFetch }
    );

    const res = await client.explainQuestion({
        questionText: '2 + 2 = ?',
        options: ['3', '4', '5', '6'],
        correctAnswer: '4'
    });
    assert.equal(res.explanation, 'ZeroGPU giải thích: 2 + 2 = 4.');
    assert.equal(res.model, 'Qwen/Qwen2.5-7B-Instruct');
});

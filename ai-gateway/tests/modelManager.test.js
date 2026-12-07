const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { loadConfig } = require('../src/config');
const { createGatewayServer } = require('../server');

function startMockOllama() {
    const events = [];
    let loadedModel = null;
    let activeRequests = 0;
    let maxConcurrent = 0;

    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', async () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            const body = raw ? JSON.parse(raw) : {};

            if (req.method === 'GET' && req.url === '/api/ps') {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    models: loadedModel ? [{ name: loadedModel }] : []
                }));
                return;
            }

            if (req.method === 'POST' && req.url === '/api/generate' && body.keep_alive === 0) {
                events.push({ type: 'unload', model: body.model });
                if (loadedModel === body.model) loadedModel = null;
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ done: true }));
                return;
            }

            if (req.method === 'POST' && req.url === '/api/chat') {
                activeRequests += 1;
                maxConcurrent = Math.max(maxConcurrent, activeRequests);
                events.push({ type: 'chat_start', model: body.model, hasImages: Boolean(body.messages?.some((m) => m.images?.length)) });
                loadedModel = body.model;

                // Small delay to verify serialized queue prevents concurrent execution
                await new Promise((r) => setTimeout(r, 40));

                let content;
                if (body.model.includes('VL')) {
                    content = JSON.stringify({
                        imageSummary: 'Bài tập hình học tam giác vuông',
                        detectedTopic: 'Toán',
                        questions: [
                            {
                                questionText: 'Trong tam giác vuông có hai cạnh góc vuông 3 và 4, cạnh huyền bằng bao nhiêu?',
                                options: ['5', '6', '7', '8'],
                                correctAnswer: 'A',
                                difficulty: 'easy',
                                topic: 'Toán',
                                explanation: 'Theo định lý Pythagoras: sqrt(3^2 + 4^2) = 5.'
                            }
                        ]
                    });
                } else if (JSON.stringify(body.messages).includes('Ứng viên (id|môn|tiêu đề)')) {
                    content = JSON.stringify({
                        normalizedIntent: 'Tìm bộ đề Toán cơ bản',
                        detectedTopics: ['Toán'],
                        keywords: ['toán', 'cơ bản'],
                        difficulty: 'easy',
                        rankedSetIds: ['set-1'],
                        summary: 'Tìm thấy 1 bộ đề Toán phù hợp.'
                    });
                } else if (JSON.stringify(body.messages).includes('Lời giải thích chi tiết')) {
                    content = JSON.stringify({
                        explanation: '2 + 2 = 4 theo phép cộng số tự nhiên.',
                        keyConcept: 'Phép cộng cơ bản',
                        tip: 'Đếm thêm 2 đơn vị từ 2.'
                    });
                } else {
                    content = JSON.stringify({
                        questions: [
                            {
                                questionText: 'Kết quả của 3 + 5 là bao nhiêu?',
                                options: ['6', '7', '8', '9'],
                                correctAnswer: '8',
                                difficulty: 'easy',
                                topic: 'Toán',
                                explanation: '3 cộng 5 bằng 8.'
                            }
                        ]
                    });
                }

                activeRequests -= 1;
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ message: { role: 'assistant', content } }));
                return;
            }

            res.writeHead(404);
            res.end();
        });
    });

    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            resolve({
                url: `http://127.0.0.1:${addr.port}`,
                events,
                getMaxConcurrent: () => maxConcurrent,
                close: () => new Promise((r) => server.close(r))
            });
        });
    });
}

test('AI Gateway enforces auth, single-model switching/unloading, and serialized queue', async () => {
    const mockOllama = await startMockOllama();
    const config = loadConfig({
        PORT: '0',
        OLLAMA_HOST: mockOllama.url,
        AI_GATEWAY_API_KEY: 'test-secret-key',
        OLLAMA_TEXT_MODEL: 'qwen2.5:7b-instruct-q4_K_M',
        OLLAMA_VISION_MODEL: 'hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M'
    });

    const { server } = createGatewayServer(config);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const gatewayUrl = `http://127.0.0.1:${server.address().port}`;

    try {
        // 1. Health endpoint is public
        const healthRes = await fetch(`${gatewayUrl}/health`);
        assert.equal(healthRes.status, 200);
        const healthBody = await healthRes.json();
        assert.equal(healthBody.status, 'ok');
        assert.equal(healthBody.ollamaReachable, true);

        // 2. Protected endpoint rejects missing API key
        const unauthRes = await fetch(`${gatewayUrl}/v1/status`);
        assert.equal(unauthRes.status, 401);

        const authHeaders = {
            'Content-Type': 'application/json',
            'x-ai-api-key': 'test-secret-key'
        };

        // 3. Fire Text (search) and Vision (image) concurrently -> must serialize AND unload text model before loading vision
        const [searchRes, visionRes] = await Promise.all([
            fetch(`${gatewayUrl}/v1/ai/search-sets`, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({
                    query: 'ôn toán dễ',
                    sets: [{ id: 'set-1', title: 'Toán cơ bản', topic: 'Toán', description: 'Phép cộng' }]
                })
            }),
            fetch(`${gatewayUrl}/v1/ai/vision-questions`, {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({
                    imageBase64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
                    count: 1
                })
            })
        ]);

        assert.equal(searchRes.status, 200);
        assert.equal(visionRes.status, 200);

        const searchData = await searchRes.json();
        assert.deepEqual(searchData.rankedSetIds, ['set-1']);
        assert.equal(searchData.model, 'qwen2.5:7b-instruct-q4_K_M');

        const visionData = await visionRes.json();
        assert.equal(visionData.questions.length, 1);
        assert.equal(visionData.questions[0].correctAnswer, '5'); // Normalized from 'A' -> '5'
        assert.equal(visionData.model, 'hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M');

        // Verify strict concurrency = 1
        assert.equal(mockOllama.getMaxConcurrent(), 1);

        // Verify unload happened between text chat and vision chat
        const eventTypes = mockOllama.events.map((e) => `${e.type}:${e.model}`);
        const textChatIdx = eventTypes.indexOf('chat_start:qwen2.5:7b-instruct-q4_K_M');
        const unloadTextIdx = eventTypes.indexOf('unload:qwen2.5:7b-instruct-q4_K_M');
        const visionChatIdx = eventTypes.indexOf('chat_start:hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M');
        assert.ok(textChatIdx !== -1 && unloadTextIdx > textChatIdx && visionChatIdx > unloadTextIdx,
            `Expected text chat -> unload text -> vision chat, got: ${JSON.stringify(eventTypes)}`);

        // 4. Explain & Similar endpoints switch back from Vision -> Text (unloading Vision first)
        const explainRes = await fetch(`${gatewayUrl}/v1/ai/explain-question`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                questionText: '2 + 2 = ?',
                options: ['3', '4', '5', '6'],
                correctAnswer: '4',
                topic: 'Toán'
            })
        });
        assert.equal(explainRes.status, 200);
        const explainData = await explainRes.json();
        assert.ok(explainData.explanation.includes('4'));

        const similarRes = await fetch(`${gatewayUrl}/v1/ai/generate-similar`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                questionText: '2 + 2 = ?',
                options: ['3', '4', '5', '6'],
                correctAnswer: '4',
                topic: 'Toán',
                count: 1
            })
        });
        assert.equal(similarRes.status, 200);
        const similarData = await similarRes.json();
        assert.equal(similarData.questions.length, 1);
        assert.equal(similarData.questions[0].correctAnswer, '8');

        const unloadVisionIdx = mockOllama.events.findIndex(
            (e) => e.type === 'unload' && e.model === 'hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M'
        );
        assert.ok(unloadVisionIdx !== -1, 'Expected vision model to be unloaded when switching back to text model');
    } finally {
        await new Promise((r) => server.close(r));
        await mockOllama.close();
    }
});

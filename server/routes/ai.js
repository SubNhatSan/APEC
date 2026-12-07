const express = require('express');
const QuestionSet = require('../models/QuestionSet');
const { verifyToken } = require('../verifyToken');
const { createAiGatewayClient, AiGatewayClientError } = require('../services/aiGatewayClient');

const MAX_IMAGE_BASE64_LENGTH = 8 * 1024 * 1024; // ~6MB binary image
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

function normalizeText(value) {
    return String(value || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .trim();
}

function lexicalRankSets(query, sets) {
    const normalizedQuery = normalizeText(query);
    const tokens = normalizedQuery.split(/\s+/).filter((t) => t.length >= 2);
    if (!tokens.length) return [];

    return sets
        .map((set) => {
            const haystack = normalizeText(`${set.title || ''} ${set.topic || ''} ${set.description || ''} ${set.authorName || ''}`);
            let score = 0;
            if (haystack.includes(normalizedQuery)) score += 6;
            for (const token of tokens) {
                if (normalizeText(set.topic).includes(token)) score += 3;
                if (normalizeText(set.title).includes(token)) score += 2;
                if (haystack.includes(token)) score += 1;
            }
            return { set, score };
        })
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((item) => item.set);
}

function handleAiRouteError(res, err) {
    if (err instanceof AiGatewayClientError) {
        return res.status(err.statusCode).json({
            code: err.code,
            message: err.message
        });
    }
    console.error('[AI Route Error]:', err);
    return res.status(500).json({
        code: 'AI_INTERNAL_ERROR',
        message: 'Đã xảy ra lỗi khi xử lý yêu cầu AI.'
    });
}

function createAiRouter({ aiClient = createAiGatewayClient(), QuestionSetModel = QuestionSet } = {}) {
    const router = express.Router();

    // 1. KIỂM TRA TRẠNG THÁI AI GATEWAY (Local / Hugging Face Spaces)
    router.get('/status', async (_req, res) => {
        const config = aiClient.getConfig();
        try {
            const health = await aiClient.getHealth();
            return res.status(200).json({
                available: Boolean(health?.ollamaReachable),
                mode: config.mode,
                status: health?.ollamaReachable ? 'ready' : 'warming',
                activeModel: health?.activeModel || null,
                activeRole: health?.activeRole || null,
                state: health?.state || 'idle',
                queueLength: health?.queueLength || 0,
                models: health?.models || {
                    text: 'qwen2.5:7b-instruct-q4_K_M',
                    vision: 'hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M'
                }
            });
        } catch (err) {
            return res.status(200).json({
                available: false,
                mode: config.mode,
                status: 'offline',
                activeModel: null,
                queueLength: 0,
                message: err.message
            });
        }
    });

    // 2. LIBRARY PAGE: SLM TRUY XUẤT TRUY VẤN TÌM KIẾM BỘ ĐỀ CHO HỌC SINH
    router.post('/library-search', async (req, res) => {
        try {
            const query = String(req.body?.query || '').trim();
            const limit = Math.min(Math.max(Number(req.body?.limit) || 20, 1), 40);

            if (!query) {
                return res.status(400).json({
                    code: 'MISSING_QUERY',
                    message: 'Vui lòng nhập câu hỏi hoặc chủ đề cần tìm kiếm.'
                });
            }

            const publicSets = await QuestionSetModel.find({ isPublic: true })
                .populate('owner', 'username displayName avatar role')
                .sort({ isDefault: -1, isWeekly: -1, likesCount: -1, createdAt: -1 });

            if (!publicSets.length) {
                return res.status(200).json({
                    sets: [],
                    aiMeta: {
                        usedAi: false,
                        normalizedIntent: query,
                        detectedTopics: [],
                        keywords: [],
                        summary: 'Thư viện hiện chưa có bộ câu hỏi công khai nào.'
                    }
                });
            }

            const candidates = publicSets.slice(0, 40).map((s) => ({
                id: String(s._id),
                title: s.title,
                topic: s.topic,
                description: s.description,
                isWeekly: Boolean(s.isWeekly),
                isDefault: Boolean(s.isDefault)
            }));

            try {
                const aiResult = await aiClient.searchSets({ query, sets: candidates });
                const byId = new Map(publicSets.map((s) => [String(s._id), s]));

                const ordered = [];
                const seen = new Set();

                for (const id of aiResult.rankedSetIds || []) {
                    const found = byId.get(String(id));
                    if (found && !seen.has(String(id))) {
                        seen.add(String(id));
                        ordered.push(found);
                    }
                }

                // Append lexical matches if AI returned few results
                if (ordered.length < 3) {
                    const keywordQuery = [query, ...(aiResult.detectedTopics || []), ...(aiResult.keywords || [])].join(' ');
                    for (const lexSet of lexicalRankSets(keywordQuery, publicSets)) {
                        const sid = String(lexSet._id);
                        if (!seen.has(sid)) {
                            seen.add(sid);
                            ordered.push(lexSet);
                        }
                    }
                }

                return res.status(200).json({
                    sets: ordered.slice(0, limit),
                    aiMeta: {
                        usedAi: true,
                        model: aiResult.model,
                        durationMs: aiResult.durationMs,
                        normalizedIntent: aiResult.normalizedIntent || query,
                        detectedTopics: aiResult.detectedTopics || [],
                        keywords: aiResult.keywords || [],
                        difficulty: aiResult.difficulty || 'any',
                        summary: aiResult.summary || `AI đã tìm thấy ${ordered.length} bộ đề phù hợp với nhu cầu của bạn.`
                    }
                });
            } catch (aiErr) {
                // Graceful fallback to lexical search when AI Space is sleeping/offline
                const fallbackSets = lexicalRankSets(query, publicSets).slice(0, limit);
                return res.status(200).json({
                    sets: fallbackSets,
                    aiMeta: {
                        usedAi: false,
                        fallbackReason: aiErr.message,
                        normalizedIntent: query,
                        detectedTopics: [],
                        keywords: query.split(/\s+/).filter((w) => w.length >= 2).slice(0, 5),
                        summary: 'Máy chủ AI đang khởi động hoặc tạm bận — hệ thống đã tự động chuyển sang tìm kiếm từ khóa nhanh.'
                    }
                });
            }
        } catch (err) {
            return handleAiRouteError(res, err);
        }
    });

    // 3. STUDIO PAGE: SLM SINH LỜI GIẢI THÍCH TỰ ĐỘNG CHO CÂU HỎI
    router.post('/explain-question', verifyToken, async (req, res) => {
        try {
            const questionText = String(req.body?.questionText || '').trim();
            const options = Array.isArray(req.body?.options)
                ? req.body.options.map((o) => String(o || '').trim()).filter(Boolean)
                : [];
            const correctAnswer = String(req.body?.correctAnswer || '').trim();
            const topic = String(req.body?.topic || 'Khác').trim();

            if (!questionText || options.length < 2 || !correctAnswer) {
                return res.status(400).json({
                    code: 'INVALID_INPUT',
                    message: 'Vui lòng nhập đầy đủ nội dung câu hỏi, các phương án trả lời và đáp án đúng.'
                });
            }

            const result = await aiClient.explainQuestion({
                questionText,
                options,
                correctAnswer,
                topic
            });

            return res.status(200).json(result);
        } catch (err) {
            return handleAiRouteError(res, err);
        }
    });

    // 4. STUDIO PAGE: SLM SINH CÂU HỎI TƯƠNG TỰ TỪ DỮ LIỆU ĐẦU VÀO
    router.post('/generate-similar', verifyToken, async (req, res) => {
        try {
            const questionText = String(req.body?.questionText || '').trim();
            const options = Array.isArray(req.body?.options)
                ? req.body.options.map((o) => String(o || '').trim()).filter(Boolean)
                : [];
            const correctAnswer = String(req.body?.correctAnswer || '').trim();
            const topic = String(req.body?.topic || 'Khác').trim();
            const difficulty = String(req.body?.difficulty || 'medium').trim();
            const count = Math.min(Math.max(Number(req.body?.count) || 3, 1), 5);

            if (!questionText) {
                return res.status(400).json({
                    code: 'MISSING_SEED_QUESTION',
                    message: 'Vui lòng nhập câu hỏi gốc hoặc nội dung chủ đề để AI sinh câu hỏi tương tự.'
                });
            }

            const result = await aiClient.generateSimilar({
                questionText,
                options,
                correctAnswer,
                topic,
                difficulty,
                count
            });

            return res.status(200).json(result);
        } catch (err) {
            return handleAiRouteError(res, err);
        }
    });

    // 5. STUDIO PAGE: VLM (Qwen2-VL-7B-Instruct) SINH CÂU HỎI + GIẢI THÍCH TỪ HÌNH ẢNH
    router.post('/vision-questions', verifyToken, async (req, res) => {
        try {
            const imageBase64 = String(req.body?.imageBase64 || '').trim();
            const mimeType = String(req.body?.mimeType || '').trim().toLowerCase();
            const topic = String(req.body?.topic || '').trim();
            const difficulty = String(req.body?.difficulty || 'medium').trim();
            const count = Math.min(Math.max(Number(req.body?.count) || 3, 1), 5);
            const instructions = String(req.body?.instructions || '').trim();

            if (!imageBase64) {
                return res.status(400).json({
                    code: 'MISSING_IMAGE',
                    message: 'Vui lòng chọn một hình ảnh bài tập hoặc tài liệu.'
                });
            }

            if (mimeType && !ALLOWED_IMAGE_MIMES.has(mimeType)) {
                return res.status(400).json({
                    code: 'UNSUPPORTED_IMAGE_TYPE',
                    message: 'Chỉ hỗ trợ ảnh định dạng JPG, PNG hoặc WEBP.'
                });
            }

            if (imageBase64.length > MAX_IMAGE_BASE64_LENGTH) {
                return res.status(413).json({
                    code: 'IMAGE_TOO_LARGE',
                    message: 'Ảnh vượt quá giới hạn 6MB. Vui lòng chọn ảnh nhỏ hơn.'
                });
            }

            const result = await aiClient.generateFromImage({
                imageBase64,
                topic,
                difficulty,
                count,
                instructions
            });

            return res.status(200).json(result);
        } catch (err) {
            return handleAiRouteError(res, err);
        }
    });

    return router;
}

module.exports = createAiRouter();
module.exports.createAiRouter = createAiRouter;

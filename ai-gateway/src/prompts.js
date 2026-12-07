const ALLOWED_TOPICS = [
    'Toán',
    'Tiếng Anh',
    'Vật lý',
    'Hoá học',
    'Sinh học',
    'Tiếng Việt',
    'Lịch sử',
    'Tin học',
    'Khác'
];

const ALLOWED_DIFFICULTIES = ['easy', 'medium', 'hard'];

function buildSearchSetsPrompt({ query, sets }) {
    // Compact pipe-delimited candidate list to minimize CPU prefill tokens (3x faster on CPU Basic)
    const compactLines = (sets || []).slice(0, 25).map((s) => {
        const id = String(s.id || s._id);
        const topic = String(s.topic || 'Khác').replace(/\|/g, '/').slice(0, 32);
        const title = String(s.title || '').replace(/\|/g, '/').slice(0, 80);
        const desc = String(s.description || '').replace(/[\r\n|]+/g, ' ').slice(0, 55);
        return `${id}|${topic}|${title}${desc ? ` - ${desc}` : ''}`;
    });

    return {
        system: 'Bạn là trợ lý tìm kiếm học thuật EasyLearn. Phân tích truy vấn học sinh và chọn bộ đề phù hợp nhất. CHỈ trả về JSON hợp lệ, không markdown.',
        user: [
            `Truy vấn: "${String(query || '').trim()}"`,
            `Môn chuẩn: ${ALLOWED_TOPICS.join(', ')}`,
            'Ứng viên (id|môn|tiêu đề):',
            ...compactLines,
            'Trả về JSON: {"normalizedIntent":"ngắn gọn","detectedTopics":["tối đa 2 môn"],"keywords":["3-5 từ khóa"],"difficulty":"easy|medium|hard|any","rankedSetIds":["id phù hợp nhất"],"summary":"1 câu gợi ý ngắn tiếng Việt"}'
        ].join('\n')
    };
}

function buildExplainQuestionPrompt({ questionText, options, correctAnswer, topic }) {
    const labels = ['A', 'B', 'C', 'D'];
    const formattedOptions = (options || [])
        .slice(0, 4)
        .map((opt, idx) => `${labels[idx]}. ${opt}`)
        .join('\n');

    return {
        system: [
            'Bạn là trợ lý sư phạm chuyên nghiệp cho giáo viên Việt Nam trên EasyLearn.',
            'Nhiệm vụ: viết lời giải thích ngắn gọn, chính xác, dễ hiểu cho học sinh về lý do đáp án đúng là chính xác.',
            'CHỈ trả về một đối tượng JSON hợp lệ, KHÔNG kèm markdown hay văn bản thừa.'
        ].join(' '),
        user: [
            `Môn học / Chủ đề: ${topic || 'Khác'}`,
            `Câu hỏi: ${questionText}`,
            'Các phương án:',
            formattedOptions,
            `Đáp án đúng: ${correctAnswer}`,
            'Hãy trả về JSON đúng cấu trúc sau:',
            '{',
            '  "explanation": "Lời giải thích chi tiết nhưng súc tích (2-4 câu tiếng Việt), nêu rõ lý do chọn đáp án đúng và loại trừ ngắn gọn nếu cần.",',
            '  "keyConcept": "Khái niệm/công thức cốt lõi (ngắn gọn)",',
            '  "tip": "Mẹo ghi nhớ nhanh cho học sinh (1 câu)"',
            '}'
        ].join('\n')
    };
}

function buildSimilarQuestionsPrompt({ questionText, options, correctAnswer, topic, difficulty, count }) {
    const safeCount = Math.min(Math.max(Number(count) || 3, 1), 5);
    const labels = ['A', 'B', 'C', 'D'];
    const formattedOptions = (options || [])
        .slice(0, 4)
        .map((opt, idx) => `${labels[idx]}. ${opt}`)
        .join('\n');

    return {
        system: [
            'Bạn là chuyên gia ra đề trắc nghiệm cho giáo viên trên EasyLearn.',
            'Nhiệm vụ: tạo các câu hỏi trắc nghiệm mới tương tự về chủ đề, kiến thức và dạng bài nhưng KHÔNG sao chép nguyên văn câu gốc.',
            'Mỗi câu hỏi bắt buộc có đúng 4 phương án khác nhau, correctAnswer phải trùng khớp chính xác với 1 trong 4 phương án, và có lời giải thích ngắn gọn.',
            'CHỈ trả về một đối tượng JSON hợp lệ, KHÔNG kèm markdown hay văn bản thừa.'
        ].join(' '),
        user: [
            `Số lượng câu hỏi cần tạo: ${safeCount}`,
            `Chủ đề: ${topic || 'Khác'}`,
            `Độ khó mong muốn: ${ALLOWED_DIFFICULTIES.includes(difficulty) ? difficulty : 'medium'}`,
            `Câu hỏi gốc: ${questionText}`,
            formattedOptions ? `Các phương án gốc:\n${formattedOptions}` : '',
            correctAnswer ? `Đáp án đúng gốc: ${correctAnswer}` : '',
            'Trả về JSON đúng cấu trúc sau:',
            '{',
            '  "questions": [',
            '    {',
            '      "questionText": "Nội dung câu hỏi mới bằng tiếng Việt",',
            '      "options": ["Phương án 1", "Phương án 2", "Phương án 3", "Phương án 4"],',
            '      "correctAnswer": "Nội dung chính xác của 1 trong 4 phương án trên",',
            '      "difficulty": "easy | medium | hard",',
            `      "topic": "${topic || 'Khác'}",`,
            '      "explanation": "Lời giải thích ngắn gọn (1-3 câu)"',
            '    }',
            '  ]',
            '}'
        ].filter(Boolean).join('\n')
    };
}

function buildVisionQuestionsPrompt({ topic, difficulty, count, instructions }) {
    const safeCount = Math.min(Math.max(Number(count) || 3, 1), 5);

    return {
        system: [
            'Bạn là trợ lý Vision-Language (VLM) hỗ trợ giáo viên tạo câu hỏi trắc nghiệm từ hình ảnh tài liệu, bài tập, sơ đồ hoặc trang sách giáo khoa.',
            'Hãy đọc kỹ nội dung trong ảnh và tạo câu hỏi trắc nghiệm chính xác, bám sát hình ảnh, kèm đáp án đúng và lời giải thích.',
            'Mỗi câu hỏi bắt buộc có đúng 4 phương án khác nhau và correctAnswer phải trùng khớp chính xác với 1 trong 4 phương án.',
            'CHỈ trả về một đối tượng JSON hợp lệ, KHÔNG kèm markdown hay văn bản thừa.'
        ].join(' '),
        user: [
            `Hãy phân tích hình ảnh đính kèm và tạo ${safeCount} câu hỏi trắc nghiệm bằng tiếng Việt.`,
            topic ? `Chủ đề ưu tiên: ${topic}` : 'Tự động xác định chủ đề môn học phù hợp.',
            `Độ khó: ${ALLOWED_DIFFICULTIES.includes(difficulty) ? difficulty : 'medium'}`,
            instructions ? `Yêu cầu thêm từ giáo viên: ${instructions}` : '',
            'Trả về JSON đúng cấu trúc sau:',
            '{',
            '  "imageSummary": "Tóm tắt ngắn nội dung nhận diện được từ hình ảnh (1-2 câu)",',
            '  "detectedTopic": "Tên chủ đề môn học",',
            '  "questions": [',
            '    {',
            '      "questionText": "Nội dung câu hỏi",',
            '      "options": ["Phương án 1", "Phương án 2", "Phương án 3", "Phương án 4"],',
            '      "correctAnswer": "Nội dung chính xác của 1 trong 4 phương án trên",',
            '      "difficulty": "easy | medium | hard",',
            '      "topic": "Chủ đề môn học",',
            '      "explanation": "Lời giải thích đáp án bám sát hình ảnh"' ,
            '    }',
            '  ]',
            '}'
        ].filter(Boolean).join('\n')
    };
}

module.exports = {
    ALLOWED_TOPICS,
    ALLOWED_DIFFICULTIES,
    buildSearchSetsPrompt,
    buildExplainQuestionPrompt,
    buildSimilarQuestionsPrompt,
    buildVisionQuestionsPrompt
};

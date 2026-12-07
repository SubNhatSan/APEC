import { useEffect, useState } from 'react';
import api from '../utils/api';
import { useNavigate } from 'react-router-dom';
import { toast } from '../utils/toast';
import { confirmDialog } from '../utils/confirmDialog';

export const StudioPageLogic = () => {
    const navigate = useNavigate();
    const [currentUser, setCurrentUser] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem('user'));
            return saved?.username ? saved : null;
        } catch {
            return null;
        }
    });

    const [questions, setQuestions] = useState([]);
    const [formData, setFormData] = useState({
        questionText: '', 
        optionA: '', 
        optionB: '', 
        optionC: '', 
        optionD: '', 
        correctAnswer: 'A', 
        difficulty: 'easy', 
        topic: 'Toán', 
        explanation: '',
        setId: ''
    });
  
    const [mySets, setMySets] = useState([]);
    const [questionSetFormData, setQuestionSetFormData] = useState({
        title: '', 
        description: '', 
        topic: 'Toán', 
        isPublic: false, 
        isAnonymous: false,
        classId: ''
    });
    const [teacherClasses, setTeacherClasses] = useState([]);
    const [savedSetsData, setSavedSetsData] = useState([]);
    const [schoolMemberships, setSchoolMemberships] = useState([]);
    const [activeTab, setActiveTab] = useState('sets'); // 'sets' | 'questions' | 'saved' | 'ai'

    // =========================================================================
    // AI ASSISTANT STATE (SLM Qwen2.5-7B-Instruct & VLM Qwen2-VL-7B-Instruct)
    // =========================================================================
    const [aiSubTab, setAiSubTab] = useState('similar'); // 'explain' | 'similar' | 'vision'
    const [aiGatewayStatus, setAiGatewayStatus] = useState(null);
    const [isCheckingAiStatus, setIsCheckingAiStatus] = useState(false);
    const [isAiBusy, setIsAiBusy] = useState(false);
    const [aiBusyMessage, setAiBusyMessage] = useState('');

    // 1. Auto-explain state (for Studio AI tab + inline in Create/Edit modals)
    const [aiExplainTargetId, setAiExplainTargetId] = useState('');
    const [aiExplainResult, setAiExplainResult] = useState(null);
    const [isGeneratingModalExplanation, setIsGeneratingModalExplanation] = useState(false);

    // 2. Generate similar questions state
    const [aiSimilarForm, setAiSimilarForm] = useState({
        seedQuestionId: '',
        questionText: '',
        topic: 'Toán',
        difficulty: 'medium',
        count: 3
    });

    // 3. Vision (Image -> Questions) state
    const [aiVisionForm, setAiVisionForm] = useState({
        imageDataUrl: '',
        imageName: '',
        mimeType: '',
        topic: '',
        difficulty: 'medium',
        count: 3,
        instructions: ''
    });
    const [aiVisionSummary, setAiVisionSummary] = useState('');

    // Shared generated questions preview & save state
    const [aiGeneratedQuestions, setAiGeneratedQuestions] = useState([]);
    const [aiSelectedIndexes, setAiSelectedIndexes] = useState([]);
    const [aiTargetSetId, setAiTargetSetId] = useState('');
    const [aiLastModelUsed, setAiLastModelUsed] = useState('');
    const [isSavingAiQuestions, setIsSavingAiQuestions] = useState(false);

    // Modals cho Sáng tạo gọn gàng
    const [isCreateSetModalOpen, setIsCreateSetModalOpen] = useState(false);
    const [isCreateQuestionModalOpen, setIsCreateQuestionModalOpen] = useState(false);
    const [isEditQuestionModalOpen, setIsEditQuestionModalOpen] = useState(false);
    const [isAddToSetModalOpen, setIsAddToSetModalOpen] = useState(false);
    const [targetQuestionForSet, setTargetQuestionForSet] = useState(null);

    // Form data chỉnh sửa câu hỏi lẻ
    const [editingQuestionData, setEditingQuestionData] = useState({
        _id: '',
        questionText: '',
        optionA: '',
        optionB: '',
        optionC: '',
        optionD: '',
        correctAnswer: 'A',
        difficulty: 'easy',
        topic: 'Toán',
        explanation: ''
    });

    useEffect(() => {
        if (!currentUser) {
            toast.warning("Vui lòng đăng nhập để vào Góc Sáng Tạo!");
            navigate('/login');
            return;
        }
        fetchQuestions();
        fetchMySets();
        fetchSavedSets();
        fetchAiStatus();
        if (currentUser.role === 'teacher') fetchTeacherClasses();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [navigate]);

    // Lấy thông tin trường học
    useEffect(() => {
        if (!currentUser?.accessToken) return;
        let isActive = true;
        api.get('/api/schools/mine', {
            headers: { token: currentUser.accessToken }
        }).then((res) => {
            if (isActive) setSchoolMemberships(res.data);
        }).catch(() => {});
        return () => { isActive = false; };
    }, [currentUser]);

    const fetchAiStatus = async () => {
        setIsCheckingAiStatus(true);
        try {
            const res = await api.get('/api/ai/status');
            setAiGatewayStatus(res.data || null);
        } catch {
            setAiGatewayStatus({ available: false, status: 'offline', mode: 'unknown' });
        } finally {
            setIsCheckingAiStatus(false);
        }
    };

    const fetchQuestions = async () => {
        try {
            const res = await api.get('/api/questions/mine', {
                headers: { token: currentUser.accessToken }
            });
            setQuestions(res.data || []);
        } catch (err) {
            console.error("Lỗi lấy danh sách câu hỏi:", err);
            // Fallback lấy toàn bộ nếu /mine có trục trặc
            try {
                const fallbackRes = await api.get('/api/questions');
                const myQs = (fallbackRes.data || []).filter(q => {
                    const qOwner = q.owner?._id || q.owner?.id || (typeof q.owner === 'string' ? q.owner : null);
                    return qOwner && (qOwner === currentUser._id || qOwner === currentUser.id);
                });
                setQuestions(myQs);
            } catch {
                setQuestions([]);
            }
        }
    };

    const fetchMySets = async () => {
        try {
            const res = await api.get('/api/sets/my-sets', {
                headers: { token: currentUser.accessToken }
            });
            setMySets(res.data || []);
        } catch (err) { 
            console.error("Lỗi lấy danh sách bộ đề:", err); 
        }
    };

    const fetchTeacherClasses = async () => {
        try {
            const res = await api.get('/api/classes/mine', {
                headers: { token: currentUser.accessToken }
            });
            setTeacherClasses(res.data || []);
        } catch (err) {
            console.error('Lỗi tải danh sách lớp:', err);
        }
    };

    const fetchSavedSets = async () => {
        try {
            const res = await api.get('/api/sets/library');
            const latestUser = JSON.parse(localStorage.getItem('user'));
            const mySaved = res.data.filter(set => latestUser?.savedSets?.includes(set._id));
            setSavedSetsData(mySaved);
        } catch (err) { 
            console.error("Lỗi tải bộ đã lưu:", err); 
        }
    };

    // Mở / Đóng Modal Tạo Bộ Câu Hỏi
    const handleOpenCreateSetModal = () => {
        setQuestionSetFormData({ 
            title: '', 
            description: '', 
            topic: 'Toán', 
            isPublic: false, 
            isAnonymous: false, 
            classId: '' 
        });
        setIsCreateSetModalOpen(true);
    };

    const handleCloseCreateSetModal = () => {
        setIsCreateSetModalOpen(false);
    };

    // Tạo Bộ Câu Hỏi Mới
    const handleCreateSet = async (e) => {
        e.preventDefault();
        try {
            const { classId, ...setData } = questionSetFormData;
            const payload = {
                ...setData,
                isAnonymous: setData.isPublic ? Boolean(setData.isAnonymous) : false
            };
            const res = await api.post('/api/sets', payload, {
                headers: { token: currentUser.accessToken }
            });

            if (currentUser.role === 'teacher' && classId) {
                try {
                    await api.post(`/api/classes/${classId}/question-sets`, {
                        questionSetId: res.data._id
                    }, { headers: { token: currentUser.accessToken } });
                } catch (linkError) {
                    const errorMessage = typeof linkError.response?.data === 'string'
                        ? linkError.response.data
                        : 'Không thể thêm bộ câu hỏi vào lớp đã chọn.';
                    toast.warning(`Đã tạo bộ câu hỏi nhưng chưa thêm được vào lớp: ${errorMessage}`);
                    fetchMySets();
                    setIsCreateSetModalOpen(false);
                    return;
                }
            }

            toast.success(classId ? 'Đã tạo bộ câu hỏi và thêm vào lớp thành công!' : 'Tạo Bộ Câu Hỏi mới thành công!');
            fetchMySets();
            setIsCreateSetModalOpen(false);
            setQuestionSetFormData({ title: '', description: '', topic: 'Toán', isPublic: false, isAnonymous: false, classId: '' });
        } catch (err) {
            toast.error("Lỗi tạo bộ câu hỏi!");
            console.error(err);
        }
    };

    // Mở / Đóng Modal Tạo Câu Hỏi Mới
    const handleOpenCreateQuestionModal = () => {
        setFormData({ 
            questionText: '', 
            optionA: '', 
            optionB: '', 
            optionC: '', 
            optionD: '', 
            correctAnswer: 'A', 
            difficulty: 'easy', 
            topic: 'Toán', 
            explanation: '',
            setId: '' 
        });
        setIsCreateQuestionModalOpen(true);
    };

    const handleCloseCreateQuestionModal = () => {
        setIsCreateQuestionModalOpen(false);
    };

    // Tạo Câu Hỏi Mới
    const handleCreateQuestion = async (e) => {
        e.preventDefault();
        try {
            const getCorrectText = (key) => {
                if (key === 'A') return formData.optionA;
                if (key === 'B') return formData.optionB;
                if (key === 'C') return formData.optionC;
                return formData.optionD;
            };

            const newQuestion = {
                questionText: formData.questionText.trim(),
                options: [formData.optionA.trim(), formData.optionB.trim(), formData.optionC.trim(), formData.optionD.trim()],
                correctAnswer: getCorrectText(formData.correctAnswer).trim(), 
                explanation: (formData.explanation || '').trim(),
                difficulty: formData.difficulty,
                topic: formData.topic || 'Khác',
                owner: currentUser._id
            };

            const res = await api.post('/api/questions', newQuestion, {
                headers: { token: currentUser.accessToken }
            });
          
            if (formData.setId && formData.setId !== '') {
                await api.put(`/api/sets/${formData.setId}/add-question`, {
                    questionId: res.data._id 
                }, { 
                    headers: { token: currentUser.accessToken }
                });
                fetchMySets();
            }
          
            toast.success("Đã lưu câu hỏi vào ngân hàng thành công!");
            fetchQuestions(); 
            setIsCreateQuestionModalOpen(false);
            setFormData({ questionText: '', optionA: '', optionB: '', optionC: '', optionD: '', correctAnswer: 'A', difficulty: 'easy', topic: 'Toán', explanation: '', setId: '' });
        } catch (err) {
            const errorMsg = err.response?.data?.message || err.response?.data || err.message;
            toast.error("Server từ chối: " + (typeof errorMsg === 'object' ? JSON.stringify(errorMsg) : errorMsg));
            console.error("Chi tiết lỗi:", err.response || err);
        }
    };

    // Mở Modal Chỉnh Sửa Câu Hỏi Lẻ
    const handleOpenEditQuestionModal = (q) => {
        let optA = q.options?.[0] || '';
        let optB = q.options?.[1] || '';
        let optC = q.options?.[2] || '';
        let optD = q.options?.[3] || '';

        // Xác định letter của correctAnswer
        let cAns = 'A';
        if (q.correctAnswer === optB || q.correctAnswer === 'B') cAns = 'B';
        else if (q.correctAnswer === optC || q.correctAnswer === 'C') cAns = 'C';
        else if (q.correctAnswer === optD || q.correctAnswer === 'D') cAns = 'D';

        setEditingQuestionData({
            _id: q._id,
            questionText: q.questionText || '',
            optionA: optA,
            optionB: optB,
            optionC: optC,
            optionD: optD,
            correctAnswer: cAns,
            difficulty: q.difficulty || 'easy',
            topic: q.topic || 'Toán',
            explanation: q.explanation || ''
        });
        setIsEditQuestionModalOpen(true);
    };

    const handleCloseEditQuestionModal = () => {
        setIsEditQuestionModalOpen(false);
    };

    // Lưu Cập Nhật Câu Hỏi Lẻ
    const handleSaveEditQuestion = async (e) => {
        e.preventDefault();
        try {
            const getCorrectText = (key) => {
                if (key === 'A') return editingQuestionData.optionA;
                if (key === 'B') return editingQuestionData.optionB;
                if (key === 'C') return editingQuestionData.optionC;
                return editingQuestionData.optionD;
            };

            const payload = {
                questionText: editingQuestionData.questionText.trim(),
                options: [
                    editingQuestionData.optionA.trim(),
                    editingQuestionData.optionB.trim(),
                    editingQuestionData.optionC.trim(),
                    editingQuestionData.optionD.trim()
                ],
                correctAnswer: getCorrectText(editingQuestionData.correctAnswer).trim(),
                explanation: (editingQuestionData.explanation || '').trim(),
                difficulty: editingQuestionData.difficulty,
                topic: editingQuestionData.topic || 'Khác'
            };

            const res = await api.put(`/api/questions/${editingQuestionData._id}`, payload, {
                headers: { token: currentUser.accessToken }
            });

            setQuestions(prev => prev.map(q => q._id === editingQuestionData._id ? res.data : q));
            toast.success("Đã cập nhật câu hỏi thành công!");
            setIsEditQuestionModalOpen(false);
        } catch (err) {
            console.error("Lỗi cập nhật câu hỏi:", err);
            const msg = err.response?.data?.message || err.response?.data || "Lỗi khi cập nhật câu hỏi!";
            toast.error(typeof msg === 'object' ? JSON.stringify(msg) : msg);
        }
    };

    // Mở / Đóng Modal Thêm Câu Hỏi Vào Bộ Đề
    const handleOpenAddToSetModal = (q) => {
        setTargetQuestionForSet(q);
        setIsAddToSetModalOpen(true);
    };

    const handleCloseAddToSetModal = () => {
        setIsAddToSetModalOpen(false);
        setTargetQuestionForSet(null);
    };

    // Chọn bộ đề để thêm câu hỏi vào
    const handleSelectSetForQuestion = async (setId) => {
        if (!targetQuestionForSet || !setId) return;
        try {
            await api.put(`/api/sets/${setId}/add-question`, {
                questionId: targetQuestionForSet._id 
            }, { 
                headers: { token: currentUser.accessToken }
            });
            toast.success("Đã thêm câu hỏi vào bộ đề thành công!");
            fetchMySets();
            setIsAddToSetModalOpen(false);
            setTargetQuestionForSet(null);
        } catch (err) {
            const errorMsg = err.response?.data?.message || err.response?.data || "Lỗi khi thêm vào bộ!";
            toast.error(typeof errorMsg === 'object' ? JSON.stringify(errorMsg) : errorMsg);
        }
    };

    const handleToggleAnonymous = async (setId, currentAnonymous) => {
        try {
            const nextAnonymous = !currentAnonymous;
            await api.put(`/api/sets/${setId}`, {
                isAnonymous: nextAnonymous
            }, {
                headers: { token: currentUser.accessToken }
            });
            fetchMySets();
            toast.success(nextAnonymous ? "Đã chuyển sang chế độ Ẩn danh." : "Đã bật hiển thị tên tác giả.");
        } catch (err) {
            console.error(err);
            toast.error("Lỗi khi thay đổi chế độ hiển thị tác giả!");
        }
    };

    const handleTogglePrivacy = async (setId, currentPublic) => {
        try {
            const nextPublic = !currentPublic;
            await api.put(`/api/sets/${setId}`, {
                isPublic: nextPublic,
                isAnonymous: nextPublic ? undefined : false
            }, {
                headers: { token: currentUser.accessToken }
            });
            fetchMySets();
            toast.success(nextPublic ? "Bộ câu hỏi hiện đã Công khai trên Thư viện!" : "Đã chuyển bộ câu hỏi về trạng thái Riêng tư.");
        } catch (err) {
            console.error(err);
            toast.error("Lỗi khi cập nhật trạng thái công khai!");
        }
    };

    const handleDeleteSet = async (id) => {
        const confirmed = await confirmDialog({
            title: 'Xóa bộ câu hỏi',
            message: 'Bạn có chắc chắn muốn xóa vĩnh viễn bộ câu hỏi này?',
            confirmText: 'Xóa bộ đề',
            variant: 'danger'
        });
        if (confirmed) {
            try {
                await api.delete(`/api/sets/${id}`, {
                    headers: { token: currentUser.accessToken } 
                });
                fetchMySets();
                toast.success("Đã xóa bộ câu hỏi thành công!");
            } catch (err) { 
                toast.error("Lỗi khi xóa bộ câu hỏi!"); 
            }
        }
    };

    const handleDeleteQuestion = async (id) => {
        const confirmed = await confirmDialog({
            title: 'Xóa câu hỏi',
            message: 'Bạn có chắc chắn muốn xóa câu hỏi này khỏi ngân hàng câu hỏi cá nhân?',
            confirmText: 'Xóa câu hỏi',
            variant: 'danger'
        });
        if (confirmed) {
            try {
                await api.delete(`/api/questions/${id}`, {
                    headers: { token: currentUser.accessToken } 
                });
                fetchQuestions();
                toast.success("Đã xóa câu hỏi khỏi ngân hàng thành công!");
            } catch (err) { 
                toast.error("Lỗi khi xóa câu hỏi!"); 
            }
        }
    };

    const handleRemoveSavedSet = async (setId) => {
        try {
            await api.put('/api/users/toggle-save-set', { setId }, {
                headers: { token: currentUser.accessToken }
            });
            
            let latestUser = JSON.parse(localStorage.getItem('user'));
            latestUser.savedSets = latestUser.savedSets.filter(id => id !== setId);
            localStorage.setItem('user', JSON.stringify(latestUser));
            
            setSavedSetsData(prev => prev.filter(set => set._id !== setId));
            toast.info("Đã bỏ lưu bộ câu hỏi khỏi bộ sưu tập.");
        } catch (err) {
            toast.error("Lỗi khi bỏ lưu bộ câu hỏi!");
        }
    };

    const handleExport = async (setId, type) => {
        try {
            const res = await api.get(`/api/sets/${setId}/export?type=${type}`, {
                responseType: 'blob',
                headers: { token: currentUser.accessToken }
            });
            const url = window.URL.createObjectURL(new Blob([res.data]));
            const link = document.createElement('a');
            link.href = url;
            const extension = type === 'excel' ? 'xlsx' : 'pdf';
            link.setAttribute('download', `Bo_Cau_Hoi_${setId}.${extension}`);
            document.body.appendChild(link);
            link.click();
            link.remove(); 
            toast.success(`Đã xuất file ${type.toUpperCase()} thành công!`);
        } catch (err) {
            toast.error("Lỗi xuất file!");
        }
    };

    // =========================================================================
    // AI STUDIO HANDLERS
    // =========================================================================
    const handleGenerateModalExplanation = async (mode = 'create') => {
        const src = mode === 'edit' ? editingQuestionData : formData;
        const options = [src.optionA, src.optionB, src.optionC, src.optionD].map(o => String(o || '').trim());
        const mapLetter = { A: options[0], B: options[1], C: options[2], D: options[3] };
        const correctText = mapLetter[src.correctAnswer] || options[0];

        if (!src.questionText.trim() || options.some(o => !o)) {
            toast.warning("Vui lòng nhập nội dung câu hỏi và đủ 4 đáp án trước khi tạo lời giải AI.");
            return;
        }

        setIsGeneratingModalExplanation(true);
        try {
            const res = await api.post('/api/ai/explain-question', {
                questionText: src.questionText.trim(),
                options,
                correctAnswer: correctText,
                topic: src.topic
            }, {
                headers: { token: currentUser.accessToken }
            });
            const generated = res.data?.explanation || '';
            if (mode === 'edit') {
                setEditingQuestionData(prev => ({ ...prev, explanation: generated }));
            } else {
                setFormData(prev => ({ ...prev, explanation: generated }));
            }
            toast.success("AI đã tạo lời giải thích tự động!");
        } catch (err) {
            const msg = typeof err.response?.data === 'string'
                ? err.response.data
                : (err.response?.data?.message || "Không thể sinh lời giải từ AI lúc này.");
            toast.error(msg);
        } finally {
            setIsGeneratingModalExplanation(false);
        }
    };

    const handleExplainExistingQuestion = async () => {
        const target = questions.find(q => String(q._id) === String(aiExplainTargetId));
        if (!target) {
            toast.warning("Vui lòng chọn một câu hỏi trong kho để AI tạo lời giải.");
            return;
        }
        setIsAiBusy(true);
        setAiBusyMessage('Qwen2.5-7B-Instruct đang phân tích câu hỏi và viết lời giải thích...');
        setAiExplainResult(null);
        try {
            const res = await api.post('/api/ai/explain-question', {
                questionText: target.questionText,
                options: target.options || [],
                correctAnswer: target.correctAnswer,
                topic: target.topic
            }, {
                headers: { token: currentUser.accessToken }
            });
            setAiExplainResult({ ...res.data, questionId: target._id });
            setAiLastModelUsed(res.data?.model || '');
            toast.success("Đã sinh lời giải tự động!");
            fetchAiStatus();
        } catch (err) {
            const msg = typeof err.response?.data === 'string'
                ? err.response.data
                : (err.response?.data?.message || "Không thể sinh lời giải từ AI.");
            toast.error(msg);
        } finally {
            setIsAiBusy(false);
            setAiBusyMessage('');
        }
    };

    const handleSaveAiExplanationToQuestion = async () => {
        if (!aiExplainResult?.questionId || !aiExplainResult?.explanation) return;
        try {
            const res = await api.put(`/api/questions/${aiExplainResult.questionId}`, {
                explanation: aiExplainResult.explanation
            }, {
                headers: { token: currentUser.accessToken }
            });
            setQuestions(prev => prev.map(q => q._id === aiExplainResult.questionId ? res.data : q));
            toast.success("Đã lưu lời giải thích vào câu hỏi!");
        } catch (err) {
            toast.error("Lỗi khi lưu lời giải vào câu hỏi.");
        }
    };

    const handleSelectSimilarSeed = (questionId) => {
        const found = questions.find(q => String(q._id) === String(questionId));
        if (!found) {
            setAiSimilarForm(prev => ({ ...prev, seedQuestionId: '' }));
            return;
        }
        setAiSimilarForm(prev => ({
            ...prev,
            seedQuestionId: found._id,
            questionText: found.questionText || '',
            topic: found.topic || 'Toán',
            difficulty: found.difficulty || 'medium'
        }));
    };

    const handleQuickSimilarFromCard = (q) => {
        setAiSimilarForm({
            seedQuestionId: q._id,
            questionText: q.questionText || '',
            topic: q.topic || 'Toán',
            difficulty: q.difficulty || 'medium',
            count: 3
        });
        setAiSubTab('similar');
        setActiveTab('ai');
    };

    const handleGenerateSimilarQuestions = async (e) => {
        if (e) e.preventDefault();
        if (!aiSimilarForm.questionText.trim()) {
            toast.warning("Vui lòng nhập câu hỏi gốc hoặc chọn từ kho câu hỏi.");
            return;
        }
        const seedObj = questions.find(q => String(q._id) === String(aiSimilarForm.seedQuestionId));
        setIsAiBusy(true);
        setAiBusyMessage('Qwen2.5-7B-Instruct đang tạo các câu hỏi trắc nghiệm tương tự...');
        setAiVisionSummary('');
        try {
            const res = await api.post('/api/ai/generate-similar', {
                questionText: aiSimilarForm.questionText.trim(),
                options: seedObj?.options || [],
                correctAnswer: seedObj?.correctAnswer || '',
                topic: aiSimilarForm.topic,
                difficulty: aiSimilarForm.difficulty,
                count: Number(aiSimilarForm.count) || 3
            }, {
                headers: { token: currentUser.accessToken }
            });
            const generated = Array.isArray(res.data?.questions) ? res.data.questions : [];
            setAiGeneratedQuestions(generated);
            setAiSelectedIndexes(generated.map((_, idx) => idx));
            setAiLastModelUsed(res.data?.model || '');
            toast.success(`AI đã sinh ${generated.length} câu hỏi tương tự!`);
            fetchAiStatus();
        } catch (err) {
            const msg = typeof err.response?.data === 'string'
                ? err.response.data
                : (err.response?.data?.message || "Không thể sinh câu hỏi tương tự lúc này.");
            toast.error(msg);
        } finally {
            setIsAiBusy(false);
            setAiBusyMessage('');
        }
    };

    const handleVisionImageChange = (file) => {
        if (!file) return;
        const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
        if (!allowed.includes(file.type)) {
            toast.warning("Chỉ hỗ trợ ảnh định dạng JPG, PNG hoặc WEBP.");
            return;
        }
        if (file.size > 6 * 1024 * 1024) {
            toast.warning("Ảnh vượt quá 6MB. Vui lòng chọn ảnh nhỏ hơn.");
            return;
        }

        // Resize ảnh về tối đa 672px để giảm mạnh số vision token cho Qwen2-VL (tăng tốc 4x-8x trên CPU)
        const reader = new FileReader();
        reader.onload = () => {
            const rawDataUrl = String(reader.result || '');
            const img = new Image();
            img.onload = () => {
                const MAX_DIM = 672;
                let { width, height } = img;
                if (width > MAX_DIM || height > MAX_DIM) {
                    const ratio = Math.min(MAX_DIM / width, MAX_DIM / height);
                    width = Math.round(width * ratio);
                    height = Math.round(height * ratio);
                }
                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);
                const optimizedDataUrl = canvas.toDataURL('image/jpeg', 0.85);
                setAiVisionForm(prev => ({
                    ...prev,
                    imageDataUrl: optimizedDataUrl,
                    imageName: file.name,
                    mimeType: 'image/jpeg'
                }));
            };
            img.onerror = () => {
                setAiVisionForm(prev => ({
                    ...prev,
                    imageDataUrl: rawDataUrl,
                    imageName: file.name,
                    mimeType: file.type
                }));
            };
            img.src = rawDataUrl;
        };
        reader.readAsDataURL(file);
    };

    const handleClearVisionImage = () => {
        setAiVisionForm(prev => ({ ...prev, imageDataUrl: '', imageName: '', mimeType: '' }));
        setAiVisionSummary('');
    };

    const handleGenerateVisionQuestions = async (e) => {
        if (e) e.preventDefault();
        if (!aiVisionForm.imageDataUrl) {
            toast.warning("Vui lòng tải lên một hình ảnh tài liệu/bài tập trước.");
            return;
        }
        setIsAiBusy(true);
        setAiBusyMessage('Đang chuyển sang mô hình VLM Qwen2-VL-7B-Instruct (tự động giải phóng Text model) để phân tích ảnh...');
        try {
            const res = await api.post('/api/ai/vision-questions', {
                imageBase64: aiVisionForm.imageDataUrl,
                mimeType: aiVisionForm.mimeType,
                topic: aiVisionForm.topic,
                difficulty: aiVisionForm.difficulty,
                count: Number(aiVisionForm.count) || 3,
                instructions: aiVisionForm.instructions
            }, {
                headers: { token: currentUser.accessToken }
            });
            const generated = Array.isArray(res.data?.questions) ? res.data.questions : [];
            setAiVisionSummary(res.data?.imageSummary || '');
            setAiGeneratedQuestions(generated);
            setAiSelectedIndexes(generated.map((_, idx) => idx));
            setAiLastModelUsed(res.data?.model || '');
            toast.success(`VLM đã tạo ${generated.length} câu hỏi kèm lời giải từ hình ảnh!`);
            fetchAiStatus();
        } catch (err) {
            const msg = typeof err.response?.data === 'string'
                ? err.response.data
                : (err.response?.data?.message || "Không thể phân tích hình ảnh lúc này.");
            toast.error(msg);
        } finally {
            setIsAiBusy(false);
            setAiBusyMessage('');
        }
    };

    const handleToggleSelectAiQuestion = (index) => {
        setAiSelectedIndexes(prev =>
            prev.includes(index) ? prev.filter(i => i !== index) : [...prev, index]
        );
    };

    const handleSaveSelectedAiQuestions = async () => {
        const chosen = aiGeneratedQuestions.filter((_, idx) => aiSelectedIndexes.includes(idx));
        if (chosen.length === 0) {
            toast.warning("Hãy chọn ít nhất 1 câu hỏi để lưu.");
            return;
        }
        setIsSavingAiQuestions(true);
        try {
            const savedIds = [];
            for (const q of chosen) {
                const res = await api.post('/api/questions', {
                    questionText: q.questionText,
                    options: q.options,
                    correctAnswer: q.correctAnswer,
                    explanation: q.explanation || '',
                    difficulty: q.difficulty || 'medium',
                    topic: q.topic || 'Khác',
                    owner: currentUser._id
                }, {
                    headers: { token: currentUser.accessToken }
                });
                if (res.data?._id) savedIds.push(res.data._id);
            }

            if (aiTargetSetId && savedIds.length > 0) {
                await api.put(`/api/sets/${aiTargetSetId}/add-questions`, {
                    questionIds: savedIds
                }, {
                    headers: { token: currentUser.accessToken }
                });
                fetchMySets();
            }

            await fetchQuestions();
            toast.success(
                aiTargetSetId
                    ? `Đã lưu ${savedIds.length} câu hỏi AI vào ngân hàng và thêm vào bộ đề!`
                    : `Đã lưu ${savedIds.length} câu hỏi AI vào ngân hàng câu hỏi!`
            );
            setAiGeneratedQuestions([]);
            setAiSelectedIndexes([]);
        } catch (err) {
            toast.error(err.response?.data?.message || "Lỗi khi lưu câu hỏi AI vào hệ thống.");
        } finally {
            setIsSavingAiQuestions(false);
        }
    };

    const handleLogout = () => {
        localStorage.removeItem('user');
        setCurrentUser(null);
        setSchoolMemberships([]);
        navigate('/');
    };

    const schoolActionLabel = schoolMemberships.length > 0 ? 'Trường của tôi' : 'Tham gia trường';

    return {
        navigate, 
        currentUser, 
        questions, 
        formData, 
        setFormData,
        mySets, 
        questionSetFormData, 
        setQuestionSetFormData, 
        teacherClasses, 
        savedSetsData,
        schoolActionLabel,
        activeTab,
        setActiveTab,
        isCreateSetModalOpen,
        isCreateQuestionModalOpen,
        isEditQuestionModalOpen,
        isAddToSetModalOpen,
        targetQuestionForSet,
        editingQuestionData,
        setEditingQuestionData,
        handleOpenCreateSetModal,
        handleCloseCreateSetModal,
        handleOpenCreateQuestionModal,
        handleCloseCreateQuestionModal,
        handleOpenEditQuestionModal,
        handleCloseEditQuestionModal,
        handleSaveEditQuestion,
        handleOpenAddToSetModal,
        handleCloseAddToSetModal,
        handleSelectSetForQuestion,
        handleCreateSet, 
        handleCreateQuestion, 
        handleDeleteSet,
        handleDeleteQuestion, 
        handleRemoveSavedSet, 
        handleExport,
        handleLogout,
        handleToggleAnonymous,
        handleTogglePrivacy,
        // AI Studio state & handlers
        aiSubTab,
        setAiSubTab,
        aiGatewayStatus,
        isCheckingAiStatus,
        fetchAiStatus,
        isAiBusy,
        aiBusyMessage,
        aiExplainTargetId,
        setAiExplainTargetId,
        aiExplainResult,
        isGeneratingModalExplanation,
        handleGenerateModalExplanation,
        handleExplainExistingQuestion,
        handleSaveAiExplanationToQuestion,
        aiSimilarForm,
        setAiSimilarForm,
        handleSelectSimilarSeed,
        handleQuickSimilarFromCard,
        handleGenerateSimilarQuestions,
        aiVisionForm,
        setAiVisionForm,
        aiVisionSummary,
        handleVisionImageChange,
        handleClearVisionImage,
        handleGenerateVisionQuestions,
        aiGeneratedQuestions,
        aiSelectedIndexes,
        handleToggleSelectAiQuestion,
        aiTargetSetId,
        setAiTargetSetId,
        aiLastModelUsed,
        isSavingAiQuestions,
        handleSaveSelectedAiQuestions
    };
};

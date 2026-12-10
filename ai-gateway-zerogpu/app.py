import os

# Direct Hugging Face cache to writable /tmp on Spaces
os.environ.setdefault("HF_HUB_CACHE", "/tmp/huggingface_cache")
os.environ.setdefault("TORCH_HOME", "/tmp/torch_cache")

# IMPORTANT: spaces MUST be imported before torch / CUDA libraries on ZeroGPU
import spaces  # noqa: E402

import base64
import gc
import hmac
import io
import json
import re
import threading
import time
import traceback
from typing import Any, Dict, List, Optional

import gradio as gr
import torch
from huggingface_hub import snapshot_download
from PIL import Image
from transformers import (
    AutoModelForCausalLM,
    AutoProcessor,
    AutoTokenizer,
    BitsAndBytesConfig,
    Qwen2VLForConditionalGeneration,
)

TEXT_MODEL_ID = os.environ.get("HF_TEXT_MODEL", "Qwen/Qwen2.5-7B-Instruct").strip()
VISION_MODEL_ID = os.environ.get("HF_VISION_MODEL", "Qwen/Qwen2-VL-7B-Instruct").strip()
API_KEY = os.environ.get("AI_GATEWAY_API_KEY", "").strip()

ALLOWED_TOPICS = [
    "Toán", "Tiếng Anh", "Vật lý", "Hoá học",
    "Sinh học", "Tiếng Việt", "Lịch sử", "Tin học", "Khác"
]
ALLOWED_DIFFICULTIES = {"easy", "medium", "hard"}

_model_lock = threading.Lock()
_downloaded_models: set = set()
_state: Dict[str, Any] = {
    "role": None,        # "text" | "vision" | None
    "model_id": None,
    "model": None,
    "tokenizer": None,
    "processor": None,
}


def _verify_api_key(provided: str) -> None:
    if not API_KEY:
        return
    if not provided or not hmac.compare_digest(str(provided).strip(), API_KEY):
        raise ValueError("UNAUTHORIZED: API key của AI Gateway không hợp lệ hoặc bị thiếu.")


def _prefetch_model_on_cpu(role: str) -> str:
    """Download model weights to /tmp on CPU BEFORE entering @spaces.GPU to avoid GPU timeout."""
    target_id = VISION_MODEL_ID if role == "vision" else TEXT_MODEL_ID
    if target_id not in _downloaded_models:
        print(f"[APEC-AI] Prefetching {target_id} on CPU...", flush=True)
        snapshot_download(repo_id=target_id)
        _downloaded_models.add(target_id)
        print(f"[APEC-AI] Prefetch complete: {target_id}", flush=True)
    return target_id


def _quant_config() -> BitsAndBytesConfig:
    compute_dtype = torch.bfloat16 if torch.cuda.is_available() and torch.cuda.is_bf16_supported() else torch.float16
    return BitsAndBytesConfig(
        load_in_4bit=True,
        bnb_4bit_quant_type="nf4",
        bnb_4bit_use_double_quant=True,
        bnb_4bit_compute_dtype=compute_dtype,
    )


def _unload_current_model() -> None:
    if _state["model"] is not None:
        del _state["model"]
    if _state["tokenizer"] is not None:
        del _state["tokenizer"]
    if _state["processor"] is not None:
        del _state["processor"]
    _state["role"] = None
    _state["model_id"] = None
    _state["model"] = None
    _state["tokenizer"] = None
    _state["processor"] = None
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def _ensure_model(role: str) -> None:
    """Strictly load ONLY ONE model at a time (Dynamic Model Loading/Unloading)."""
    target_id = VISION_MODEL_ID if role == "vision" else TEXT_MODEL_ID
    if _state["role"] == role and _state["model"] is not None:
        return

    print(f"[APEC-AI] Switching GPU model -> {target_id}", flush=True)
    _unload_current_model()
    qconfig = _quant_config()

    if role == "text":
        tokenizer = AutoTokenizer.from_pretrained(target_id, trust_remote_code=True)
        model = AutoModelForCausalLM.from_pretrained(
            target_id,
            quantization_config=qconfig,
            device_map="auto",
            trust_remote_code=True,
        )
        _state["tokenizer"] = tokenizer
        _state["model"] = model
    else:
        processor = AutoProcessor.from_pretrained(
            target_id,
            min_pixels=256 * 28 * 28,
            max_pixels=672 * 672,
            trust_remote_code=True,
        )
        model = Qwen2VLForConditionalGeneration.from_pretrained(
            target_id,
            quantization_config=qconfig,
            device_map="auto",
            trust_remote_code=True,
        )
        _state["processor"] = processor
        _state["model"] = model

    _state["role"] = role
    _state["model_id"] = target_id


def _extract_json(raw_text: str) -> Dict[str, Any]:
    text = (raw_text or "").strip()
    candidates = [text]
    fenced = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.IGNORECASE)
    if fenced:
        candidates.append(fenced.group(1).strip())
    first, last = text.find("{"), text.rfind("}")
    if first != -1 and last > first:
        candidates.append(text[first : last + 1])

    for cand in candidates:
        try:
            parsed = json.loads(cand)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            continue
    raise ValueError(f"INVALID_MODEL_JSON: Không thể phân tích JSON từ AI ({text[:220]})")


def _normalize_question(raw: Any, fallback_topic: str = "Khác", fallback_diff: str = "medium") -> Optional[Dict[str, Any]]:
    if not isinstance(raw, dict):
        return None
    q_text = str(raw.get("questionText") or raw.get("question") or "").strip()
    if not q_text:
        return None

    raw_opts = raw.get("options")
    options: List[str] = []
    if isinstance(raw_opts, list):
        options = [str(o or "").strip() for o in raw_opts if str(o or "").strip()]
    elif isinstance(raw_opts, dict):
        options = [str(raw_opts.get(k) or "").strip() for k in ["A", "B", "C", "D"] if str(raw_opts.get(k) or "").strip()]

    if len(options) < 4:
        return None
    options = options[:4]

    correct = str(raw.get("correctAnswer") or raw.get("answer") or "").strip()
    letters = ["A", "B", "C", "D"]
    if correct.upper() in letters and correct not in options:
        correct = options[letters.index(correct.upper())]
    elif correct not in options:
        m = re.match(r"^([A-D])[.):\s-]+(.+)$", correct, re.IGNORECASE)
        if m:
            stripped = m.group(2).strip()
            correct = stripped if stripped in options else options[letters.index(m.group(1).upper())]
        else:
            fuzzy = next((o for o in options if o.lower() == correct.lower()), None)
            correct = fuzzy or options[0]

    diff = str(raw.get("difficulty") or fallback_diff or "medium").lower().strip()
    if diff not in ALLOWED_DIFFICULTIES:
        diff = "medium"

    return {
        "questionText": q_text,
        "options": options,
        "correctAnswer": correct,
        "difficulty": diff,
        "topic": str(raw.get("topic") or fallback_topic or "Khác").strip() or "Khác",
        "explanation": str(raw.get("explanation") or "").strip(),
    }


@spaces.GPU(duration=120)
def _generate_text_json_gpu(system: str, user: str, max_new_tokens: int = 512, temperature: float = 0.2) -> Dict[str, Any]:
    with _model_lock:
        started = time.time()
        _ensure_model("text")
        tokenizer = _state["tokenizer"]
        model = _state["model"]

        messages = [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ]
        prompt = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        inputs = tokenizer([prompt], return_tensors="pt").to(model.device)

        with torch.inference_mode():
            output_ids = model.generate(
                **inputs,
                max_new_tokens=max_new_tokens,
                do_sample=temperature > 0.05,
                temperature=max(temperature, 0.01),
                top_p=0.9,
            )

        generated_ids = output_ids[:, inputs.input_ids.shape[1]:]
        raw_out = tokenizer.batch_decode(generated_ids, skip_special_tokens=True)[0]
        return {
            "data": _extract_json(raw_out),
            "model": TEXT_MODEL_ID,
            "durationMs": int((time.time() - started) * 1000),
        }


def _decode_base64_image(image_base64: str) -> Image.Image:
    cleaned = re.sub(r"^data:image/[a-zA-Z0-9.+-]+;base64,", "", str(image_base64 or "")).strip()
    if not cleaned:
        raise ValueError("MISSING_IMAGE: Vui lòng cung cấp hình ảnh hợp lệ.")
    raw_bytes = base64.b64decode(cleaned)
    img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
    img.thumbnail((672, 672))
    return img


@spaces.GPU(duration=120)
def _generate_vision_json_gpu(system: str, user: str, image_base64: str, max_new_tokens: int = 768) -> Dict[str, Any]:
    with _model_lock:
        started = time.time()
        img = _decode_base64_image(image_base64)
        _ensure_model("vision")
        processor = _state["processor"]
        model = _state["model"]

        messages = [
            {"role": "system", "content": [{"type": "text", "text": system}]},
            {
                "role": "user",
                "content": [
                    {"type": "image", "image": img},
                    {"type": "text", "text": user},
                ],
            },
        ]
        text_prompt = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        inputs = processor(text=[text_prompt], images=[img], padding=True, return_tensors="pt").to(model.device)

        with torch.inference_mode():
            output_ids = model.generate(
                **inputs,
                max_new_tokens=max_new_tokens,
                do_sample=True,
                temperature=0.25,
                top_p=0.9,
            )

        generated_ids = output_ids[:, inputs.input_ids.shape[1]:]
        raw_out = processor.batch_decode(generated_ids, skip_special_tokens=True)[0]
        return {
            "data": _extract_json(raw_out),
            "model": VISION_MODEL_ID,
            "durationMs": int((time.time() - started) * 1000),
        }


def _ok(payload: Dict[str, Any]) -> str:
    return json.dumps({"ok": True, "result": payload}, ensure_ascii=False)


def _err(exc: Exception) -> str:
    traceback.print_exc()
    msg = str(exc)
    code = "AI_GATEWAY_ERROR"
    status = 500
    if msg.startswith("UNAUTHORIZED:"):
        code, status = "UNAUTHORIZED", 401
        msg = msg.split(":", 1)[1].strip()
    elif msg.startswith("MISSING_") or msg.startswith("INVALID_INPUT"):
        code, status = "BAD_REQUEST", 400
    elif msg.startswith("INVALID_MODEL_JSON"):
        code, status = "INVALID_MODEL_JSON", 502
    return json.dumps({"ok": False, "statusCode": status, "code": code, "message": msg}, ensure_ascii=False)


def api_search_sets(api_key: str, payload_json: str) -> str:
    try:
        _verify_api_key(api_key)
        body = json.loads(payload_json or "{}")
        query = str(body.get("query") or "").strip()
        sets = body.get("sets") if isinstance(body.get("sets"), list) else []
        if not query:
            raise ValueError("MISSING_QUERY: Vui lòng nhập nội dung cần tìm kiếm.")

        lines = []
        valid_ids = set()
        for s in sets[:25]:
            sid = str(s.get("id") or s.get("_id") or "")
            valid_ids.add(sid)
            topic = str(s.get("topic") or "Khác").replace("|", "/")[:32]
            title = str(s.get("title") or "").replace("|", "/")[:80]
            desc = re.sub(r"[\r\n|]+", " ", str(s.get("description") or ""))[:55]
            lines.append(f"{sid}|{topic}|{title}" + (f" - {desc}" if desc else ""))

        system = "Bạn là trợ lý tìm kiếm học thuật EasyLearn. Phân tích truy vấn học sinh và chọn bộ đề phù hợp nhất. CHỈ trả về JSON hợp lệ, không markdown."
        user = "\n".join([
            f'Truy vấn: "{query}"',
            f'Môn chuẩn: {", ".join(ALLOWED_TOPICS)}',
            "Ứng viên (id|môn|tiêu đề):",
            *lines,
            'Trả về JSON: {"normalizedIntent":"ngắn gọn","detectedTopics":["tối đa 2 môn"],"keywords":["3-5 từ khóa"],"difficulty":"easy|medium|hard|any","rankedSetIds":["id phù hợp nhất"],"summary":"1 câu gợi ý ngắn tiếng Việt"}',
        ])

        _prefetch_model_on_cpu("text")
        out = _generate_text_json_gpu(system, user, max_new_tokens=256, temperature=0.15)
        data = out["data"]
        ranked = [str(i) for i in (data.get("rankedSetIds") or []) if str(i) in valid_ids]

        return _ok({
            "normalizedIntent": str(data.get("normalizedIntent") or query).strip(),
            "detectedTopics": [str(t).strip() for t in (data.get("detectedTopics") or []) if str(t).strip()][:3],
            "keywords": [str(k).strip() for k in (data.get("keywords") or []) if str(k).strip()][:8],
            "difficulty": str(data.get("difficulty") or "any").strip(),
            "rankedSetIds": ranked,
            "summary": str(data.get("summary") or "").strip(),
            "model": out["model"],
            "durationMs": out["durationMs"],
        })
    except Exception as exc:
        return _err(exc)


def api_explain_question(api_key: str, payload_json: str) -> str:
    try:
        _verify_api_key(api_key)
        body = json.loads(payload_json or "{}")
        q_text = str(body.get("questionText") or "").strip()
        options = [str(o or "").strip() for o in (body.get("options") or [])]
        correct = str(body.get("correctAnswer") or "").strip()
        topic = str(body.get("topic") or "Khác").strip()

        if not q_text or len(options) < 2 or not correct:
            raise ValueError("INVALID_INPUT: Cần nội dung câu hỏi, các phương án và đáp án đúng.")

        labels = ["A", "B", "C", "D"]
        opt_lines = "\n".join(f"{labels[i]}. {opt}" for i, opt in enumerate(options[:4]))

        system = "Bạn là trợ lý sư phạm cho giáo viên Việt Nam trên EasyLearn. Viết lời giải thích ngắn gọn, chính xác, dễ hiểu. CHỈ trả về JSON hợp lệ, không markdown."
        user = "\n".join([
            f"Môn học: {topic}",
            f"Câu hỏi: {q_text}",
            f"Các phương án:\n{opt_lines}",
            f"Đáp án đúng: {correct}",
            'Trả về JSON: {"explanation":"2-4 câu tiếng Việt giải thích rõ đáp án đúng","keyConcept":"Khái niệm cốt lõi","tip":"1 câu mẹo ghi nhớ"}',
        ])

        _prefetch_model_on_cpu("text")
        out = _generate_text_json_gpu(system, user, max_new_tokens=384, temperature=0.25)
        data = out["data"]
        return _ok({
            "explanation": str(data.get("explanation") or "").strip(),
            "keyConcept": str(data.get("keyConcept") or "").strip(),
            "tip": str(data.get("tip") or "").strip(),
            "model": out["model"],
            "durationMs": out["durationMs"],
        })
    except Exception as exc:
        return _err(exc)


def api_generate_similar(api_key: str, payload_json: str) -> str:
    try:
        _verify_api_key(api_key)
        body = json.loads(payload_json or "{}")
        q_text = str(body.get("questionText") or "").strip()
        options = [str(o or "").strip() for o in (body.get("options") or [])]
        correct = str(body.get("correctAnswer") or "").strip()
        topic = str(body.get("topic") or "Khác").strip()
        difficulty = str(body.get("difficulty") or "medium").strip()
        count = min(max(int(body.get("count") or 3), 1), 5)

        if not q_text:
            raise ValueError("MISSING_SEED_QUESTION: Vui lòng cung cấp câu hỏi mẫu.")

        system = (
            "Bạn là chuyên gia ra đề trắc nghiệm trên EasyLearn. Tạo câu hỏi mới tương tự chủ đề/dạng bài nhưng KHÔNG sao chép nguyên văn. "
            "Mỗi câu bắt buộc có đúng 4 phương án khác nhau, correctAnswer trùng chính xác 1 phương án, kèm lời giải thích ngắn. CHỈ trả về JSON hợp lệ."
        )
        user = "\n".join([
            f"Số lượng câu cần tạo: {count}",
            f"Chủ đề: {topic}",
            f"Độ khó: {difficulty}",
            f"Câu hỏi gốc: {q_text}",
            f"Phương án gốc: {', '.join(options)}" if options else "",
            f"Đáp án gốc: {correct}" if correct else "",
            'Trả về JSON: {"questions":[{"questionText":"...","options":["A","B","C","D"],"correctAnswer":"...","difficulty":"easy|medium|hard","topic":"...","explanation":"..."}]}',
        ])

        _prefetch_model_on_cpu("text")
        out = _generate_text_json_gpu(system, user, max_new_tokens=900, temperature=0.45)
        raw_list = out["data"].get("questions") if isinstance(out["data"].get("questions"), list) else []
        questions = [q for q in (_normalize_question(item, topic, difficulty) for item in raw_list) if q][:count]
        if not questions:
            raise ValueError("INVALID_MODEL_JSON: AI chưa sinh được câu hỏi hợp lệ.")

        return _ok({"questions": questions, "model": out["model"], "durationMs": out["durationMs"]})
    except Exception as exc:
        return _err(exc)


def api_vision_questions(api_key: str, payload_json: str) -> str:
    try:
        _verify_api_key(api_key)
        body = json.loads(payload_json or "{}")
        image_b64 = str(body.get("imageBase64") or "").strip()
        topic = str(body.get("topic") or "").strip()
        difficulty = str(body.get("difficulty") or "medium").strip()
        count = min(max(int(body.get("count") or 3), 1), 5)
        instructions = str(body.get("instructions") or "").strip()

        system = (
            "Bạn là trợ lý đọc hình ảnh bài tập/tài liệu để tạo câu hỏi trắc nghiệm cho giáo viên Việt Nam. "
            "Mỗi câu bắt buộc có đúng 4 phương án khác nhau, correctAnswer trùng chính xác 1 phương án, kèm lời giải thích bám sát hình ảnh. CHỈ trả về JSON hợp lệ."
        )
        user = "\n".join(filter(None, [
            f"Phân tích hình ảnh và tạo {count} câu hỏi trắc nghiệm bằng tiếng Việt.",
            f"Chủ đề ưu tiên: {topic}" if topic else "Tự động xác định chủ đề môn học.",
            f"Độ khó: {difficulty}",
            f"Yêu cầu thêm: {instructions}" if instructions else "",
            'Trả về JSON: {"imageSummary":"tóm tắt 1-2 câu","detectedTopic":"tên môn","questions":[{"questionText":"...","options":["A","B","C","D"],"correctAnswer":"...","difficulty":"easy|medium|hard","topic":"...","explanation":"..."}]}',
        ]))

        _prefetch_model_on_cpu("vision")
        out = _generate_vision_json_gpu(system, user, image_b64, max_new_tokens=900)
        data = out["data"]
        detected_topic = str(data.get("detectedTopic") or topic or "Khác").strip()
        raw_list = data.get("questions") if isinstance(data.get("questions"), list) else []
        questions = [q for q in (_normalize_question(item, detected_topic, difficulty) for item in raw_list) if q][:count]
        if not questions:
            raise ValueError("INVALID_MODEL_JSON: Chưa trích xuất được câu hỏi hợp lệ từ hình ảnh.")

        return _ok({
            "imageSummary": str(data.get("imageSummary") or "").strip(),
            "detectedTopic": detected_topic,
            "questions": questions,
            "model": out["model"],
            "durationMs": out["durationMs"],
        })
    except Exception as exc:
        return _err(exc)


with gr.Blocks(title="APEC EduGame AI Gateway") as demo:
    gr.Markdown(
        "## APEC EduGame AI Gateway (ZeroGPU)\n"
        f"- **Text Model**: `{TEXT_MODEL_ID}` (4-bit NF4)\n"
        f"- **Vision Model**: `{VISION_MODEL_ID}` (4-bit NF4)\n"
        "- **VRAM Policy**: Dynamic Single-Model Loading (chỉ 1 model tại 1 thời điểm)\n"
        "- **Status**: Ready (Gradio API endpoints: `/search_sets`, `/explain_question`, `/generate_similar`, `/vision_questions`)"
    )

    k1, p1, o1 = gr.Textbox(visible=False), gr.Textbox(visible=False), gr.Textbox(visible=False)
    gr.Button("search_sets", visible=False).click(api_search_sets, [k1, p1], o1, api_name="search_sets")

    k2, p2, o2 = gr.Textbox(visible=False), gr.Textbox(visible=False), gr.Textbox(visible=False)
    gr.Button("explain_question", visible=False).click(api_explain_question, [k2, p2], o2, api_name="explain_question")

    k3, p3, o3 = gr.Textbox(visible=False), gr.Textbox(visible=False), gr.Textbox(visible=False)
    gr.Button("generate_similar", visible=False).click(api_generate_similar, [k3, p3], o3, api_name="generate_similar")

    k4, p4, o4 = gr.Textbox(visible=False), gr.Textbox(visible=False), gr.Textbox(visible=False)
    gr.Button("vision_questions", visible=False).click(api_vision_questions, [k4, p4], o4, api_name="vision_questions")


if __name__ == "__main__":
    demo.queue(max_size=12).launch(
        server_name="0.0.0.0",
        server_port=int(os.environ.get("PORT", "7860")),
        ssr_mode=False,
    )

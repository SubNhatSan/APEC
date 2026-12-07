---
title: APEC EduGame AI Gateway
emoji: 🤖
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
---

# APEC EduGame AI Gateway (Ollama + Qwen SLM/VLM)

AI Gateway dành cho **APEC EduGame**, sẵn sàng deploy lên **Hugging Face Docker Spaces (CPU Basic: 2 vCPU, 16 GB RAM)** hoặc chạy **Local**.

## Mô hình sử dụng (Quantized Q4_K_M)
- **Text Generation & Search Gateway**: `Qwen/Qwen2.5-7B-Instruct` (`qwen2.5:7b-instruct-q4_K_M`)
- **Vision-Language (VLM)**: `Qwen/Qwen2-VL-7B-Instruct` (`hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M`)

## Chiến lược quản lý RAM/VRAM
- `OLLAMA_MAX_LOADED_MODELS=1` và `OLLAMA_NUM_PARALLEL=1`.
- Hàng đợi tuần tự FIFO (`concurrency = 1`) trong `ModelManager`.
- Khi chuyển đổi giữa **Text ↔ Vision**, gateway chủ động gọi unload (`keep_alive: 0`) cho model cũ trước khi nạp model mới, đảm bảo **tại một thời điểm chỉ duy nhất 1 model nằm trong bộ nhớ**.
- Giới hạn `num_ctx=2048`, `num_predict=1024`, `keep_alive=5m` để tối ưu cho 16 GB RAM.

## Endpoints
- `GET /health` — Health check (không yêu cầu API key)
- `GET /v1/status` — Trạng thái model đang nạp & hàng đợi
- `POST /v1/ai/search-sets` — Phân tích truy vấn học sinh & xếp hạng bộ đề thư viện
- `POST /v1/ai/explain-question` — Sinh lời giải thích tự động cho câu hỏi
- `POST /v1/ai/generate-similar` — Sinh câu hỏi trắc nghiệm tương tự
- `POST /v1/ai/vision-questions` — Sinh câu hỏi & giải thích từ hình ảnh (VLM)

## Biến môi trường cần cấu hình trên Hugging Face Spaces (Settings → Variables and secrets)
- **Secret**: `AI_GATEWAY_API_KEY` (khớp với biến cùng tên trên Render Backend)
- **Variable (tùy chọn)**: `AI_PRELOAD_TEXT_MODEL=true`, `OLLAMA_TEXT_MODEL`, `OLLAMA_VISION_MODEL`, `AI_TEXT_NUM_CTX=2048`

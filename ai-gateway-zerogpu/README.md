---
title: APEC EduGame AI Gateway
emoji: 🤖
colorFrom: blue
colorTo: indigo
sdk: gradio
sdk_version: 5.23.1
python_version: "3.10"
app_file: app.py
pinned: false
---

# APEC EduGame AI Gateway (Hugging Face Gradio + ZeroGPU)

AI Gateway miễn phí chạy trên **Hugging Face ZeroGPU (Gradio SDK)** cho nền tảng **APEC EduGame**.

## Mô hình sử dụng (4-bit Quantized, Dynamic Single-Model Loading)
- **Text Generation & Library Search**: `Qwen/Qwen2.5-7B-Instruct`
- **Vision-Language (VLM)**: `Qwen/Qwen2-VL-7B-Instruct`
- Tại một thời điểm chỉ **duy nhất 1 mô hình** được nạp vào GPU/RAM; khi chuyển đổi Text ↔ Vision, hệ thống tự động giải phóng mô hình cũ (`del` + `gc.collect()` + `torch.cuda.empty_cache()`).

## Biến môi trường trên Space (Settings → Variables and secrets)
- **Secret**: `AI_GATEWAY_API_KEY` (khớp với biến `AI_GATEWAY_API_KEY` trên Render Backend)
- **Variable (tùy chọn)**: `HF_TEXT_MODEL=Qwen/Qwen2.5-7B-Instruct`, `HF_VISION_MODEL=Qwen/Qwen2-VL-7B-Instruct`

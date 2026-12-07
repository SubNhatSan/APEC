# Hướng Dẫn Triển Khai AI Gateway (Hugging Face Docker Spaces + Render + Vercel)

Kiến trúc triển khai chuẩn:
**Vercel (React Frontend)** → **Render (Express Backend)** → **Hugging Face Docker Spaces (Ollama + AI Gateway)**

---

## 1. Mô hình & Chiến lược RAM/VRAM
- **Text Generation & Library Search**: `Qwen/Qwen2.5-7B-Instruct` → Ollama tag `qwen2.5:7b-instruct-q4_K_M` (~4.7 GB RAM).
- **Vision-Language (VLM)**: `Qwen/Qwen2-VL-7B-Instruct` → Ollama HF GGUF `hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M` (~6–7 GB RAM kèm projector).
- **Chính sách 1 model tại một thời điểm**:
  - `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_NUM_PARALLEL=1`, `AI_TEXT_NUM_CTX=2048`, `AI_VISION_NUM_CTX=2048`.
  - `ModelManager` tuần tự hóa hàng đợi (`concurrency = 1`) và chủ động unload (`keep_alive: 0`) mô hình cũ trước khi nạp mô hình mới → vận hành an toàn trên **HF Spaces CPU Basic (2 vCPU, 16 GB RAM)**.

---

## 2. Chạy thử trên máy Local
1. Cài [Ollama](https://ollama.com) và tải 2 model (hoặc bật `AI_AUTO_PULL=true` để tự tải khi gọi lần đầu):
   ```bash
   ollama pull qwen2.5:7b-instruct-q4_K_M
   ollama pull hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M
   ```
2. Khởi động AI Gateway:
   ```powershell
   cd ai-gateway
   $env:AI_GATEWAY_API_KEY="local-dev-secret"
   npm start
   ```
3. Trong `server/.env`, cấu hình:
   ```dotenv
   AI_GATEWAY_MODE=local
   AI_GATEWAY_LOCAL_URL=http://127.0.0.1:7860
   AI_GATEWAY_API_KEY=local-dev-secret
   ```
4. Kiểm tra nhanh: `GET http://127.0.0.1:7860/health` và `GET http://127.0.0.1:5000/api/ai/status`.

---

## 3. Triển khai AI Gateway lên Hugging Face Docker Spaces
1. Tạo một Space mới trên Hugging Face:
   - **SDK**: `Docker` (Blank template)
   - **Hardware**: `CPU basic · 2 vCPU · 16 GB RAM`
   - **Visibility**: Public hoặc Private (nếu Private cần thêm `HF_TOKEN` trên Render).
2. Push toàn bộ nội dung thư mục `ai-gateway/` lên root của Space repo (gồm `README.md`, `Dockerfile`, `start.sh`, `package.json`, `server.js`, `src/`).
3. Vào **Space → Settings → Variables and secrets**:
   - **Secret** `AI_GATEWAY_API_KEY`: chuỗi bí mật ngẫu nhiên (dùng chung với Render).
   - **Variable** (tùy chọn):
     - `AI_PRELOAD_TEXT_MODEL=true` (tự động kéo `qwen2.5:7b-instruct-q4_K_M` nền sau khi container lên).
     - `AI_TEXT_NUM_CTX=2048`, `AI_VISION_NUM_CTX=2048`, `AI_KEEP_ALIVE=5m`.
4. Sau khi Space ở trạng thái **Running**, kiểm tra:
   `https://<hf-user>-<space-name>.hf.space/health` → trả về HTTP 200 và `{"status":"ok", ...}`.

---

## 4. Kết nối Render Backend với Hugging Face Spaces
Trong **Render → Web Service → Environment**, thêm các biến sau rồi **Save & Deploy**:

```dotenv
AI_GATEWAY_MODE=huggingface
AI_GATEWAY_HF_URL=https://<hf-user>-<space-name>.hf.space
AI_GATEWAY_API_KEY=<cùng giá trị Secret trên HF Space>
# Chỉ cần nếu HF Space đặt ở chế độ Private:
# HF_TOKEN=hf_xxxxxxxxxxxxxxxxxxxxxxxxx
AI_TIMEOUT_MS=180000
AI_COLD_START_RETRIES=2
AI_COLD_START_DELAY_MS=3000
```

Frontend trên **Vercel** không cần đổi thêm biến môi trường vì mọi request AI đi qua Render Backend (`/api/ai/*`), giữ kín `AI_GATEWAY_API_KEY` và `HF_TOKEN`.

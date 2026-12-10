# EasyLearn (APEC EduGame)

Nền tảng học tập kết hợp trò chơi (EdTech Game) tích hợp Trợ lý AI (SLM/VLM), giúp giáo viên biên soạn ngân hàng câu hỏi, quản lý lớp học/cộng đồng trường và giúp học sinh ôn luyện kiến thức thông qua trò chơi trắc nghiệm tương tác (Solo & Multiplayer).

---

## 1. Giới thiệu về Project Web

### 1.1. Mục tiêu & Đối tượng sử dụng
- **Học sinh / Người học**: Ôn luyện trắc nghiệm thông qua game tương tác trực tiếp trên trình duyệt (chơi đơn hoặc thi đấu phòng trực tuyến theo mã PIN/QR), tìm kiếm bộ đề thông minh bằng AI và tranh tài trên Bảng Xếp Hạng Tuần / Toàn thời gian.
- **Giáo viên**: Tạo và quản lý ngân hàng câu hỏi, bộ đề (công khai, riêng tư, ẩn danh), xuất đề ra file **Excel / PDF**, tổ chức lớp học, quản lý cộng đồng trường và sử dụng **Trợ lý AI** để sinh lời giải tự động, tạo câu hỏi tương tự hoặc tạo câu hỏi kèm giải thích từ hình ảnh bài tập.
- **Quản trị viên (Admin)**: Quản lý hệ thống trường học, phê duyệt yêu cầu thành lập trường mới và xử lý báo cáo vi phạm nội dung.

### 1.2. Các tính năng chính
- **Trò chơi trắc nghiệm tương tác (Godot HTML5)**: Nhúng trực tiếp qua `iframe`, hỗ trợ chế độ **Chơi đơn (Solo)**, **Thử thách Tuần (Weekly Challenge)** và **Thi đấu phòng trực tuyến (Multiplayer)** theo thời gian thực qua Socket.IO (mã PIN 6 số & QR Code).
- **Thư viện đề thi cộng đồng (`/library`)**: Tìm kiếm, lọc đa tiêu chí (môn học, tác giả, phân loại, lượt chơi/thích), thả tim, lưu bộ đề, sao chép về Studio, xuất Excel/PDF và **Tìm kiếm thông minh bằng AI** theo ngôn ngữ tự nhiên.
- **Góc Sáng Tạo — Studio (`/studio`)**: Quản lý bộ đề, ngân hàng câu hỏi lẻ, bộ đề đã lưu và **Trợ lý soạn đề AI** với 3 chức năng:
  - Sinh lời giải thích tự động cho câu hỏi.
  - Sinh các câu hỏi trắc nghiệm tương tự từ câu hỏi mẫu.
  - Tạo câu hỏi trắc nghiệm kèm lời giải từ hình ảnh tài liệu/bài tập.
- **Lớp học & Cộng đồng trường (`/teacher/dashboard`, `/student/classes`, `/schools`)**: Tạo lớp với mã tham gia 8 ký tự, quản lý học sinh & trợ giảng, gán bộ đề vào lớp, đăng thông báo trường và gửi/duyệt đơn thành lập trường.
- **Tài khoản & Bảng xếp hạng (`/profile`, `/leaderboard`, `/forgot-password`)**: Hồ sơ cá nhân, đổi mật khẩu, khôi phục mật khẩu bằng **Email OTP**, Dark/Light Mode và Bảng xếp hạng vinh danh Top 3.

### 1.3. Công nghệ sử dụng
| Thành phần | Công nghệ |
| :--- | :--- |
| **Frontend** | React 19, React Router v7, Axios, Lucide React, HTML5/CSS3 (Dark/Light Mode) |
| **Game học tập** | Godot Engine 4 (xuất HTML5 / WebAssembly) |
| **Backend & Realtime** | Node.js, Express 5, Socket.IO, JWT, Bcryptjs, ExcelJS, PDFKit, QRCode, Brevo API / Nodemailer |
| **Cơ sở dữ liệu** | PostgreSQL (Supabase) lưu trữ JSONB kèm Row Level Security |
| **AI (SLM & VLM)** | `Qwen/Qwen2.5-7B-Instruct` (SLM) & `Qwen/Qwen2-VL-7B-Instruct` (VLM), lượng tử hóa 4-bit (Ollama GGUF / BitsAndBytes NF4), cơ chế Dynamic Model Loading (chỉ nạp 1 mô hình tại 1 thời điểm) |
| **Deployment** | Vercel (Frontend) → Render (Backend) → Supabase (Database) → Hugging Face Spaces ZeroGPU (AI Server) |

### 1.4. Cấu trúc thư mục chính
```text
APECDeploy/
├── client/                  # Frontend React 19 + bản build Godot HTML5 (public/game/)
├── server/                  # Backend Express 5 + Socket.IO + PostgreSQL + AI Client
├── ai-gateway/              # AI Gateway (Node.js + Ollama) dùng cho máy local / Docker
├── ai-gateway-zerogpu/      # AI Gateway (Gradio + ZeroGPU) dùng cho Hugging Face Spaces Free
└── deploy/                  # Tài liệu hướng dẫn triển khai (DEPLOY.md, AI_DEPLOYMENT.md)
```

---

## 2. Hướng dẫn cài đặt và chạy Local

### 2.1. Yêu cầu môi trường
- **Node.js** `>= 20.x` (khuyên dùng bản LTS mới nhất) và **npm**.
- **PostgreSQL** (chạy PostgreSQL cài sẵn trên máy hoặc dùng một project miễn phí trên [Supabase](https://supabase.com)).
- *(Tùy chọn — chỉ cần nếu muốn chạy AI ở máy local)*: **[Ollama](https://ollama.com/download)** và trống khoảng ~12 GB ổ cứng để tải 2 mô hình lượng tử hóa.

---

### 2.2. Cài đặt Dependencies
Clone repository về máy và cài gói cho cả Backend lẫn Frontend:

```bash
git clone https://github.com/SubNhatSan/APEC.git
cd APEC
```

**Cài đặt cho Backend (`server/`):**
```bash
cd server
npm install
```

**Cài đặt cho Frontend (`client/`):**
```bash
cd ../client
npm install
```

---

### 2.3. Cấu hình biến môi trường

#### 1) Cấu hình Backend (`server/.env`)
Tạo file `server/.env` dựa trên `server/.env.example`:

```dotenv
# Chuỗi kết nối PostgreSQL local hoặc Supabase Session Pooler
# Nếu dùng Supabase ở local, thêm ?sslmode=no-verify ở cuối URI
DATABASE_URL=postgresql://postgres:your_password@127.0.0.1:5432/easylearn

# Chuỗi bí mật ký JWT (tùy chọn chuỗi dài ngẫu nhiên)
JWT_SECRET=local_dev_jwt_secret_key_1234567890
FRONTEND_ORIGINS=http://localhost:3000,http://127.0.0.1:3000

# --- Cấu hình AI Gateway (chọn chế độ local hoặc zerogpu) ---
AI_GATEWAY_MODE=local
AI_GATEWAY_LOCAL_URL=http://127.0.0.1:7860
AI_GATEWAY_API_KEY=local-dev-secret
AI_TIMEOUT_MS=180000
AI_COLD_START_RETRIES=2
AI_COLD_START_DELAY_MS=3000

# --- Tùy chọn: Email OTP Quên mật khẩu (bỏ trống nếu chưa cần test OTP) ---
# BREVO_API_KEY=
# BREVO_SENDER_EMAIL=
```

> **Lưu ý về Database:** Khi khởi động lần đầu, Backend sẽ tự động khởi tạo schema `easylearn` và bảng `easylearn.documents` từ `server/db/schema.sql`. Nếu muốn nạp nhanh bộ dữ liệu mẫu (các bộ đề chuẩn & thử thách tuần), chạy:
> ```bash
> cd server
> npm run seed:catalog
> ```

#### 2) Cấu hình Frontend (`client/.env`)
Kiểm tra hoặc tạo file `client/.env` (mặc định đã trỏ về `http://localhost:5000`):

```dotenv
REACT_APP_API_ORIGIN=http://localhost:5000
```

---

### 2.4. Khởi chạy ứng dụng Local

Mở các cửa sổ terminal riêng biệt để chạy từng dịch vụ:

#### Terminal 1 — Chạy Backend (`http://localhost:5000`)
```bash
cd server
npm run server
```
Khi thấy thông báo `✅ PostgreSQL sẵn sàng.` và `🚀 Server & Socket.io đang chạy tại http://localhost:5000` là Backend đã sẵn sàng.

#### Terminal 2 — Chạy Frontend (`http://localhost:3000`)
```bash
cd client
npm start
```
Trình duyệt sẽ tự mở `http://localhost:3000`.

---

### 2.5. (Tùy chọn) Bật tính năng AI ở Local với Ollama
Nếu bạn muốn sử dụng đầy đủ các tính năng AI (Tìm kiếm AI ở Thư viện, Sinh lời giải, Sinh câu hỏi tương tự & Tạo câu hỏi từ ảnh ở Studio) ngay trên máy local:

1. Cài [Ollama](https://ollama.com/download) và tải 2 mô hình (bản lượng tử hóa `Q4_K_M`):
   ```bash
   ollama pull qwen2.5:7b-instruct-q4_K_M
   ollama pull hf.co/ggml-org/Qwen2-VL-7B-Instruct-GGUF:Q4_K_M
   ```
2. Mở **Terminal 3** để chạy AI Gateway (`http://127.0.0.1:7860`):
   - **Trên Windows (PowerShell):**
     ```powershell
     cd ai-gateway
     $env:AI_GATEWAY_API_KEY="local-dev-secret"
     $env:OLLAMA_HOST="http://127.0.0.1:11434"
     npm start
     ```
   - **Trên macOS / Linux:**
     ```bash
     cd ai-gateway
     AI_GATEWAY_API_KEY=local-dev-secret OLLAMA_HOST=http://127.0.0.1:11434 npm start
     ```
3. Kiểm tra nhanh kết nối AI: mở `http://localhost:5000/api/ai/status` — thấy `"available": true` là sẵn sàng.

> *Nếu không bật AI Gateway, toàn bộ các tính năng web/game/lớp học vẫn chạy bình thường, và ô tìm kiếm ở Thư viện sẽ tự động chuyển về chế độ tìm theo từ khóa.*

---

### 2.6. Chạy kiểm thử (Tests & Build)
- **Test Backend (`server/`):**
  ```bash
  cd server
  npm test
  ```
- **Test AI Gateway (`ai-gateway/`):**
  ```bash
  cd ai-gateway
  npm test
  ```
- **Kiểm tra Build Frontend (`client/`):**
  ```bash
  cd client
  npm run build
  ```

---

### 2.7. Tài liệu triển khai lên Cloud
Nếu muốn deploy lên **Vercel + Render + Supabase + Hugging Face Spaces**, xem thêm hướng dẫn chi tiết trong:
- [deploy/DEPLOY.md](deploy/DEPLOY.md) — Hướng dẫn triển khai Web, Backend và Database.
- [deploy/AI_DEPLOYMENT.md](deploy/AI_DEPLOYMENT.md) — Hướng dẫn triển khai AI Gateway.

# Deploy APEC EduGame với Render Free Singapore

Vercel phục vụ React và game Godot v3.0. Render Free chạy Node.js và Socket.IO. Supabase PostgreSQL lưu dữ liệu. Brevo gửi OTP qua HTTPS vì Render Free chặn các cổng SMTP thường dùng.

## 1. Đưa code mới lên GitHub

Từ `D:\APECDeploy`, kiểm tra thay đổi, commit và push nhánh phát hành bạn chọn, rồi trỏ Render và Vercel tới cùng nhánh đó. Giữ file `server/.env` trên máy, các khóa thật chỉ điền trong dashboard dịch vụ. Game v3.0 đã được export sẵn.

## 2. Xác định domain frontend trên Vercel

Nếu đã có project Vercel, lấy domain production trong **Settings → Domains**. Nếu chưa có, vào **Add New → Project**, import repo GitHub và đặt cấu hình dưới đây. Chọn nhánh `main` (hoặc nhánh phát hành bạn đã push) ở **Settings → Environments → Production → Branch Tracking**. Bạn có thể tạo deployment đầu tiên để lấy domain, rồi cập nhật URL backend và deploy lại ở bước 6.

| Mục | Giá trị |
|---|---|
| Root Directory | `client` |
| Framework Preset | Create React App |
| Install Command | `npm ci` |
| Build Command | `npm run build` |
| Output Directory | `build` |
| Node.js Version | `24.x` |

[Cấu hình Vercel](https://vercel.com/docs/builds/configure-a-build) · [Nhánh production](https://vercel.com/docs/git)

## 3. Tạo Web Service trên Render

Vào **New → Web Service**, kết nối repo GitHub và nhập:

| Mục | Giá trị |
|---|---|
| Name | `apec-edugame-api` hoặc tên còn trống |
| Language | Node |
| Branch | `main` (hoặc nhánh phát hành bạn đã push) |
| Region | Singapore |
| Root Directory | `server` |
| Build Command | `npm ci` |
| Start Command | `npm start` |
| Instance Type | Free |
| Health Check Path | `/healthz` trong **Advanced** hoặc **Settings** |

Bấm **Deploy Web Service** để tạo service. Nếu lần deploy đầu báo thiếu biến môi trường, tiếp tục điền cấu hình ở bước 5. Render cấp một URL dạng `https://<ten-api>.onrender.com` và tự cấp `PORT`.

[Render Web Services](https://render.com/docs/web-services) · [Health check](https://render.com/docs/health-checks)

## 4. Tạo database Supabase mới

1. Trong **Supabase**, tạo một **New project** ở vùng **Southeast Asia (Singapore)** nếu có trong danh sách. Chọn **Free**, tạo mật khẩu database riêng và lưu trong nơi quản lý mật khẩu.
2. Khi project sẵn sàng, bấm **Connect → Session pooler** và sao chép URI PostgreSQL dùng cổng `5432`. Session pooler có kết nối IPv4 cho backend trên Render. Thay placeholder mật khẩu bằng mật khẩu database đã đặt và mã hóa các ký tự đặc biệt theo chuẩn URL.
3. Trong **Supabase → Database Settings → SSL Configuration**, tải chứng chỉ CA. Trong **Render → Environment → Secret Files**, thêm file tên `supabase-ca.pem` với nội dung chứng chỉ. Gắn `?sslmode=verify-full&sslrootcert=/etc/secrets/supabase-ca.pem` vào URI rồi lưu vào `DATABASE_URL` trên Render. Nếu URI đã có tham số, giữ một dấu `?` và ghép các tham số bằng `&`.
4. Backend sẽ tự tạo schema riêng `easylearn` và các chỉ mục khi khởi động lần đầu. Project mới sẽ trống, gồm cả tài khoản, câu hỏi, điểm và lớp học. Dữ liệu MongoDB cũ vẫn ở nguyên tại chỗ.

[Kết nối Supabase PostgreSQL](https://supabase.com/docs/guides/database/connecting-to-postgres) · [Render Secret Files](https://render.com/docs/configure-environment-variables#secret-files) · [Supabase Free](https://supabase.com/kb/faqs/platform/free-postgres-for-side-projects)

## 5. Cấu hình Brevo và deploy backend

1. Tạo tài khoản **Brevo Free** và hoàn tất các bước kích hoạt gửi email giao dịch nếu dashboard yêu cầu. Vào **Settings → Senders, Domains, IPs → Senders → Add a sender**, đặt tên **EasyLearn**, dùng email bạn kiểm soát và xác minh theo mã Brevo gửi. Cho bản demo, bạn có thể xác minh địa chỉ Gmail. Brevo có thể thay địa chỉ hiển thị bằng địa chỉ của họ, nên kiểm tra cả hộp thư Spam khi thử. Nếu có domain riêng, xác thực domain đó trong Brevo để gửi từ địa chỉ của bạn.
2. Trong **Settings → SMTP & API → API Keys**, tạo một **API key** và lưu lại. Dù URL của Brevo có chữ `smtp`, ứng dụng gọi nó qua HTTPS. Gói Brevo Free hiện có hạn mức 300 email/ngày.
3. Trong **Render → service → Environment**, điền các biến dưới đây. Tạo JWT secret bằng lệnh `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Nếu đang chuyển một bản live và cần duy trì phiên cũ, có thể giữ secret production cũ nếu nó vẫn mạnh và chưa lộ. Dùng secret mới sẽ yêu cầu người dùng đăng nhập lại.

```dotenv
NODE_ENV=production
NODE_VERSION=24.22.1
DATABASE_URL=<URI Session pooler Supabase với sslmode và sslrootcert ở bước 4>
JWT_SECRET=<chuỗi ngẫu nhiên từ lệnh trên>
FRONTEND_ORIGINS=https://<ten-frontend>.vercel.app
BREVO_API_KEY=<API key của Brevo>
BREVO_SENDER_EMAIL=<địa chỉ sender đã xác minh, chỉ phần email>
```

Lưu các biến và deploy. Mở `https://<ten-api>.onrender.com/healthz` và đợi HTTP 200 với `{"status":"ok"}`. Trên database mới, `/api/sets/defaults`, `/api/sets/weekly` và `/api/sets/library` trả về `[]`. Nếu `/healthz` lỗi, xem **Logs** và kiểm tra URI Session pooler, mật khẩu đã mã hóa đúng và SSL. Nếu bạn đã bật Network Restrictions trong Supabase, cập nhật allowlist để backend có thể kết nối.

[Tạo sender Brevo](https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email) · [API email](https://developers.brevo.com/docs/send-a-transactional-email) · [Giá Brevo](https://help.brevo.com/hc/en-us/articles/208589409-About-Brevo-s-pricing-plans) · [Render Node.js](https://render.com/docs/language-support)

## 6. Nối Vercel với Render

Trong **Vercel → Settings → Environment Variables**, thêm hoặc cập nhật biến **Production** `REACT_APP_API_ORIGIN=https://<ten-api>.onrender.com`, bỏ `/api` và dấu `/` ở cuối. Redeploy frontend từ commit đã push. Đối chiếu domain Vercel thực tế với `FRONTEND_ORIGINS` ở Render. Nếu dùng thêm domain tùy chỉnh, cho cả hai origin vào danh sách, cách nhau bằng dấu phẩy. Chỉ URL backend nằm trong biến công khai trên Vercel. URI Supabase, JWT secret và API key Brevo nằm trong Render.

## 7. Kiểm tra trước khi chia sẻ

- Mở thẳng `/library`, `/profile`, `/game` và refresh. Trong DevTools, API phải đi tới Render qua HTTPS, Socket.IO qua WSS, còn `index.pck` và `.wasm` tải từ Vercel.
- Đăng ký tài khoản thử, thêm email trong hồ sơ, dùng **Quên mật khẩu**, nhập OTP, rồi đăng nhập lại bằng mật khẩu mới. Nếu thiếu email, xem **Brevo → Transactional → Logs**, thư Spam và **Render Logs**. Với HTTP 401/403, kiểm tra API key, trạng thái sender và danh sách IP được phép trên Brevo nếu tài khoản bật giới hạn.
- Thử tạo một bộ đề có ít nhất một câu hỏi và công khai nó trước khi thử game, tải PDF/Excel, chơi solo lưu điểm, rồi dùng hai tài khoản giáo viên và học sinh để tạo phòng, vào bằng PIN và kiểm tra kết quả lớp. Leaderboard hiện phù hợp để luyện tập vì điểm vẫn do game gửi lên.
- Nếu cần admin, đăng ký tài khoản riêng, mở **Supabase → SQL Editor**, thay `TEN_TAI_KHOAN_CUA_BAN` bằng username rồi chạy lệnh dưới đây. Kiểm tra dòng trả về đúng tài khoản và đăng nhập lại để nhận quyền mới.

```sql
UPDATE easylearn.documents
SET data = jsonb_set(data, '{role}', '"admin"'::jsonb)
WHERE collection = 'users' AND data->>'username' = 'TEN_TAI_KHOAN_CUA_BAN'
RETURNING id, data->>'username' AS username;
```

Nếu sau này muốn thêm bộ đề mẫu, có thể chạy chủ động `npm run seed:catalog` trong `server` với `DATABASE_URL` trỏ đúng project. Bỏ qua bước này để giữ trang web trống.

Render Free tự ngủ sau 15 phút không có lưu lượng vào. Trước buổi demo, mở `/healthz` và đợi backend thức dậy, thường khoảng một phút. Dữ liệu đã lưu còn trong Supabase, còn phòng đang chơi có thể mất khi instance restart. Render cấp 750 giờ Free mỗi workspace mỗi tháng và còn giới hạn lưu lượng, thời gian build. Theo dõi **Billing → Monthly Included Usage**. [Điều kiện Render Free](https://render.com/docs/free)

# Deploy APEC EduGame

**Vercel** chạy React và game Godot. **Render Free tại Singapore** chạy Express và Socket.IO. **Supabase PostgreSQL** lưu tài khoản, lớp học, bộ đề và điểm. **Brevo** gửi OTP đặt lại mật khẩu nếu bật.

Dùng repo GitHub `SubNhatSan/APEC`, nhánh `main`. Với nhóm hiện tại, thư mục làm việc là `D:\APECDeploy`. Kiểm tra repo và nhánh trên cả hai dashboard trước khi deploy. Giữ mật khẩu database, JWT secret và API key trong biến môi trường riêng của Render.

## 1. Deploy frontend trên Vercel

1. Vào **Add New → Project**, kết nối GitHub và import `SubNhatSan/APEC`. Nếu repo thuộc organization chưa hiện, cấp cho Vercel GitHub App quyền truy cập repo.
2. Điền cấu hình sau và chọn `main` trong **Settings → Environments → Production → Branch Tracking**.

   | Mục | Giá trị |
   |---|---|
   | Root Directory | `client` |
   | Framework Preset | Create React App |
   | Install Command | `npm ci` |
   | Build Command | `npm run build` |
   | Output Directory | `build` |
   | Node.js Version | `24.x` |

3. Bấm **Deploy**. Nếu chưa có backend, để trống `REACT_APP_API_ORIGIN` trong lần build đầu. Dùng lần deploy đầu để kiểm tra giao diện và lấy **domain Production** trong **Settings → Domains**, ví dụ `https://<ten-web>.vercel.app`. Phần gọi API sẽ hoạt động sau bước 4.

[Vercel Build Settings](https://vercel.com/docs/builds/configure-a-build) · [Production Branch](https://vercel.com/docs/git)

## 2. Tạo và chuẩn bị Supabase

1. Vào [Supabase Dashboard](https://supabase.com/dashboard/projects), chọn **New project**, organization gói **Free** và vùng **Southeast Asia (Singapore)** nếu có. Đặt mật khẩu database và lưu riêng.
2. Trong project, chọn **Connect → Session pooler → URI**. Sao chép URI có hostname `…pooler.supabase.com` và cổng `5432`. Thay toàn bộ `[YOUR-PASSWORD]` bằng mật khẩu database. Mã hóa ký tự đặc biệt **chỉ trong phần mật khẩu**, ví dụ `@` thành `%40`, `#` thành `%23`, `%` thành `%25`. Giữ username và hostname đúng như dashboard cấp.
3. Vào **Database Settings → SSL Configuration → Download Certificate**. Giữ nguyên nội dung file CA để đưa lên Render.

Backend sẽ tự tạo schema riêng `easylearn` khi chạy lần đầu. Với project mới, ứng dụng bắt đầu trống. Dùng lại cùng project và URI khi cập nhật backend để tiếp tục sử dụng dữ liệu đã có.

[Supabase Free](https://supabase.com/kb/faqs/platform/free-postgres-for-side-projects) · [Vùng Singapore](https://supabase.com/docs/guides/platform/regions) · [Session pooler và SSL](https://supabase.com/docs/guides/database/connecting-to-postgres)

## 3. Deploy backend trên Render

1. Vào [Render Dashboard](https://dashboard.render.com/) → **New → Web Service → Git Provider**, chọn `SubNhatSan/APEC` và nhập:

   | Mục | Giá trị |
   |---|---|
   | Language | Node |
   | Branch | `main` |
   | Region | Singapore |
   | Root Directory | `server` |
   | Build Command | `npm ci` |
   | Start Command | `npm start` |
   | Instance Type | Free |
   | Advanced → Health Check Path | `/healthz` |

   Render tự cấp `PORT`. Nếu service đã tồn tại, sửa **Settings** và **Environment** của service đó.

2. Trong **Secret Files → Add Secret File**, đặt tên `supabase-ca.pem`. Dán toàn bộ nội dung chứng chỉ Supabase, gồm cả dòng `-----BEGIN CERTIFICATE-----` và `-----END CERTIFICATE-----`. Render lưu file tại `/etc/secrets/supabase-ca.pem`.
3. Thêm `?sslmode=verify-full&sslrootcert=/etc/secrets/supabase-ca.pem` vào URI. Nếu URI đã có tham số, giữ một dấu `?` và nối các tham số bằng `&`. Dạng đầy đủ:

   ```text
   postgresql://postgres.PROJECT_REF:MAT_KHAU_DA_MA_HOA@POOLER_HOST:5432/postgres?sslmode=verify-full&sslrootcert=/etc/secrets/supabase-ca.pem
   ```

4. Tạo JWT secret cho lần deploy đầu bằng lệnh dưới đây. Khi deploy bản cập nhật, giữ secret hiện có nếu muốn duy trì phiên đăng nhập.

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

5. Điền trong **Environment Variables**:

   ```dotenv
   NODE_ENV=production
   NODE_VERSION=24.22.1
   DATABASE_URL=<URI Supabase đầy đủ kèm SSL>
   JWT_SECRET=<chuỗi ngẫu nhiên vừa tạo>
   FRONTEND_ORIGINS=https://<domain-production-vercel>
   ```

   `FRONTEND_ORIGINS` dùng đúng origin frontend gồm `https://` và hostname, bỏ dấu `/` cuối. Nếu có nhiều domain cần dùng, phân cách bằng dấu phẩy. Với service cũ, bỏ biến `MONGO_URI`.

6. Bấm **Deploy Web Service** hoặc **Save, rebuild, and deploy**. Khi báo **Live**, mở các đường dẫn trên domain Render:

   | Đường dẫn | Kết quả mong đợi |
   |---|---|
   | `/healthz` | HTTP 200 và `{"status":"ok"}` |
   | `/api/sets/library` | `[]` với database mới |

[Render Web Services](https://render.com/docs/web-services) · [Chọn phiên bản Node](https://render.com/docs/language-support) · [Secret Files](https://render.com/docs/configure-environment-variables#secret-files)

## 4. Nối lại Vercel và kiểm tra web

1. Trong **Vercel → Settings → Environment Variables**, thêm hoặc sửa biến **Production** `REACT_APP_API_ORIGIN` thành URL gốc HTTPS của Render, ví dụ `https://<ten-api>.onrender.com`. Bỏ `/api`, `/healthz` và dấu `/` ở cuối.
2. Vào **Deployments → bản Production mới nhất → ⋯ → Redeploy** để React build với URL mới.
3. Mở đúng **domain Production** đã lưu ở bước 1. Thử mở trực tiếp và refresh `/library`, đăng ký và đăng nhập. Tạo một bộ đề công khai có câu hỏi, chơi solo, kiểm tra điểm sau khi refresh. Nếu dùng phòng lớp học, thử tạo phòng và vào bằng PIN từ hai tài khoản. Các file Godot tải từ Vercel, còn API và Socket.IO đi tới Render qua HTTPS/WSS.

[Biến môi trường Vercel](https://vercel.com/docs/environment-variables) · [Render WebSockets](https://render.com/docs/websocket)

### Bật OTP qua Brevo khi cần

1. Trong Brevo, vào **Settings → Senders, Domains, IPs → Senders → Add a sender**, thêm và xác minh địa chỉ gửi. Nếu dùng Gmail cá nhân để thử, địa chỉ hiển thị có thể được Brevo thay bằng địa chỉ của họ.
2. Vào **Settings → SMTP & API → API Keys**, tạo **API key**. Trên **Render**, thêm `BREVO_API_KEY` và `BREVO_SENDER_EMAIL` bằng API key và email sender đã xác minh. Lưu và deploy lại backend.
3. Đăng nhập vào app, thêm email vào hồ sơ rồi thử **Quên mật khẩu** và nhận OTP thật. Đăng ký và đăng nhập dùng được khi chưa thiết lập Brevo. Render Free chặn các cổng SMTP thông dụng, nên backend gửi OTP bằng API HTTPS.

[Tạo sender Brevo](https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email) · [Brevo Email API](https://developers.brevo.com/docs/send-a-transactional-email) · [Giới hạn Render Free](https://render.com/docs/free)

### Tạo quản trị viên đầu tiên

Đăng ký tài khoản qua trang web. Trong **Supabase → SQL Editor**, thay `USERNAME_CUA_BAN` bằng đúng username rồi chạy lệnh sau. Kiểm tra dòng trả về và đăng nhập lại để nhận quyền mới.

```sql
UPDATE easylearn.documents
SET data = jsonb_set(data, '{role}', '"admin"'::jsonb)
WHERE collection = 'users' AND data->>'username' = 'USERNAME_CUA_BAN'
RETURNING id, data->>'username' AS username;
```

## Các lỗi đã gặp trong lần deploy đầu

| Hiện tượng | Nguyên nhân và cách xử lý |
|---|---|
| Railway hết credit | Chuyển backend sang **Render Free tại Singapore** theo quy trình trên. |
| `Không thể khởi tạo PostgreSQL: self-signed certificate in certificate chain` | URI Session pooler ban đầu chưa chỉ đường dẫn tới CA. Thêm Secret File `supabase-ca.pem`, gắn cả `sslmode=verify-full` và `sslrootcert=/etc/secrets/supabase-ca.pem`, rồi deploy lại Render. |
| Trang lớp báo **Không thể tải danh sách thành viên lớp** dù sĩ số và lịch sử vẫn hiện | Thống kê và danh sách dùng API riêng. Khi danh sách trợ giảng rỗng, truy vấn SQL cũ sinh tham số thừa. Dùng commit `4ce372b` (`fix false api error`) hoặc bản mới hơn trên Render. |
| Tưởng mất tài khoản sau redeploy | Lần đó đã mở nhầm URL Vercel. Mở domain **Production** trong **Settings → Domains** và kiểm tra `REACT_APP_API_ORIGIN` trỏ đúng Render. Tài khoản vẫn đăng nhập được trên domain chính. |

## Các lỗi có thể gặp

| Dấu hiệu | Cách kiểm tra và xử lý |
|---|---|
| Render báo thiếu `MONGO_URI` | Kiểm tra Render đang lấy repo `SubNhatSan/APEC`, nhánh `main` và commit có bản chuyển Supabase. Bản hiện tại dùng `DATABASE_URL`. |
| Render báo thiếu `DATABASE_URL`, `JWT_SECRET` hoặc `FRONTEND_ORIGINS` | Kiểm tra biến ở đúng service. Dùng JWT secret ngẫu nhiên từ 32 ký tự và lưu cấu hình kèm deploy. |
| PostgreSQL báo `password authentication failed` hoặc `Tenant or user not found` | Sao chép lại URI **Session pooler** từ đúng project. Giữ username `postgres.<project-ref>`, đúng hostname và cổng `5432`. Kiểm tra mật khẩu database và phần mã hóa URL. |
| `ENOENT` trỏ tới file CA | Kiểm tra tên Secret File và đường dẫn trong `sslrootcert` khớp từng ký tự. |
| `/healthz` lỗi hoặc chờ lâu | Mở **Render → Logs**. Sau 15 phút không có lưu lượng vào, Render Free có thể mất khoảng một phút để thức dậy. Nếu vẫn lỗi, kiểm tra trạng thái Supabase. Nếu project bị pause, chọn **Resume project**. Việc pause giữ dữ liệu. |
| Frontend vẫn gọi `localhost:5000` hoặc URL Render cũ | Sửa `REACT_APP_API_ORIGIN` cho môi trường **Production**, redeploy Vercel và mở đúng domain Production. |
| Trình duyệt báo CORS | Đối chiếu origin đang mở với `FRONTEND_ORIGINS` trên Render, bao gồm scheme và hostname. Nếu cần dùng domain thứ hai, thêm origin đó rồi redeploy backend. |
| Refresh `/library` hoặc `/game` bị 404 | Kiểm tra Vercel dùng Root Directory `client`, commit đã có `client/vercel.json` và deployment đang chạy đúng nhánh. |
| Game không tải hoặc phòng không kết nối | Trong DevTools → Network, kiểm tra `/game/v3.0/index.pck` và `.wasm` trả 200 từ Vercel, và Socket.IO đi tới đúng domain Render. Mở `/healthz` trước buổi demo. Khi service restart, phòng đang chơi có thể mất vì trạng thái phòng nằm trong RAM. |
| OTP không đến | Kiểm tra hai biến Brevo, sender đã xác minh, Spam và **Brevo → Transactional → Logs**. Nếu Brevo chặn IP, đối chiếu mục **Authorized IPs**. |
| Supabase Authentication trống hoặc đăng nhập báo `User not found` | App lưu tài khoản trong `easylearn.documents` với `collection = 'users'`. Kiểm tra đúng project trong `DATABASE_URL` và đúng domain Vercel. Tài khoản MongoDB cũ chỉ xuất hiện nếu đã được chuyển sang Supabase. |

[Render Free](https://render.com/docs/free) · [Tạm dừng project Supabase](https://supabase.com/docs/guides/platform/free-project-pausing) · [Brevo Authorized IPs](https://help.brevo.com/hc/en-us/articles/5740111683858-Authorize-and-block-IP-addresses-for-API-security)

## Khi cập nhật bản deploy

Commit và push từ `D:\APECDeploy` lên nhánh phát hành. Đối chiếu commit ở trang **Deploys** của Render và **Deployments** của Vercel. Khi sửa backend, kiểm tra lại `/healthz`. Khi đổi biến Vercel, redeploy frontend để build lại.

Game v3.0 đã nằm trong `client/public/game/v3.0`. Nếu sửa game từ project Godot gốc, dùng Godot **4.7.2** và Web export templates cùng phiên bản. Bản vá [godot-web.patch](godot-web.patch) áp dụng cho mã Godot ở commit `2356068`. Từ PowerShell với các đường dẫn tương ứng trên máy:

```powershell
git -C D:\demo_maze apply --check --ignore-whitespace D:\APECDeploy\deploy\godot-web.patch
git -C D:\demo_maze apply --ignore-whitespace D:\APECDeploy\deploy\godot-web.patch
& "<Godot console exe>" --headless --path D:\demo_maze --editor --import
& "<Godot console exe>" --headless --path D:\demo_maze --export-release Web D:\APECDeploy\client\public\game\v3.0\index.html
```

Commit các file export cùng nhau. Kiểm tra bằng `npm test` trong `server` và `npm run build` trong `client`. Để chạy kiểm thử trên mã Godot gốc, đặt `GODOT_PROJECT_PATH` trước khi chạy test backend.

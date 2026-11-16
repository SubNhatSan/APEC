# Triển khai APEC EduGame

Xem [Hướng dẫn Render Free Singapore + Supabase](RENDER.md) để triển khai backend Node.js, database PostgreSQL và frontend Vercel. Bản phát hành mới dùng `DATABASE_URL`, tự khởi tạo schema riêng và bắt đầu với dữ liệu trống.

Nếu đang dùng Railway, giữ Root Directory `/server`, Config File Path `/server/railway.json` và cấu hình một replica. Dùng thông tin Supabase và cấu hình Brevo trong hướng dẫn Render, đặt `RAILPACK_NODE_VERSION=24` cho Railway, rồi dùng domain Railway trong `REACT_APP_API_ORIGIN` trên Vercel.

## Export lại Godot khi cần

Bản Web v3.0 đã được build và nằm trong repo web. Khi sửa game cho bản kế tiếp, áp dụng [godot-web.patch](godot-web.patch) vào repo Godot tại commit `2356068` hoặc tích hợp tương đương trước khi export. Dùng Godot **4.7.2** với Web export templates cùng phiên bản. Chạy từ PowerShell với đường dẫn Godot thích hợp.

```powershell
git -C D:\demo_maze apply --check --ignore-whitespace D:\APECDeploy\deploy\godot-web.patch
git -C D:\demo_maze apply --ignore-whitespace D:\APECDeploy\deploy\godot-web.patch
& "<Godot console exe>" --headless --path D:\demo_maze --editor --import
& "<Godot console exe>" --headless --path D:\demo_maze --export-release Web D:\APECDeploy\client\public\game\v3.0\index.html
```

Commit các artifact export cùng nhau. Giữ game trong iframe cùng origin để bản game đọc endpoint công khai do React cấu hình và dùng phiên của chính người chơi. Game v2.0 cũ chỉ có thể chọn khi chạy local. Chế độ production chỉ phục vụ cấu hình v3.0 đã cập nhật.

Chạy test backend có kèm kiểm tra mã nguồn Godot bằng `$env:GODOT_PROJECT_PATH = 'D:\demo_maze'` rồi `npm test` trong thư mục `server`. Với frontend, chạy `npm run build` trong `client`.

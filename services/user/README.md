# User Service

User Service quản lý danh tính đăng nhập, mật khẩu đã băm, vai trò và khóa ký token. Dịch vụ chạy ở cổng 3001 và chỉ sở hữu dữ liệu trong user_db. Account, Transaction, Notification và web phải dùng hợp đồng HTTP/JWKS; không dịch vụ nào được truy vấn trực tiếp cơ sở dữ liệu này.

## Phạm vi đã triển khai

| Mã | Phương thức và đường dẫn | Chức năng |
|---|---|---|
| U01 | POST /api/v1/auth/register | Tạo CUSTOMER với email, số điện thoại và CCCD duy nhất |
| U02 | POST /api/v1/auth/login | Kiểm tra mật khẩu Argon2id và phát JWT RS256, thời hạn 15 phút |
| U03 | GET /api/v1/users/me | Đọc hồ sơ hiện tại của người dùng đã xác thực |
| U04 | PATCH /api/v1/users/me | Chỉ đổi displayName của chính người gọi |
| U05 | GET /api/v1/auth/jwks | Cung cấp public key cho các service khác xác minh JWT |
| H01 | GET /health/live, GET /health/ready | Kiểm tra tiến trình và trạng thái sẵn sàng của DB/khóa |

Bảng users được tạo bởi migration migrations/202612020900_create_users.ts. API không trả mật khẩu hoặc bản băm mật khẩu. Email được loại khoảng trắng hai đầu và chuyển thành chữ thường trước khi kiểm tra trùng; displayName được chuẩn hóa NFC và loại khoảng trắng hai đầu. JWT gồm sub, name, role, iss, aud, iat, exp, jti và header kid.

## Cấu hình và chạy trên máy cá nhân

Đặt `USER_IDENTITY_HMAC_KEY` trong cấu hình riêng của User Service. Khóa là 32 byte ngẫu nhiên biểu diễn bằng 64 ký tự hex. Giữ cùng khóa cho các tiến trình dùng chung một `user_db` và qua các lần khởi động để duy trì khả năng đối chiếu CCCD.

Khi cập nhật database đã có, chạy migration trước khi khởi động User Service mới. Migration dừng nếu phát hiện số điện thoại trùng sau chuẩn hóa. Hồ sơ cũ cần nhập lại đủ CCCD mới có mã đối chiếu. API đăng ký nhận `identityNumber` ở cấp ngoài cùng và `phoneNumber` trong `profileDetails`. API hồ sơ trả bốn số cuối của CCCD.

1. Khởi động PostgreSQL, tạo user_db cùng tài khoản cơ sở dữ liệu riêng cho dịch vụ. Sao chép .env.example thành .env, điền DATABASE_URL; không đưa .env vào Git.
2. Tạo RSA private key tối thiểu 2048 bit. Giữ file khóa bí mật và chỉ cấp cho User Service. Ví dụ với OpenSSL và PowerShell:

   ```powershell
   openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out .\jwt-private.pem
   $env:JWT_PRIVATE_KEY = (Get-Content -Raw .\jwt-private.pem) -replace "`r?`n", '\n'
   $env:JWT_KEY_ID = 'local-demo-key'
   ```

3. Cài các gói phụ thuộc và chạy migration:

   ```powershell
   npm install
   npm run migration:run
   ```

4. Khởi động dịch vụ:

   ```powershell
   npm run start:dev
   ```

Cổng mặc định là 3001. PUBLIC_ORIGIN mặc định là http://localhost:8080. Web hiện dùng mockTransport nên tự chạy User Service chưa làm giao diện chuyển sang gọi HTTP thật.

### Tạo tài khoản ADMIN

Không có API công khai để tự nâng vai trò lên ADMIN. Sau migration, đặt các biến môi trường sau rồi chạy lệnh vận hành:

```powershell
$env:ADMIN_EMAIL = 'admin@example.test'
$env:ADMIN_PASSWORD = 'use-a-local-secret-of-at-least-12-characters'
$env:ADMIN_DISPLAY_NAME = 'Demo Administrator'
npm run admin:create
```

Có thể chạy lại lệnh khi tài khoản đã là ADMIN. Lệnh từ chối nâng vai trò của tài khoản CUSTOMER hiện có.

## Xác thực cho dịch vụ khác và xoay khóa

Khi chạy trên máy cá nhân, đặt JWT_JWKS_URL thành http://localhost:3001/api/v1/auth/jwks; trên mạng container dùng http://user:3001/api/v1/auth/jwks. Token dùng RS256, issuer mini-bank-user, audience mini-bank-api và có thời hạn 15 phút. Dịch vụ xác minh phải cố định thuật toán RS256 và chỉ lấy khóa từ URL JWKS đã cấu hình, không tin URL do token cung cấp.

Khi xoay khóa, cấu hình JWT_PRIVATE_KEY/JWT_KEY_ID mới và giữ JWK khóa công khai cũ trong JWT_PREVIOUS_PUBLIC_KEYS. Giữ khóa cũ ít nhất bằng thời hạn token + thời gian lưu cache JWKS + dung sai lệch đồng hồ (20 phút trong dự án này). Không đưa trường khóa riêng vào danh sách này.

## Quy ước request và lỗi

- API JSON trả { data, requestId }; JWKS dùng định dạng chuẩn { keys } và trả request ID qua header X-Request-Id.
- Lỗi trả { error: { code, message, details }, requestId }, đồng thời có header X-Request-Id.
- API nghiệp vụ/xác thực dùng Cache-Control: no-store; JWKS dùng public, max-age=300.
- Yêu cầu có phần thân phải dùng Content-Type: application/json; giới hạn phần thân JSON là 16 KiB.
- Đăng ký giới hạn 10 request/phút/IP. Đăng nhập giới hạn 30 request/phút/IP và tối đa 5 lần sai/phút theo cặp IP + email chuẩn hóa.

## Kiểm thử

```powershell
npm test
npm run build
```

src/auth.service.spec.ts kiểm tra chuẩn hóa email/tên, chỉ tạo CUSTOMER, băm mật khẩu và không trả bản băm. Cần cài các gói phụ thuộc trước khi chạy. Bộ kiểm thử đơn vị này chưa thay thế kiểm thử tích hợp với PostgreSQL, xác minh JWT/JWKS qua HTTP hoặc bằng chứng TC01/TC02 trên môi trường nghiệm thu.

# Account Service

Account Service là nguồn dữ liệu chuẩn duy nhất về tài khoản ngân hàng, trạng thái, số dư VND, biên nhận ghi tiền, sổ cái, lịch sử quản trị, tiền demo và sự kiện TransferPosted. Dịch vụ chạy ở cổng 3002, sở hữu account_db. Dịch vụ khác chỉ gọi hợp đồng HTTP; không đọc hoặc ghi trực tiếp cơ sở dữ liệu này.

## Các API đã triển khai

| Mã | Phương thức và đường dẫn | Quyền | Chức năng |
|---|---|---|---|
| A01 | POST /api/v1/accounts | CUSTOMER | Mở một tài khoản VND; gọi lại trả tài khoản hiện có |
| A02 | GET /api/v1/accounts/me | CUSTOMER | Đọc tài khoản và số dư của mình |
| A03 | GET /api/v1/accounts/lookup?number=0123456789 | CUSTOMER | Tra cứu chính xác người nhận; không lộ user ID hoặc số dư |
| A04 | GET /api/v1/admin/accounts | ADMIN | Tìm tài khoản có lọc và phân trang |
| A05 | GET /api/v1/admin/accounts/{accountId} | ADMIN | Xem chi tiết một tài khoản |
| A06 | PATCH /api/v1/admin/accounts/{accountId}/status | ADMIN | Khóa/mở khóa kèm lý do và audit |
| I01 | POST /internal/v1/transfer-context | Thông tin xác thực máy của Transaction | Kiểm tra quyền sở hữu và phân giải người nhận; không trả số dư/khóa dòng |
| I02 | POST /internal/v1/postings | Thông tin xác thực máy của Transaction | Quyết định và ghi giao dịch có khả năng xử lý gửi lặp an toàn |
| I03 | GET /internal/v1/postings/{transferId} | Thông tin xác thực máy của Transaction | Đọc biên nhận bất biến |
| I04 | GET /internal/v1/postings?limit=100&cursor=... | Thông tin xác thực máy của Transaction | Duyệt biên nhận theo con trỏ để đối chiếu |
| H01 | GET /health/live, GET /health/ready | Kiểm tra sức khỏe nội bộ | Kiểm tra tiến trình và DB/schema |

Các đường dẫn nội bộ không có tiền tố /api/v1. Không đưa /internal/v1/* ra proxy chuyển tiếp công khai.

## Cấu trúc dữ liệu và quy tắc an toàn

Migration migrations/202612020900_create_account_core.sql tạo các bảng:

- accounts: mỗi (user_id, currency) tối đa một tài khoản; số tài khoản 10 chữ số; balance BIGINT không âm; trạng thái ACTIVE/FROZEN.
- posting_requests: biên nhận cuối bất biến, khóa theo transfer_id và mã băm payload SHA-256.
- ledger_entries: các dòng ghi nợ/ghi có và cấp tiền demo; trigger DB từ chối UPDATE/DELETE.
- demo_fundings: ghi nhận khóa chống xử lý trùng cho funding ID.
- account_audit: lịch sử đổi trạng thái chỉ ghi nối thêm.
- outbox: sự kiện bền vững, được phát đi sau khi transaction ghi tiền commit.

Tiền lưu dưới dạng số nguyên VND và truyền qua JSON dưới dạng chuỗi số. I02 dùng khóa advisory theo transferId để chống xử lý trùng, sau đó khóa hai dòng account theo thứ tự UUID tăng dần. Cập nhật hai số dư, hai dòng sổ cái, biên nhận và sự kiện outbox nằm trong cùng transaction DB. Lỗi nghiệp vụ (ví dụ account bị khóa hoặc thiếu tiền) lưu biên nhận REJECTED nhưng không đổi số dư. Lỗi DB/mạng làm rollback và có thể thử lại; không bao giờ biến lỗi kỹ thuật thành REJECTED.

## Cấu hình và chạy trên máy cá nhân

1. Khởi động PostgreSQL và RabbitMQ. Tạo account_db cùng tài khoản đăng nhập DB riêng; sao chép .env.example thành .env và đặt DATABASE_URL. Khi chạy trên máy cá nhân, dùng RabbitMQ URL amqp://guest:guest@localhost:5672 (file mẫu đang dùng DNS container rabbitmq).
2. Đặt JWT_JWKS_URL thành http://localhost:3001/api/v1/auth/jwks khi chạy trên máy cá nhân; trên mạng container dùng http://user:3001/api/v1/auth/jwks.
3. Đặt ACCOUNT_SERVICE_KEY bằng cùng giá trị bí mật với ACCOUNT_SERVICE_KEY của Transaction. Dịch vụ cũng nhận TRANSACTION_SERVICE_KEY để tương thích tên biến trong đặc tả. Không đưa secret vào Git.
4. Cài các gói phụ thuộc, chạy migration rồi khởi động:

   ```powershell
   npm install
   npm run migration:run
   npm run start:dev
   ```

Migration ghi nhận hoàn tất trong schema_migrations nên có thể chạy lại. Trạng thái sẵn sàng trả 503 nếu DB hoặc bảng accounts chưa sẵn sàng.

## Cấp tiền demo (chỉ qua CLI)

Không có API nạp tiền. Chỉ chạy trong môi trường máy cá nhân/phát triển/kiểm thử/demo có kiểm soát. Lệnh khóa account, cấp tiền một lần, ghi một dòng sổ cái DEMO_SEED và trả lại kết quả cũ nếu lặp FUNDING_ID.

```powershell
$env:RUN_ID = 'demo-run-01'
$env:FUNDING_ID = '66666666-6666-4666-8666-666666666666'
$env:ACCOUNT_ID = '<existing-account-uuid>'
$env:ACTOR_ID = '<operator-uuid>'
$env:AMOUNT = '1000000'
npm run seed
```

Dùng funding ID mới cho mỗi lần cấp tiền có chủ đích. Dùng lại ID với account, amount hoặc actor khác sẽ báo xung đột.

## Phát sự kiện

Khi posting APPLIED, outbox lưu đầy đủ envelope TransferPosted v1 trong cùng transaction với số dư và sổ cái. Publisher gửi JSON bền vững đến exchange bank.events.v1, routing key transfer.posted.v1, message_id bằng eventId. Publisher chỉ cập nhật published_at sau khi RabbitMQ xác nhận. Nếu broker lỗi tạm thời, sự kiện còn trong outbox để thử lại. Consumer vẫn phải xử lý lặp an toàn vì message có thể được gửi lại nếu DB không cập nhật được sau khi broker đã nhận.

## Kiểm thử và nghiệm thu

```powershell
npm test
npm run build
```

src/account.service.spec.ts kiểm tra posting APPLIED, từ chối khi thiếu tiền mà không ghi sổ cái/outbox, và đọc lại biên nhận đã lưu khi gửi trùng. Đây là kiểm thử đơn vị dùng query runner giả lập. Trước nghiệm thu, chạy kiểm thử PostgreSQL thật theo docs/TEAM_TESTING.md: race khi mở account, tranh chấp khóa admin/transfer, gửi trùng đồng thời, chuyển hai chiều, gửi lại seed, đối chiếu I03/I04, broker lỗi/phục hồi, backup/restore và tải 20 VU. Kiểm thử đơn vị không chứng minh các hành vi DB/Cloud này.

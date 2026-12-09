# Hướng dẫn kiểm thử nhóm

Đây là quy trình chạy và ghi nhận kiểm thử cho Nhóm 6. Checklist nghiệp vụ theo đặc tả nhóm v1.1; chỉ đánh dấu PASS khi đã chạy trên môi trường được ghi lại và có kết quả thực tế từ HTTP/DB.

## 1. Điều kiện trước khi test

- PostgreSQL có bốn database riêng: user_db, account_db, transaction_db, notification_db.
- RabbitMQ đang hoạt động; AMQP_URL/RABBITMQ_URL trỏ đúng broker.
- Bốn service dùng đúng DATABASE_URL. User/Account/Transaction/Notification lần lượt dùng cổng 3001/3002/3003/3004.
- User có RSA key tối thiểu 2048 bit. JWT_JWKS_URL trong Account, Transaction, Notification trỏ về U05 của User.
- ACCOUNT_SERVICE_KEY trong Transaction và Account phải giống nhau. Không ghi secret/token vào log, ảnh chụp hay báo cáo.
- Chạy migration của từng service trước khi test; không dùng DB production.

## 2. Unit test và build

Chạy trong từng thư mục service sau npm install:

```powershell
cd services/user
npm test
npm run build

cd ../account
npm test
npm run build

cd ../transaction
npm test
npm run test:e2e
npm run build

cd ../notification
npm test
npm run test:e2e
npm run build

cd ../../web
npm run build
```

Phạm vi hiện có:

| Thành phần | Test trong repo | Điều unit test chưa chứng minh |
|---|---|---|
| User | Normalize email/name, CUSTOMER-only, password hash và không lộ hash | PostgreSQL, JWT/JWKS end-to-end, rate limit, key rotation |
| Account | APPLIED có ledger/outbox, insufficient funds không đổi balance, replay receipt | PostgreSQL, row locking thật, broker recovery, seed CLI |
| Transaction/Notification | Xem service README và test suite tại từng thư mục | Cần chạy trên môi trường hiện tại |
| Web | Build/typecheck | Gọi backend thật; API client hiện dùng mockTransport |

Trong workspace hiện tại, npm test của User và Account dừng với “jest is not recognized” do dependencies chưa cài hoàn chỉnh. Chưa có kết quả test/build được xác nhận PASS. Cài dependencies rồi chạy lại.

## 3. Smoke test service

Khi service đã chạy và migration thành công, gọi:

```powershell
Invoke-RestMethod http://localhost:3001/health/live
Invoke-RestMethod http://localhost:3001/health/ready
Invoke-RestMethod http://localhost:3002/health/live
Invoke-RestMethod http://localhost:3002/health/ready
Invoke-RestMethod http://localhost:3003/health/ready
Invoke-RestMethod http://localhost:3004/health/ready
Invoke-RestMethod http://localhost:3001/api/v1/auth/jwks
```

Readiness phải trả READY sau migration và khi dependency thiết yếu sẵn sàng. U05 trả public JWKS; xác nhận không có private fields như d/p/q/qi.

## 4. Ví dụ gọi API backend bằng PowerShell

Các lệnh sau dùng dữ liệu giả và local service. Chỉ dùng password demo trên môi trường local; không copy access token vào ticket/log. Lệnh open account yêu cầu token CUSTOMER.

```powershell
$baseUser = 'http://localhost:3001/api/v1'
$baseAccount = 'http://localhost:3002/api/v1'
$email = 'quynh-demo@example.test'
$password = 'LocalDemoPassword2026!'

Invoke-RestMethod -Method Post -Uri "$baseUser/auth/register" -ContentType 'application/json' -Body (@{
  email = $email; password = $password; displayName = 'Quynh Demo'
  identityNumber = '000000000042'
  profileDetails = @{ phoneNumber = '0900000042' }
} | ConvertTo-Json)

$login = Invoke-RestMethod -Method Post -Uri "$baseUser/auth/login" -ContentType 'application/json' -Body (@{
  email = $email; password = $password
} | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($login.data.accessToken)" }

Invoke-RestMethod -Method Post -Uri "$baseAccount/accounts" -Headers $headers -ContentType 'application/json' -Body '{}'
Invoke-RestMethod -Method Get -Uri "$baseAccount/accounts/me" -Headers $headers
```

Chỉ gọi Transfer API ở Transaction Service để tạo lệnh chuyển tiền. Không gọi I02 trực tiếp từ trình duyệt; I01–I04 chỉ nhận machine credential của Transaction.

## 5. Kịch bản nghiệp vụ

### User và mở tài khoản

1. U01 tạo CUSTOMER; thử email trùng (khác hoa thường/khoảng trắng) và gửi role=ADMIN.
2. U02 đăng nhập đúng/sai; sai email và sai password phải cùng mã INVALID_CREDENTIALS. Giải mã JWT cục bộ và kiểm tra sub, role, iss, aud, iat, exp, jti, kid; không đưa token vào evidence.
3. U03 đọc hồ sơ theo sub; U04 đổi displayName, thử gửi role/email để xác nhận bị từ chối.
4. A01 gọi hai lần và thử hai request đồng thời; chỉ có một account VND, số dư ban đầu là "0".
5. A02 trả đúng account của caller. A03 exact lookup chỉ trả accountNumber/accountName/currency.

### Admin, seed và posting

1. Tạo ADMIN bằng User CLI. CUSTOMER gọi A04–A06 phải bị 403; ADMIN gọi được.
2. A06 chuyển ACTIVE sang FROZEN rồi mở lại. Kiểm tra account_audit có actor_id, old/new status, reason, request_id. Gửi lại cùng trạng thái không thêm audit.
3. Seed account nguồn với fundingId X; chạy lại cùng fundingId. Balance, ledger và demo_fundings không tăng/thêm lần hai.
4. Chuyển tiền qua Transaction T01. Kiểm tra hai balance, hai ledger_entries đối ứng, một posting_requests APPLIED và một outbox event.
5. Replay cùng Idempotency-Key/body: chỉ một transfer/receipt/ledger posting. Cùng key với body khác: conflict.
6. Thiếu tiền: receipt REJECTED/INSUFFICIENT_FUNDS, không ledger/outbox, balance giữ nguyên. Seed sau đó replay lệnh cũ; receipt vẫn REJECTED.
7. Thử chuyển từ/đến FROZEN, accountId không thuộc caller, chuyển cho chính mình, amount kiểu number/0/thập phân/âm.

### Khả năng phục hồi và an toàn

1. Làm mất phản hồi trước/sau I02 commit; worker phải tra I03 hoặc retry I02 cùng transferId, chỉ ghi một lần.
2. Dừng RabbitMQ, tạo transfer rồi bật lại. I02 vẫn hoàn tất; outbox được publish khi broker phục hồi.
3. ADMIN freeze account đồng thời transfer: row lock quyết định thứ tự, không ghi tiền sau khi transfer đã thấy FROZEN.
4. Gọi I01–I04 thiếu machine key, dùng Bearer token hoặc key sai: phải bị từ chối.
5. Gửi field role/balance thừa, query lạ, Content-Type sai, JSON >16 KiB, X-Request-Id sai, method không hỗ trợ.
6. Rà log: không có password, passwordHash, Authorization token, X-Service-Key hoặc body đăng nhập.

## 6. Ca kiểm thử theo mã đặc tả

| Mã | Người phụ trách chính | Tóm tắt |
|---|---|---|
| TC01–TC02 | Quỳnh | Đăng ký, email trùng, CUSTOMER-only, login/token/expiry |
| TC03–TC05 | Quỳnh | A01 race, A06 audit/lock, seed idempotent |
| TC06–TC13f | Quỳnh + Dương | Posting, thiếu tiền, frozen/ownership, concurrency, retry, broker outage, status race |
| TC18–TC19 | Cả nhóm | IDOR, machine credential, strict fields, secret-safe logging |
| TC21 | Cả nhóm | Backup/restore bốn DB và đối chiếu sau restore |
| TC22 | Cả nhóm | 20 VU trong 5 phút; đối chiếu ledger/tổng balance sau tải |

Với TC09–TC13/TC22, ghi rõ script/tool, VU/số request, thời gian, commit SHA, image tag và DB snapshot. Không suy ra kết quả concurrency từ unit mock.

## 7. Đối chiếu Account sau test

- Mỗi (user_id, currency) chỉ có tối đa một account.
- Balance không âm và khớp với ledger.
- Mỗi transfer APPLIED có debit âm và credit dương cùng operation_id; tổng signed_amount bằng 0.
- REJECTED không có ledger row hoặc TransferPosted outbox event.
- Posting receipt và ledger không bị UPDATE/DELETE.
- Duplicate fundingId/transferId không ghi tiền lần hai.
- Outbox chỉ đánh dấu published sau broker confirm; consumer phải chịu được event lặp.

SQL kiểm tra ledger cân bằng:

```sql
SELECT operation_id, SUM(signed_amount) AS net_amount, COUNT(*) AS entries
FROM ledger_entries
WHERE kind IN ('TRANSFER_DEBIT', 'TRANSFER_CREDIT')
GROUP BY operation_id
ORDER BY operation_id;
```

SQL kiểm tra balance khớp toàn bộ ledger (sau khi fixture ban đầu cũng được ghi ledger):

```sql
SELECT a.id, a.balance, COALESCE(SUM(l.signed_amount), 0) AS ledger_balance
FROM accounts a
LEFT JOIN ledger_entries l ON l.account_id = a.id
GROUP BY a.id, a.balance
HAVING a.balance <> COALESCE(SUM(l.signed_amount), 0);
```

Query thứ hai phải trả 0 dòng nếu mọi biến động balance đã có ledger tương ứng.

## 8. Mẫu ghi bằng chứng

```text
Test ID:
Run ID:
Người chạy:
Ngày giờ UTC:
Commit SHA / image tag:
Môi trường và phiên bản DB/broker:
Fixture và trạng thái trước test:
Các bước/input (đã che token/password/key):
Expected:
Actual (HTTP/body đã che dữ liệu, DB counts/balance):
Kết quả: PASS / FAIL / BLOCKED
Issue/link:
Reviewer:
```

Chỉ ghi PASS khi có actual result và kiểm tra DB phù hợp. Nếu chưa chạy vì thiếu dependency, DB, broker hoặc quyền môi trường, ghi BLOCKED và nêu nguyên nhân.

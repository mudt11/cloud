# Mini Bank — Nhóm 6

Monorepo đồ án ngân hàng mini. Tài liệu này giúp thành viên mới hiểu các service, ranh giới dữ liệu, cách khởi động local và nơi tìm hướng dẫn kiểm thử. Quy tắc nghiệp vụ chi tiết theo đặc tả nhóm v1.1; tài liệu này tập trung vào repository hiện tại.

## Thành viên và phạm vi

| Thành viên | Phạm vi chính | Thư mục |
|---|---|---|
| Huỳnh Đình Thạch | Frontend và triển khai Cloud | web/ |
| Nguyễn Quốc Dương | Transaction và Notification | services/transaction/, services/notification/ |
| Nguyễn Nhựt Quỳnh | User và Account | services/user/, services/account/ |

## Kiến trúc và luồng dữ liệu

```mermaid
flowchart LR
  Browser[Web UI] -->|REST + Bearer JWT| User[User :3001]
  Browser -->|REST + Bearer JWT| Account[Account :3002]
  Browser -->|REST + Bearer JWT| Tx[Transaction :3003]
  Tx -->|Machine credential I01-I04| Account
  User --> UserDB[(user_db)]
  Account --> AccountDB[(account_db)]
  Tx --> TxDB[(transaction_db)]
  Account -->|Transactional outbox / TransferPosted v1| MQ[(RabbitMQ)]
  MQ --> Tx
  MQ --> Notify[Notification :3004]
  Notify --> NotifyDB[(notification_db)]
```

Mỗi service sở hữu dữ liệu riêng. User phát JWT RS256 và JWKS; Account giữ số dư/sổ cái/receipt; Transaction điều phối lệnh chuyển; Notification tạo thông báo từ sự kiện RabbitMQ. Không join DB giữa service. Tiền VND là số nguyên trong PostgreSQL và chuỗi số trong JSON.

| Dịch vụ | Cổng local | Cơ sở dữ liệu | Hướng dẫn |
|---|---:|---|---|
| User | 3001 | user_db | [services/user/README.md](services/user/README.md) |
| Account | 3002 | account_db | [services/account/README.md](services/account/README.md) |
| Transaction | 3003 | transaction_db | [services/transaction/README.md](services/transaction/README.md) |
| Notification | 3004 | notification_db | [services/notification/README.md](services/notification/README.md) |
| Web | 5173 (Vite mặc định) | — | web/ |

## Yêu cầu môi trường chạy trên máy cá nhân

- Node.js; dùng Node 22 LTS để thống nhất.
- PostgreSQL và RabbitMQ đang chạy.
- Bốn database và bốn tài khoản đăng nhập riêng cho từng service. Điền thông tin vào .env trong từng thư mục; không commit .env hoặc secret.
- Khóa riêng RSA cho User Service; cùng một ACCOUNT_SERVICE_KEY trong Transaction và Account.

Repository hiện chưa có Docker Compose tổng. Hãy khởi động PostgreSQL/RabbitMQ bằng môi trường local sẵn có, rồi chạy từng service. Nếu nhóm có Compose/Cloud riêng, thay URL localhost bằng DNS nội bộ tương ứng.

## Khởi động lần đầu

Tạo các database user_db, account_db, transaction_db, notification_db trước. Mở một cửa sổ dòng lệnh cho mỗi service:

1. **User:** copy .env.example thành .env, đặt DATABASE_URL, JWT_KEY_ID, JWT_PRIVATE_KEY, rồi:

   ```powershell
   cd services/user
   Copy-Item .env.example .env
   npm install
   npm run migration:run
   npm run start:dev
   ```

2. **Account:** cấu hình DB, JWKS URL, RabbitMQ và machine key trùng với Transaction:

   ```powershell
   cd services/account
   Copy-Item .env.example .env
   npm install
   npm run migration:run
   npm run start:dev
   ```

3. **Transaction:** dùng services/transaction/.env.example, đặt DB/RabbitMQ/JWKS và ACCOUNT_SERVICE_KEY:

   ```powershell
   cd services/transaction
   Copy-Item .env.example .env
   npm install
   npm run migrate
   npm run start:dev
   ```

4. **Notification:** dùng .env.example, đặt DB/RabbitMQ/JWKS:

   ```powershell
   cd services/notification
   Copy-Item .env.example .env
   npm install
   npm run migrate
   npm run start:dev
   ```

5. **Web:**

   ```powershell
   cd web
   npm install
   npm run dev
   ```

Đặt PUBLIC_ORIGIN=http://localhost:5173 khi dùng Vite mặc định (hoặc chuyển Vite sang cổng 8080 để khớp giá trị mẫu). API client của web hiện dùng mockTransport; giao diện chưa tự gọi service thật. Dùng curl/Postman hoặc công cụ gọi API để kiểm tra các service phía máy chủ.

## Dòng nghiệp vụ demo

1. Gọi U01 đăng ký CUSTOMER, U02 đăng nhập để lấy access token.
2. Gọi A01 mở tài khoản; lần đầu số dư là "0", gọi lại trả tài khoản hiện tại.
3. Tạo ADMIN bằng CLI User Service; không có API công khai nâng quyền.
4. Dùng Account CLI seed tiền demo. Chỉ chạy local/dev/test/demo, không gọi qua HTTP.
5. CUSTOMER tạo lệnh chuyển qua T01. Transaction gọi I01, lưu lệnh PENDING rồi gọi I02. Account ghi quyết định.
6. Nếu APPLIED, Account ghi hai ledger entries và outbox event trong cùng transaction. Publisher gửi TransferPosted v1; Transaction cập nhật projection và Notification tạo thông báo.
7. Nếu mất phản hồi, Transaction dùng I03/I02 để khôi phục kết quả; I04 dùng để đối chiếu.

Kịch bản kiểm thử nhóm và mẫu ghi bằng chứng ở [docs/TEAM_TESTING.md](docs/TEAM_TESTING.md).

## Kiểm thử và trạng thái kiểm chứng

Chạy riêng trong từng service:

```powershell
cd services/user
npm install
npm test
npm run build

cd ../account
npm install
npm test
npm run build
```

Test User/Account trong src/*.spec.ts là unit tests. Chúng không thay thế integration tests với PostgreSQL thật hoặc ca race/concurrency, broker recovery, backup/restore và load test. Trong workspace hiện tại dependencies hai service chưa cài hoàn chỉnh; lần thử npm test dừng với “jest is not recognized”, nên chưa có kết quả test/build để báo PASS. Xem checklist tại [docs/TEAM_TESTING.md](docs/TEAM_TESTING.md).

## Quy tắc cộng tác

- Không truy cập DB của service khác; đổi hợp đồng API/event cần thông báo bên gọi và bên sở hữu.
- Tạo nhánh theo đầu việc và pull request có người đánh giá; thay đổi schema phải có migration mới.
- Không commit secret, token, password hoặc .env.
- Kiểm tra readiness tại /health/ready trước khi demo.

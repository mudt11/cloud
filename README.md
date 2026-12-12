# Mini Bank — Nhóm 6

Monorepo đồ án ngân hàng mini. Tài liệu này giúp thành viên mới hiểu các service, ranh giới dữ liệu, cách khởi động local và nơi tìm hướng dẫn kiểm thử. Quy tắc nghiệp vụ chi tiết theo đặc tả nhóm v1.1; tài liệu này tập trung vào repository hiện tại.

## Chạy local bằng Docker Compose

### Chuẩn bị và chạy sau khi pull

- Cài và bật Docker Desktop ở chế độ Linux containers, hoặc Docker Engine có plugin Docker Compose V2.
- Máy có kết nối Internet cho lần tải image/dependency đầu tiên và cổng `8080` còn trống.
- Checkout nhánh đã có `compose.yaml`. Chạy các lệnh dưới đây tại thư mục gốc repository, nơi chứa file này. Thư viện Node.js, PostgreSQL và RabbitMQ được chạy trong container.

```powershell
git pull --ff-only
docker compose up -d --build --wait
```

Mở [http://localhost:8080](http://localhost:8080). Lần đầu build có thể mất vài phút. Compose tự khởi tạo bốn database/role riêng, chạy migration, tạo ADMIN và khởi động Web, bốn backend, PostgreSQL, RabbitMQ. Web dùng Nginx để gọi API thật của bốn backend qua `/api/v1`.

Với môi trường mới dùng cấu hình mặc định, đăng nhập ADMIN bằng `admin@minibank.local` / `LocalAdminDemo2026!`. Đăng ký CUSTOMER trên Web, đăng nhập rồi mở tài khoản VND. Tài khoản ngân hàng mới có số dư `0`.

### Cấu hình và dữ liệu trên từng máy

Compose có giá trị mặc định để chạy ngay. `.env.example` mô tả các biến có thể ghi đè bằng file `.env` ở **gốc repository**. Trong PowerShell, chỉ tạo bản mẫu khi chưa có file riêng:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Giữ file `.env` hiện có khi pull. Nếu đổi `WEB_PORT`, đặt `PUBLIC_ORIGIN` tương ứng, ví dụ `WEB_PORT=8081` và `PUBLIC_ORIGIN=http://localhost:8081`. Các mật khẩu database và RabbitMQ được áp dụng khi khởi tạo volume lần đầu; sửa biến môi trường không tự đổi mật khẩu đã lưu. Với mật khẩu chứa ký tự đặc biệt, có thể cấu hình các URL kết nối đầy đủ có password đã URL-encode theo ví dụ trong `.env.example`.

PostgreSQL và RabbitMQ lưu dữ liệu trong volume riêng của project Compose `minibank`. Khi chưa cung cấp khóa qua môi trường, User tự tạo khóa JWT/HMAC và lưu ở volume `minibank_user-secrets`. Có thể cung cấp `JWT_KEY_ID`, `JWT_PRIVATE_KEY`, `JWT_PREVIOUS_PUBLIC_KEYS` và `USER_IDENTITY_HMAC_KEY` trong `.env` gốc để dùng khóa đã có. Khi phục hồi dữ liệu cũ, cần giữ khóa HMAC gốc để đối chiếu CCCD; các phiên đăng nhập đã phát cũng cần khóa JWT/key ID tương ứng để tiếp tục được xác thực.

**Git không mang theo dữ liệu local giữa các máy.** `.env`, khóa và thư mục `backups/` được giữ ngoài Git. Máy mới chỉ có ADMIN được bootstrap theo cấu hình; dữ liệu CUSTOMER, tài khoản, giao dịch và thông báo cần tự tạo hoặc phục hồi từ bản sao được chuyển riêng. Nếu máy đã phục hồi dữ liệu và cấu hình ADMIN cũ, dùng thông tin đăng nhập cũ; bootstrap giữ nguyên mật khẩu của ADMIN đã tồn tại.

### Phiên đăng nhập và quên mật khẩu

Web dùng refresh cookie HttpOnly (`SameSite=Strict`, `Secure` khi truy cập HTTPS); access token chỉ ở bộ nhớ. F5/tải lại trang khôi phục phiên trước khi điều hướng, không gọi đăng xuất. Phiên vẫn hết hạn sau thời gian không hoạt động hoặc thời hạn tối đa của User Service; tải lại trang không đặt lại các giới hạn này. Dùng nút **Đăng xuất** khi muốn kết thúc phiên. Các endpoint `auth/login`, `auth/refresh`, `auth/logout` dạng JSON vẫn dành cho client API hiện có; Web dùng nhóm `auth/browser/*` với kiểm tra nguồn yêu cầu và cookie.

Trang đăng nhập có **Quên mật khẩu?**: nhập đúng email, SĐT và đủ 12 số CCCD đã đăng ký, chọn EMAIL hoặc SMS mô phỏng, lấy OTP từ log User, xác minh mã rồi đặt mật khẩu mới. Luồng này dành cho CUSTOMER chưa khóa đăng nhập, không cần ADMIN duyệt. Tài khoản đã khóa đăng nhập vẫn dùng **Yêu cầu mở khóa đăng nhập** và bước ADMIN duyệt. OTP không được gửi qua email/SMS thật trong bản demo.

Yêu cầu quên mật khẩu có hiệu lực 30 phút; OTP 5 phút; quyền đặt lại mật khẩu 10 phút, đều bị giới hạn bởi thời hạn yêu cầu. Mỗi OTP tối đa 5 lần nhập sai, tối đa 3 lần gửi mã và cách nhau ít nhất 30 giây. Đổi mật khẩu tăng phiên bản bảo mật để vô hiệu hóa các phiên và yêu cầu cũ. Hai luồng dùng token được ràng buộc riêng, tái sử dụng schema hiện có, không cần migration.

Để kiểm thử thủ công bản sửa bằng container, từ thư mục gốc repository:

```powershell
docker compose up -d --build --wait user web
docker compose logs -f --since=5m --tail=50 user
```

Mở `http://localhost:8080`, đăng nhập và F5 tại trang tổng quan/chuyển tiền; thử đăng xuất rồi F5. Thử Quên mật khẩu bằng một CUSTOMER demo có đủ thông tin đã đăng ký, kiểm tra thông tin sai, OTP sai, đổi mật khẩu thành công và đăng nhập lại. Luồng khôi phục chỉ cho phép mật khẩu mới khác mật khẩu cũ. Các thao tác này cập nhật dữ liệu local; không dùng URL AWS để kiểm thử bản code chưa triển khai.

### OTP và cấp tiền demo

User trong bộ Compose local chạy `NODE_ENV=development` và bật hai cờ OTP demo. Khi giao diện yêu cầu lấy OTP khôi phục đăng nhập hoặc Smart PIN, xem mã trong log User:

```powershell
docker compose logs -f --tail=50 user
```

Để thử chuyển tiền, tạo hai CUSTOMER, mở tài khoản VND và thiết lập Smart PIN trên Web. Cấp tiền mẫu cho tài khoản gửi bằng CLI Account. Lấy `ACCOUNT_ID` từ API/trang chi tiết tài khoản VND và `ACTOR_ID` từ `GET /api/v1/users/me` của phiên ADMIN. Thay hai UUID mẫu bên dưới bằng giá trị thực:

```powershell
$fundingId = [guid]::NewGuid().ToString()
docker compose exec -e "FUNDING_ID=$fundingId" -e "ACCOUNT_ID=<UUID-tai-khoan>" -e "ACTOR_ID=<UUID-admin>" -e AMOUNT=1000000 -e RUN_ID=local-demo account npm run seed:prod
```

Lệnh mẫu cấp `1.000.000 VND`. Chạy lại cùng `FUNDING_ID` và cùng nội dung sẽ đọc lại kết quả, không cấp tiền thêm. Mỗi lần muốn cấp thêm, tạo một `FUNDING_ID` mới. CLI cấp tiền dành cho dữ liệu demo local.

### Kiểm tra, dừng và cập nhật

```powershell
docker compose ps -a
docker compose logs --tail=50 user account transaction notification
```

Kết quả bình thường gồm 7 container chính `healthy` và 4 container `*-init` kết thúc với mã `0`. Cổng công khai là `localhost:8080`; bốn backend, PostgreSQL và RabbitMQ được truy cập qua mạng nội bộ Compose.

Dừng rồi chạy lại với dữ liệu đã lưu:

```powershell
docker compose stop
docker compose up -d --wait
```

Sau khi pull code mới, chạy lại `docker compose up -d --build --wait` để cập nhật image và chạy các tác vụ khởi tạo/migration. Nếu chỉ sửa frontend, có thể build lại riêng Web:

```powershell
docker compose up -d --build --no-deps --wait web
```

Sau khi cập nhật Web, tải lại trang bằng `Ctrl + F5`. Nếu Docker báo không kết nối được daemon, mở Docker Desktop/khởi động Docker Engine rồi chạy lại. Lỗi `429` sau 5 lần sai mật khẩu trong một phút là giới hạn đăng nhập tạm thời; chờ khoảng một phút rồi nhập đúng mật khẩu. `Retry-After` của User hiện còn trả `1` giây cố định, nên bộ đếm FE có thể cho thử lại sớm hơn giới hạn thực tế. Luồng yêu cầu mở khóa dành cho CUSTOMER đã tự khóa đăng nhập.

Các mặc định và OTP demo ở trên dành cho local. Cấu hình nhiều EC2, khóa và HTTPS sẽ được chuẩn bị riêng cho AWS.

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

## Chạy từng service bằng Node.js

- Node.js; dùng Node 22 LTS để thống nhất.
- PostgreSQL và RabbitMQ đang chạy.
- Bốn database và bốn tài khoản đăng nhập riêng cho từng service. Điền thông tin vào .env trong từng thư mục; không commit .env hoặc secret.
- Khóa riêng RSA cho User Service; cùng một ACCOUNT_SERVICE_KEY trong Transaction và Account.

Để chạy toàn bộ bằng container, dùng hướng dẫn Docker Compose ở đầu tài liệu. Các bước bên dưới dành cho cách chạy từng service bằng Node.js khi phát triển.

### Khởi động lần đầu bằng Node.js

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

Đặt PUBLIC_ORIGIN=http://localhost:5173 khi dùng Vite mặc định (hoặc chuyển Vite sang cổng 8080 để khớp giá trị mẫu). Web hiện gọi API thật qua Vite proxy; `web/vite.config.ts` định tuyến tới bốn service ở các cổng 3001–3004. Có thể ghi đè địa chỉ upstream bằng các biến `MINIBANK_*_API_URL` trong cấu hình Vite local.

## Dòng nghiệp vụ demo

1. Gọi U01 đăng ký CUSTOMER, U02 đăng nhập để lấy access token.
2. Gọi A01 mở tài khoản; lần đầu số dư là "0", gọi lại trả tài khoản hiện tại.
3. Tạo ADMIN bằng CLI User Service; không có API công khai nâng quyền.
4. Dùng Account CLI seed tiền demo. Chỉ chạy local/dev/test/demo, không gọi qua HTTP.
5. CUSTOMER thiết lập Smart PIN rồi tạo lệnh chuyển qua T01. Transaction gọi I01 và User để xác thực PIN, lưu lệnh PENDING rồi gọi I02. Account ghi quyết định.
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

Năm Docker image đã build thành công; Web build bao gồm TypeScript typecheck. Bộ Compose đã được kiểm tra khởi tạo database, migration/ADMIN, readiness của bốn backend, định tuyến API qua Nginx và dừng/chạy lại với dữ liệu đã lưu.

Test User/Account trong src/*.spec.ts là unit tests. Kết quả build và health không thay thế unit tests, integration tests với PostgreSQL thật hoặc các ca race/concurrency, broker recovery và load test. Sau khi chạy local, kiểm thử đăng ký/đăng nhập, mở tài khoản, chuyển tiền bằng PIN, lịch sử/báo cáo/CSV và thông báo theo [docs/TEAM_TESTING.md](docs/TEAM_TESTING.md).

## Quy tắc cộng tác

- Không truy cập DB của service khác; đổi hợp đồng API/event cần thông báo bên gọi và bên sở hữu.
- Tạo nhánh theo đầu việc và pull request có người đánh giá; thay đổi schema phải có migration mới.
- Không commit secret, token, password hoặc .env.
- Kiểm tra readiness tại /health/ready trước khi demo.

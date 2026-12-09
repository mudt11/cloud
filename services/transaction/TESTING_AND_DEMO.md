# Hướng dẫn Kiểm thử Tuần 7 & Kịch bản Demo Tuần 8 (Phần của Dương)

Tài liệu đối chiếu theo **Tài liệu 04 (W09–W10)**, **Tài liệu 05 (TC06–TC23 & Demo 12 phút)** và **Tài liệu 06 v1.1**.

---

## 1. Kiểm thử Hợp đồng & Tích hợp thật (Tuần 7 — `TC06`–`TC19`)

Khi đủ 4 service (`user`, `account`, `transaction`, `notification`), PostgreSQL và RabbitMQ cùng chạy qua Docker Compose / Cloud:

```bash
cd services/transaction

# Thiết lập biến môi trường của 2 tài khoản đã seed (A = 1.000.000 VND, B = 200.000 VND)
export API_BASE_URL="http://localhost:8080/api/v1"
export USER_A_EMAIL="a@example.test"
export USER_A_PASSWORD="DemoPass2026!"
export USER_B_EMAIL="b@example.test"
export USER_B_PASSWORD="DemoPass2026!"
export REPORT_OUT="./verify-report.json"

npm run verify:contracts
```

**Kiểm tra tự động bao gồm:**
- `TC06`: A chuyển B 100.000 VND, xác minh `SUCCEEDED`, A giảm 100k, B tăng 100k, tổng không đổi.
- `TC07`: Chặn `amount=0`, tự chuyển (`SAME_ACCOUNT`), quá số dư (`REJECTED`).
- `TC09`: Gửi 20 request đồng thời cùng `Idempotency-Key` & cùng body → đúng 1 `transferId`, trừ tiền 1 lần.
- `TC10`: Cùng `Idempotency-Key` khác `amount` → `409 IDEMPOTENCY_CONFLICT`.
- `TC14`: Lịch sử `T02` (cả A và B thấy giao dịch `SUCCEEDED`).
- `TC15`–`TC16`: Báo cáo `T04` & CSV `T05` (kiểm tra BOM UTF-8, `text/csv`, vô hiệu hóa dấu `=`).
- `TC17`: Thông báo `N01` & đánh dấu đã đọc `N02` 2 lần giữ nguyên `readAt`, `unreadCount` giảm 1.
- `TC18`–`TC19`: Đọc chéo thông báo (`404`), trường query lạ (`400`), method không hỗ trợ (`405 METHOD_NOT_ALLOWED`).

---

## 2. Kịch bản Kiểm thử Lỗi phân tán (`TC13a`–`TC13e`) & Đối chiếu (`E03`)

1. **Mất kết nối Account sau khi Transaction tiếp nhận (`TC13a` / `TC13b`):**
   - Tạm dừng container `account`: `docker compose stop account` → gửi `T01` (hoặc tạo tình huống timeout I02) → Transaction lưu `PENDING`, trả HTTP `202` + `Retry-After: 2`.
   - Bật lại `account`: `docker compose start account` → `TransferRetryWorker` gọi `I03` (và gửi lại `I02` nếu `404 POSTING_NOT_FOUND`), chuyển về `SUCCEEDED` / `REJECTED` trong vòng `< 60s`.
2. **Dừng Notification hoặc RabbitMQ (`TC13d`, `TC13e`, `TC17`):**
   - Tạm dừng `notification`: `docker compose stop notification` → thực hiện chuyển tiền `T01` → vẫn `SUCCEEDED`.
   - Bật lại `notification`: `docker compose start notification` → `NotificationInboxConsumer` tự động nhận message từ queue `notification.inbox.v1`, ghi `consumer_inbox` + 2 bản ghi thông báo (`OUTGOING`, `INCOMING`) trong 1 DB transaction.
3. **Đối chiếu toàn bộ bản sao trước nghiệm thu (`E03` bước 5):**
   ```bash
   # Chạy trong container transaction:
   docker compose exec transaction node dist/transfers/reconcile.cli.js
   ```
   Xác nhận `missingTransfers: []`, `statusConflicts: []`, `immutableMismatches: []`.

---

## 3. Kiểm thử tải `TC22` (Tuần 7 — 20 VUs, 5 phút)

```bash
cd services/transaction

export API_BASE_URL="https://your-cloud-domain/api/v1"
export USER_A_EMAIL="..."
export USER_A_PASSWORD="..."
export USER_B_EMAIL="..."
export USER_B_PASSWORD="..."
export VUS=20
export WARMUP_SECONDS=60
export DURATION_SECONDS=300
export REPORT_OUT="./tc22-load-report.json"

npm run test:load
```

**Ngưỡng đạt chuẩn TC22 (Tài liệu 05):**
- `httpP95Ms < 2000` (p95 phản hồi HTTP dưới 2 giây)
- `transfersCompletedUnder5sPct >= 95` (95% giao dịch hoàn tất dưới 5 giây khi khỏe)
- `technicalErrorRatePct < 1` (tách riêng 4xx nghiệp vụ)
- `balanceConserved === true` (tổng số dư `A + B` không đổi)

*(Lưu ý khi dùng 2 user chia đều cho 20 VU: với ngưỡng `30 req/60s` mỗi `sub` cho T01 theo C04, nên chuẩn bị nhiều cặp tài khoản test hoặc bật think time phù hợp để phân biệt 429 rate-limit với lỗi kỹ thuật.)*

---

## 4. Kịch bản Demo 12 phút — Phần trình bày của Dương (Tuần 8)

| Mốc thời gian | Nội dung Dương trình bày | Bằng chứng trên màn hình / log |
|---|---|---|
| **Phút 3–5** | Thực hiện chuyển 100.000 từ A sang B (`T01`), theo dõi `transferId`, xem chi tiết (`T03`), lịch sử (`T02`), báo cáo (`T04`) và xuất CSV (`T05`). Giải thích luồng `PENDING -> SUCCEEDED` và quy đổi ngày Việt Nam `Asia/Ho_Chi_Minh`. | UI lịch sử & báo cáo, file `.csv` mở trên Excel không lỗi tiếng Việt & không chạy công thức `=`, log JSON có `requestId` & `transferId`. |
| **Phút 5–7** *(với Quỳnh)* | Thử gửi lại cùng `Idempotency-Key` (header `Idempotency-Replayed: true`, không trừ thêm tiền), gửi khác số tiền (`409 IDEMPOTENCY_CONFLICT`), thử thiếu tiền (`REJECTED`). | Hai dòng ledger cân bằng ở Account + đúng 1 `transferId` tại Transaction. |
| **Phút 7–9** *(với Thạch)* | Dừng service Notification (`docker compose stop notification`), thực hiện chuyển tiền vẫn thành công (`SUCCEEDED`), bật lại Notification → nhận đúng 1 thông báo (`N01`), bấm đã đọc (`N02`). | Trạng thái queue `notification.inbox.v1` xả về 0, bảng `consumer_inbox` chống trùng theo `eventId`. |
| **Phút 9–12** | Giải thích câu hỏi phản biện & số đo `TC22`. | Bảng tổng hợp `verify-report.json` & `tc22-load-report.json`. |

### Đáp án ngắn cho các câu hỏi phản biện trọng tâm (Tài liệu 05 mục 6)
1. **Chuyện gì xảy ra nếu mất phản hồi sau khi Account đã ghi tiền?**  
   Transaction giữ trạng thái `PENDING` (trả `202` + `Location` + `Retry-After: 2`). `TransferRetryWorker` tự động dùng `I03` kiểm tra receipt theo `transferId` cố định để chuyển thành `SUCCEEDED` (hoặc gửi lại `I02` nếu `404`), không yêu cầu người dùng tạo giao dịch mới.
2. **Làm sao biết gửi lại không trừ thêm tiền?**  
   2 lớp chống trùng: Transaction khóa `UNIQUE(requester_user_id, idempotency_key)` + `request_hash` SHA-256 (`409` nếu đổi body); Account khóa `UNIQUE(transfer_id)` trong `posting_requests`.
3. **Vì sao hai consumer cần hai queue riêng?**  
   Nếu dùng chung 1 queue, RabbitMQ sẽ chia round-robin làm mỗi service chỉ nhận 50% số sự kiện. Dùng `bank.events.v1` (topic exchange) fan-out vào 2 queue riêng (`transaction.projection.v1` và `notification.inbox.v1`) giúp cả hai bên nhận đủ 100% sự kiện độc lập và mỗi bên có DLQ riêng (`.dlq.v1`).
4. **Báo cáo có thể trễ không?**  
   Có (`consistency: "EVENTUAL"`). Account là nguồn sự thật của số dư; bản sao `transfers` được cập nhật đồng bộ qua `I02` hoặc bất đồng bộ qua `TransferRetryWorker`/`TransferPosted`/job đối chiếu `I04`.

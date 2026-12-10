# MiniBank trên 5 EC2 — cấu hình triển khai thủ công

Bộ này thuộc **phần 2/8: chuẩn bị cấu hình cloud**. Các IP, account ID, domain và giá trị `CHANGE_ME` trong `.env.example` là ví dụ. Các file này chưa tạo tài nguyên AWS.

## Phân bố dịch vụ

| Máy | Thư mục trên bản clone repository | Container ứng dụng | Cổng đích |
|---|---|---|---|
| EC2-1 | `deploy/aws/user` | User + Web/Nginx | 3001 nội bộ, 80/443 cho Web |
| EC2-2 | `deploy/aws/account` | Account | 3002 nội bộ |
| EC2-3 | `deploy/aws/transaction` | Transaction | 3003 nội bộ |
| EC2-4 | `deploy/aws/notification` | Notification | 3004 nội bộ |
| EC2-5 | `deploy/aws/infra` | PostgreSQL (4 DB/role) + RabbitMQ | 5432/5672 nội bộ |

Mỗi Compose có project name riêng. Compose ở gốc repository tiếp tục dành cho local. Tên container `user` chỉ được dùng giữa Web và User trên EC2-1; kết nối sang VM khác dùng private IP của VPC. `depends_on` chỉ quản lý migration và ứng dụng cùng VM.

## Trình tự và nơi thao tác

1. **Máy local/GitHub:** chốt code, commit/tag. Vì User có thêm `TRUSTED_PROXY_CIDRS`, cần build image từ commit mới chứa thay đổi này. Chỉ đổi tag của image User cũ sẽ chưa có phần xử lý proxy.
2. **Máy local:** rà soát năm bộ Compose, biến môi trường và Nginx. Bước hiện tại chỉ tạo/kiểm tra file mẫu.
3. **AWS Console:** chốt cấu hình/chi phí, tạo VPC, Security Group, IAM role và 5 EC2 tại Sydney (`ap-southeast-2`). Bộ này dùng Docker Engine Linux, Compose V2 gần đây; trước mắt chọn cùng kiến trúc `linux/amd64` như các image đã test local.
4. **AWS Console + máy local:** tạo ECR repository `minibank-web`, `minibank-user`, `minibank-account`, `minibank-transaction`, `minibank-notification`; build/push cùng một `IMAGE_TAG`. Cấp quyền pull image cho từng EC2.
5. **SSH EC2-5:** khởi động PostgreSQL/RabbitMQ, phục hồi dữ liệu nếu cần. Phục hồi vào database rỗng trước khi chạy migration/app trên bốn VM còn lại.
6. **SSH:** khởi động User, Account, Transaction/Notification, Web; kiểm tra readiness. HTTP bootstrap chỉ có health/ACME, chưa phục vụ màn hình đăng nhập.
7. **DNS + SSH EC2-1:** chọn domain/subdomain, cấp chứng chỉ, bật HTTPS và lịch gia hạn. Cập nhật `PUBLIC_ORIGIN` trên bốn backend.
8. **Trình duyệt + SSH:** test trên URL HTTPS, kiểm tra dữ liệu, log, notification và tính bền vững khi khởi động lại.

Trước khi tạo máy cần dự toán EC2, EBS, public IPv4, registry và thời gian chạy. Các file này không tự tạo NAT Gateway, Load Balancer hoặc dịch vụ tính phí.

## Điền biến môi trường sau khi có địa chỉ AWS

Clone đúng release của repository trên mỗi VM, vì Compose EC2-5 còn dùng script `infra/postgres/init-databases.sh` ở gốc repo. Các lệnh SSH bên dưới giả sử repository nằm tại `/opt/minibank`; thay đường dẫn nếu bạn clone ở nơi khác.

Trong **thư mục đúng vai trò trên từng EC2**, tạo `.env` khi chưa có file:

```sh
test -e .env || cp .env.example .env
```

Điền giá trị thật trong `.env` bằng trình soạn thảo, giữ file riêng này khi cập nhật code. Mỗi role chỉ cần `.env` của nó. Giữ `.env`, private key, dump và chứng chỉ ngoài Git; `deploy/aws/.gitignore` bỏ qua các file này.

| Biến | Cách điền |
|---|---|
| `REGISTRY` | Hostname ECR của tài khoản, không kèm `https://` hoặc tên repository. |
| `IMAGE_TAG` | Cùng một release/commit đã build và push cho cả năm image. |
| `PRIVATE_IP` | Private IPv4 của chính EC2 đang cấu hình. |
| `USER_PRIVATE_IP`, `ACCOUNT_PRIVATE_IP`, ... | Private IPv4 của EC2 đích; IP `10.0.1.*` trong mẫu cần được thay nếu subnet thực tế khác. |
| `PUBLIC_ORIGIN` | Ban đầu có thể điền `http://<public-IP-EC2-1>`; trước khi test nghiệp vụ, đổi sang `https://<domain>` trên cả bốn backend. |
| `DATABASE_URL` | DB đúng role; password phải trùng EC2-5 và được URL-encode. |
| `RABBITMQ_URL` | Dùng user `minibank`, password EC2-5 đã URL-encode, host là private IP EC2-5. |
| `ACCOUNT_SERVICE_KEY` | Cùng một giá trị bí mật trên Account và Transaction. |
| `JWT_KEY_ID`, `JWT_PRIVATE_KEY`, `USER_IDENTITY_HMAC_KEY` | Dùng khóa gốc nếu mang theo dữ liệu cũ. Private key RSA >= 2048 bit, HMAC đúng 64 ký tự hex. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Nếu restore ADMIN cũ, điền đúng email; bootstrap giữ nguyên password đã băm của ADMIN hiện có. Password bootstrap vẫn cần >= 12 ký tự. |

Với `JWT_PRIVATE_KEY`, lưu PEM trong một giá trị single-quoted với các dấu xuống dòng viết thành `\n`; `.env.example` không chứa khóa thật. Khóa trước đây, nếu có, chỉ được đưa vào `JWT_PREVIOUS_PUBLIC_KEYS` dưới dạng public JWK array.

Trên EC2-1, Docker bridge mặc định là `172.28.10.0/24`, IP Nginx `172.28.10.10`. Nếu đổi `EDGE_SUBNET`/`NGINX_IP`, cần chọn subnet không trùng VPC/mạng Docker khác và đặt Nginx trong subnet đó. User chỉ tin `NGINX_IP/32`; Nginx ghi đè `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto` từ request thực tế. Cấu hình này giả định browser truy cập thẳng Nginx, chưa qua ALB/CloudFront/proxy ngoài.

Trong bộ AWS demo, User vẫn chạy **JavaScript đã biên dịch** từ image với `NODE_ENV=development` để giữ gate OTP khôi phục hiện có; không chạy Nest watch. Account/Transaction/Notification dùng `production`. Hai cờ OTP demo mặc định bật, mã đọc bằng `docker compose logs -f --tail=50 user` trên EC2-1. Đây là môi trường demo môn học; khi đổi sang production với kênh gửi OTP thật, cần rà soát lại gate `demoRecoveryEnabled()`.

## Mạng và Security Group cần có ở phần 3

| Đích | Cho phép nguồn |
|---|---|
| EC2-1 TCP 80/443 | Internet, phục vụ health/ACME/HTTPS. |
| EC2-1 TCP 3001 | EC2-2/3/4 để lấy JWKS, kiểm tra phiên và xác thực PIN. |
| EC2-2 TCP 3002 | EC2-1 (Nginx) va EC2-3 (Transaction). |
| EC2-3 TCP 3003 | EC2-1 (Nginx). |
| EC2-4 TCP 3004 | EC2-1 (Nginx). |
| EC2-5 TCP 5432 | EC2-1/2/3/4, mỗi service đăng nhập bằng role riêng. |
| EC2-5 TCP 5672 | EC2-2/3/4. |
| SSH TCP 22 trên 5 máy | IP quản trị `/32` theo phương án truy cập đã chọn. |

Ưu tiên tham chiếu Security Group của máy nguồn cho các cổng nội bộ. Việc bind port vào private IP trong Compose không thay thế cho Security Group. Mỗi máy cũng cần đường outbound phù hợp để tải package/image và phân giải DNS; cách bố trí public IP/subnet sẽ chốt cùng dự toán, trước khi launch.

## Kiểm tra cấu hình trên máy local

Lệnh này chỉ parse file mẫu, không pull image, tạo EC2 hay ghi dữ liệu:

```powershell
$roles = 'infra', 'user', 'account', 'transaction', 'notification'
foreach ($role in $roles) {
    docker compose --project-directory "deploy/aws/$role" --env-file "deploy/aws/$role/.env.example" -f "deploy/aws/$role/compose.yaml" config --quiet
    if ($LASTEXITCODE -ne 0) { throw "Invalid Compose: $role" }
}
```

Dùng `config --quiet` với file riêng; output `docker compose config` đầy đủ có thể chứa secret sau khi nội suy.

## Khởi động thủ công sau khi đã có hạ tầng và image

Chỉ chạy các lệnh này **trên EC2 đúng vai trò** sau khi `.env` được điền thật. Cài Docker/Compose và đăng nhập ECR theo hướng dẫn phần 3–4 trước.

Trên EC2-5:

```sh
cd /opt/minibank/deploy/aws/infra
docker compose --env-file .env config --quiet
docker compose pull
docker compose up -d --wait
docker compose ps -a
```

Nếu giữ dữ liệu local, sao lưu và phục hồi bốn DB vào các database mới tạo rỗng ở EC2-5 trước khi bật app. Cần kiểm kê và chốt đích phục hồi trước khi nhập dump. Giữ HMAC gốc để đối chiếu CCCD, giữ JWT/key ID nếu muốn xác thực token đã phát. Hướng dẫn transfer/restore cụ thể được thực hiện ở phần 5, sau khi có máy đích. Mật khẩu DB/MQ áp dụng lần đầu khi volume rỗng; sửa `.env` không tự đổi mật khẩu đã lưu.

Trên từng VM ứng dụng, theo thứ tự `user` -> `account` -> `transaction`/`notification`, thay `<role>` bằng vai trò của máy:

```sh
cd /opt/minibank/deploy/aws/<role>
docker compose --env-file .env config --quiet
docker compose pull
docker compose up -d --wait
docker compose ps -a
```

Tác vụ `*-init` chạy migration trước app trên cùng máy, kết thúc `0` là bình thường. User-init bootstrap ADMIN theo `.env`. Nếu kết nối DB/JWKS/MQ lỗi, xem log và kiểm tra IP/SG/mật khẩu trước khi tiếp tục.

Trên EC2-1 ở mode HTTP, truy cập `http://<public-IP>/health/live` phải trả `gateway ready`. Các trang app sẽ trả `503` cho đến khi bật HTTPS; đây là hành vi bootstrap được cấu hình sẵn.

## Domain, subdomain và HTTPS cho người mới

- **Public IP** là địa chỉ số của máy, ví dụ `203.0.113.10` (IP minh họa).
- **Tên miền (domain)** là tên dễ nhớ, ví dụ `example.com`. **Subdomain** là tên con, ví dụ `minibank.example.com`.
- **DNS** trỏ tên đó về public IP của EC2-1. **HTTPS** mã hóa kết nối browser–Nginx và cần chứng chỉ TLS hợp lệ cho địa chỉ truy cập.

Chưa có domain thì chưa cần mua ngay để chuẩn bị bộ này. Ở phần 7 có thể chọn subdomain được cấp riêng cho nhóm hoặc tên miền do nhóm sở hữu. Các template/lệnh bên dưới theo phương án DNS domain; `minibank.example.com` chỉ là tên ví dụ. Let's Encrypt cũng hỗ trợ chứng chỉ IP, nhưng luồng cấp và chu kỳ gia hạn của phương án IP cần chốt riêng, không áp dụng nguyên các lệnh domain bên dưới.

Sau khi đã có domain/subdomain và DNS public trỏ đúng EC2-1:

1. Trong `.env` EC2-1, điền `DOMAIN_NAME` và `CERTBOT_EMAIL` thật, vẫn giữ `NGINX_MODE=http`. Cổng 80 cần truy cập được để xác minh HTTP-01.
2. Bật container hỗ trợ Certbot, sau đó yêu cầu chứng chỉ. Lệnh cấp chứng chỉ chấp nhận điều khoản Let's Encrypt và gửi domain/email đã điền tới CA; chỉ chạy ở phần 7 sau khi xác nhận thông tin.

```sh
cd /opt/minibank/deploy/aws/user
docker compose --profile tls up -d certbot
docker compose exec -T certbot /bin/sh -ec 'exec certbot certonly --webroot --webroot-path /var/www/certbot --cert-name "$DOMAIN_NAME" -d "$DOMAIN_NAME" --email "$CERTBOT_EMAIL" --agree-tos --non-interactive'
```

3. Sau khi cấp thành công, sửa `NGINX_MODE=https` và `PUBLIC_ORIGIN=https://<domain>` ở EC2-1. Đổi `PUBLIC_ORIGIN` cùng giá trị trên EC2-2/3/4, áp dụng lại Compose từng máy:

```sh
docker compose up -d --wait
```

4. Mở `https://<domain>`, kiểm tra chứng chỉ và các API. HTTP chuyển sang HTTPS, riêng health/ACME vẫn phục vụ để debug/gia hạn. Nginx master chạy root để đọc private key `0600` của Certbot; worker chạy user `nginx`. Backend vẫn chạy user `node`.
5. Test gia hạn staging sau khi HTTPS chạy được:

```sh
docker compose exec -T certbot certbot renew --dry-run
```

6. Trên **EC2-1**, dùng `crontab -e` của user có quyền Docker để thêm lịch dưới đây (thay `/opt/minibank` nếu khác). Container Certbot được giữ để exec, nên mỗi lần gia hạn không tạo thêm container:

```cron
0 3,15 * * * cd /opt/minibank/deploy/aws/user && /usr/bin/docker compose exec -T certbot certbot renew --quiet && /usr/bin/docker compose exec -T web nginx -c /tmp/minibank-aws-nginx.conf -s reload
```

Certbot gia hạn trong volume `letsencrypt`; Nginx reload để nhận chứng chỉ mới. Giữ container `certbot` chạy khi dùng lịch này.

## Kiểm thử và cập nhật

Kiểm tra đăng ký/đăng nhập, Smart PIN, chuyển tiền, báo cáo/CSV, thông báo và OTP qua log trên URL HTTPS. Dừng Notification tạm thời, chuyển tiền bằng tài khoản demo, bật lại và xác nhận không thiếu/trùng thông báo. Kiểm tra restart app vẫn giữ dữ liệu.

Lúc nghỉ, có thể dùng `docker compose stop` trong thư mục vai trò để dừng container và giữ volume. Lệnh này không dừng instance EC2 hay dừng tất cả phí AWS. Kế hoạch bật/tắt máy và chi phí EBS/IP sẽ chốt ở phần 3.

Khi cập nhật, điền tag mới đã kiểm thử vào `IMAGE_TAG`, pull image và chạy lại Compose. Trước migration mới cần có bản sao DB; đổi image cũ không tự đảo ngược schema.

## Tài liệu đối chiếu

- [Docker Compose interpolation](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/).
- [Express behind proxies](https://expressjs.com/en/guide/behind-proxies/).
- [Let's Encrypt HTTP-01](https://letsencrypt.org/docs/challenge-types/).
- [Certbot webroot và renewal](https://eff-certbot.readthedocs.io/en/latest/using.html).

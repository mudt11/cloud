# MiniBank CI/CD

## Luồng phát hành

1. `MiniBank CI` chạy trên push/PR vào `main`, `develop`: build và unit test bốn backend, build Web, kiểm thử form khi refresh phiên bằng API giả lập, kiểm thử rollback và build năm image `linux/amd64`.
2. `MiniBank Publish` chỉ chạy sau CI thành công của push vào `main`. Năm image được đẩy lên ECR với tag là **đủ 40 ký tự commit SHA**, label revision và `APP_VERSION`. Tag ECR immutable; chạy lại sẽ giữ image đã tồn tại.
3. Trong GitHub **Actions → MiniBank Deploy → Run workflow**, chọn branch `main`, nhập SHA đã CI/Publish thành công, chọn `web`, một backend hoặc `all`. Workflow xác minh nguồn, digest và trạng thái SSM trước khi thay đổi máy.

CI dùng Node 24 và VM modules cho Jest/Nest ESM; npm 10.9.4 ở job backend tương thích lockfile và bộ npm của image Node 22. Dockerfile runtime ứng dụng giữ Node 22. GitHub Actions được pin bằng commit SHA; Playwright chỉ cài trong thư mục tạm của runner. Repo không cần thêm dependency hoặc secret AWS lâu dài.

## AWS ban đầu

Chạy một lần từ root repo, sau khi đăng nhập đúng tài khoản `456068638826`:

```powershell
python -B deploy/aws/cicd/bootstrap.py --profile minibank-deploy
```

Script tạo OIDC provider GitHub và hai role riêng:

- `minibank-github-ecr-publish`: push/read đúng năm ECR repo MiniBank.
- `minibank-github-ec2-deploy`: đọc digest và gửi SSM Run Command đến đúng bốn EC2 ứng dụng ở Sydney.

Trust policy chỉ nhận subject của repo `mudt11/cloud`, branch `main`, hỗ trợ cả subject có immutable repository/owner ID. Không cấp quyền AWS cho CI của PR.

Role EC2 `minibank-ec2-ecr-pull-role` cần `AmazonEC2ContainerRegistryPullOnly` và `AmazonSSMManagedInstanceCore`. SSM Agent phải chạy và bốn máy phải hiện `Online`; không cần mở thêm inbound SSH cho GitHub runner. Infra/PostgreSQL/RabbitMQ không thuộc target CD.

## Cách CD cập nhật máy

- Giữ project đang có tại `/home/ubuntu/minibank/deploy/aws/<role>`; không checkout/ghi đè code host hay cấu hình Nginx.
- Dùng ECR token của IAM role EC2. Token chỉ đi qua stdin của Docker; file Docker auth giữ mode 600.
- Kiểm tra image digest và source label trước rollout.
- Lưu bản `.env` trước triển khai tại `checks/cicd/<run-id>-<attempt>-<service>/env.before` với quyền 600 trên EC2; không tải secret lên log/artifact GitHub.
- Chỉ sửa `IMAGE_TAG`, hoặc `WEB_IMAGE_TAG` khi chọn Web. Giữ nguyên RSA/HMAC key, mật khẩu DB/MQ và các biến khác.
- Chạy `docker compose up -d --no-deps --pull never --wait`: không chạy lại container init, bootstrap ADMIN hoặc migration.
- Chỉ chấp nhận thay đổi Compose là image/APP_VERSION của dịch vụ được chọn; các dịch vụ khác phải giữ nguyên cấu hình.
- Nếu health check lỗi, máy tự phục hồi `.env` và image trước. Nếu dịch vụ phía sau lỗi khi deploy `all`, pipeline rollback những dịch vụ đã cập nhật theo thứ tự ngược. HTTPS được kiểm tra sau rollout.

## Ranh giới và phục hồi

CD dừng trước rollout nếu commit mới thay đổi migration hoặc cấu hình deploy của role. Những thay đổi đó cần được duyệt và áp dụng riêng. Rollback ở đây khôi phục image/config, không đảo ngược schema hay dữ liệu database.

Giữ website ổn định trong lúc rollout và chờ workflow kết thúc; không sửa `.env` đồng thời. Không bật `cancel-in-progress` cho CD. Nếu thao tác ngoài pipeline làm `.env` thay đổi sau rollout, rollback từ chối ghi đè thay đổi đó và báo cần kiểm tra.

Để quay về một release CI/CD cũ, chạy lại **MiniBank Deploy** với SHA cũ đã CI/Publish thành công. Image và các bản sao lưu được giữ lại; pipeline không xóa/prune image, container, volume, file hay database.

Chứng chỉ hiện tại của demo hết hạn **17/12/2026 12:51:12 (Việt Nam)**; theo lựa chọn của chủ dự án, pipeline không cấu hình tự gia hạn hoặc tự tắt AWS.

## Kiểm tra script

```powershell
python -B -m unittest discover -s deploy/aws/cicd -p 'test_*.py' -v
```

Các bài test mô phỏng lỗi health, lỗi HTTPS, rollback nhiều dịch vụ, kiểm tra bảo toàn secret và ngăn thay đổi cấu hình ngoài image/version. Không kết nối production và không tạo/xóa file thử nghiệm.

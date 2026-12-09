import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../shared/api/client';
import type { AdminLoginRecoveryRequest } from '../../shared/api/contracts';
import { useSession } from '../../shared/session/SessionProvider';
import { PageState } from '../../shared/ui/PageState';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { listLoginRecoveryRequests } from './auth-api';
import '../accounts/admin-accounts.css';

export function AdminLoginRecoveryPage() {
  const { session } = useSession();
  const token = session?.accessToken;
  const [requests, setRequests] = useState<AdminLoginRecoveryRequest[]>();
  const [refresh, setRefresh] = useState(0);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    if (!token) return;
    let current = true;
    void listLoginRecoveryRequests(token).then(
      (data) => { if (current) setRequests(data); },
      (error: unknown) => {
        if (!current) return;
        setRequests(undefined);
        setProblem(error instanceof ApiError ? error.message : 'Chưa tải được danh sách yêu cầu.');
      },
    );
    return () => { current = false; };
  }, [token, refresh]);

  return (
    <section className="transfer-history admin-accounts">
      <header className="history-heading">
        <h1>Yêu cầu mở khóa đăng nhập</h1>
        <p className="page-description">Mở chi tiết để xem hồ sơ và tài khoản liên kết trước khi duyệt.</p>
      </header>
      <div>
        <button className="secondary-button" type="button" onClick={() => {
          setProblem('');
          setRequests(undefined);
          setRefresh((count) => count + 1);
        }}>Làm mới danh sách</button>
      </div>
      {problem && <RequestNotice tone="error">{problem}</RequestNotice>}
      {!requests && !problem && <PageState variant="loading" title="Đang tải yêu cầu" />}
      {requests?.length === 0 && <PageState variant="empty" title="Không có yêu cầu chờ duyệt" />}
      {!!requests?.length && (
        <div className="history-list admin-account-scroll">
          <table className="admin-account-table">
            <caption className="visually-hidden">Yêu cầu khôi phục đăng nhập đang chờ xử lý</caption>
            <thead>
              <tr><th>Mã yêu cầu</th><th>Email</th><th>Điện thoại</th><th>CCCD</th><th>Thời gian gửi</th><th>Thao tác</th></tr>
            </thead>
            <tbody>
              {requests.map((request) => (
                <tr key={request.id}>
                  <td><code>{request.id}</code></td>
                  <td>{request.email}</td>
                  <td>{request.phoneLastFour ? '•••• ' + request.phoneLastFour : '—'}</td>
                  <td>{request.identityLastFour ? '•••• ' + request.identityLastFour : '—'}</td>
                  <td><time dateTime={request.createdAt}>{new Date(request.createdAt).toLocaleString('vi-VN')}</time></td>
                  <td>
                    <Link className="history-detail-link" to={request.id}>Xem chi tiết
                      <span className="visually-hidden"> yêu cầu {request.id}</span>
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

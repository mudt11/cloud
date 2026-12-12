import { Link, Navigate, Outlet, Route, Routes, useSearchParams } from 'react-router';
import { AdminAccountsPage } from '../../features/accounts/AdminAccountsPage';
import { AdminAccountDetailPage } from '../../features/accounts/AdminAccountDetailPage';
import { AccountHomePage } from '../../features/accounts/AccountHomePage';
import { LoginPage } from '../../features/auth/LoginPage';
import { LoginRecoveryPage } from '../../features/auth/LoginRecoveryPage';
import { AdminLoginRecoveryPage } from '../../features/auth/AdminLoginRecoveryPage';
import { AdminLoginRecoveryDetailPage } from '../../features/auth/AdminLoginRecoveryDetailPage';
import { RegisterPage } from '../../features/auth/RegisterPage';
import { NotificationInboxProvider, notificationsPath } from '../../features/notifications/NotificationInboxProvider';
import { NotificationsPage } from '../../features/notifications/NotificationsPage';
import { TransactionReportPage } from '../../features/reports/TransactionReportPage';
import { settingsQueryKey } from '../../features/settings/SettingsPage';
import { TransferDetailPage } from '../../features/transfers/TransferDetailPage';
import { TransferHistoryPage } from '../../features/transfers/TransferHistoryPage';
import { TransferPage } from '../../features/transfers/TransferPage';
import type { UserRole } from '../../shared/api/contracts';
import { destinationForRole, useSession } from '../../shared/session/SessionProvider';
import { PageState } from '../../shared/ui/PageState';
import { PublicLayout } from '../layouts/PublicLayout';
import { WorkspaceLayout } from '../layouts/WorkspaceLayout';

function SignedOutOnly() {
  const { session } = useSession();
  return session ? <Navigate replace to={destinationForRole(session.user.role)} /> : <Outlet />;
}

function RequireRole({ role }: { role: UserRole }) {
  const { session } = useSession();
  if (!session) return <Navigate replace to="/dang-nhap" />;
  if (session.user.role === role) return <Outlet />;

  return (
    <main className="route-fallback">
      <h1>Không đủ quyền truy cập</h1>
      <PageState
        variant="error"
        title="Trang dành cho vai trò khác"
        description="Bạn có thể quay về khu vực dùng cho tài khoản hiện tại."
        action={
          <Link className="primary-link" to={destinationForRole(session.user.role)}>
            Về khu vực của bạn
          </Link>
        }
      />
    </main>
  );
}

function AdminHome() {
  const [params] = useSearchParams();
  return <Navigate replace to={{ pathname: '/quan-tri/tai-khoan', search: params.toString() }} />;
}

function SettingsRedirect({ home }: { home: string }) {
  const [search] = useSearchParams();
  const settings = new URLSearchParams({ [settingsQueryKey]: search.get('tab') ?? 'ho-so' });
  return <Navigate replace to={{ pathname: home, search: settings.toString() }} />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route index element={<Navigate replace to="/dang-nhap" />} />
        <Route element={<SignedOutOnly />}>
          <Route path="dang-nhap" element={<LoginPage />} />
          <Route path="dang-ky" element={<RegisterPage />} />
          <Route path="mo-khoa-dang-nhap" element={<LoginRecoveryPage />} />
          <Route path="quen-mat-khau" element={<LoginRecoveryPage purpose="password" />} />
        </Route>
        <Route
          path="*"
          element={
            <div className="identity-view">
              <PageState
                variant="error"
                title="Không tìm thấy trang"
                description="Đường dẫn bạn mở hiện không có trên MiniBank."
                action={<Link className="primary-link" to="/dang-nhap">Về trang đăng nhập</Link>}
              />
            </div>
          }
        />
      </Route>

      <Route element={<RequireRole role="CUSTOMER" />}>
        <Route element={<NotificationInboxProvider><WorkspaceLayout kind="customer" /></NotificationInboxProvider>}>
          <Route path="tong-quan" element={<AccountHomePage />} />
          <Route path="chuyen-tien" element={<TransferPage />} />
          <Route path="lich-su-giao-dich" element={<TransferHistoryPage />}>
            <Route path=":transferId" element={<TransferDetailPage />} />
          </Route>
          <Route path="bao-cao-giao-dich" element={<TransactionReportPage />} />
          <Route path={notificationsPath} element={<NotificationsPage />} />
          <Route path="cai-dat" element={<SettingsRedirect home="/tong-quan" />} />
          <Route path="ho-so" element={<SettingsRedirect home="/tong-quan" />} />
        </Route>
      </Route>

      <Route element={<RequireRole role="ADMIN" />}>
        <Route path="quan-tri" element={<NotificationInboxProvider><WorkspaceLayout kind="admin" /></NotificationInboxProvider>}>
          <Route index element={<AdminHome />} />
          <Route path="tai-khoan" element={<AdminAccountsPage />}>
            <Route path=":accountId" element={<AdminAccountDetailPage />} />
          </Route>
          <Route path="giao-dich" element={<TransferHistoryPage />}>
            <Route path=":transferId" element={<TransferDetailPage />} />
          </Route>
          <Route path="bao-cao" element={<TransactionReportPage />} />
          <Route path="khoi-phuc-dang-nhap" element={<AdminLoginRecoveryPage />} />
          <Route path="khoi-phuc-dang-nhap/:requestId" element={<AdminLoginRecoveryDetailPage />} />
          <Route path="thong-bao" element={<NotificationsPage />} />
          <Route path="cai-dat" element={<SettingsRedirect home="/quan-tri/tai-khoan" />} />
          <Route path="ho-so" element={<SettingsRedirect home="/quan-tri/tai-khoan" />} />
        </Route>
      </Route>
    </Routes>
  );
}

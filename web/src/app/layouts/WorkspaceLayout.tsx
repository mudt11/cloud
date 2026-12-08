import { ArrowRightLeft, Bell, ChartNoAxesColumn, History, Landmark, LayoutGrid, LogOut, Settings, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { adminNotificationsPath, notificationsPath, useNotificationInbox } from '../../features/notifications/NotificationInboxProvider';
import { readAppearancePreference } from '../../features/settings/AppearanceSettings';
import type { AppearancePreferences } from '../../features/settings/AppearanceSettings';
import { SettingsPage, settingsQueryKey } from '../../features/settings/SettingsPage';
import { useSession } from '../../shared/session/SessionProvider';

type WorkspaceKind = 'customer' | 'admin';

function NotificationBell({ showUnreadCount, to }: { showUnreadCount: boolean; to: string }) {
  const { unreadCount } = useNotificationInbox();
  const count = showUnreadCount ? unreadCount : undefined;
  const visibleCount = count && count > 99 ? '99+' : count;
  const label = count ? `Thông báo, ${count} chưa đọc` : 'Thông báo';

  return (
    <NavLink to={to} className="notification-bell" aria-label={label} title={label}>
      <Bell size={20} aria-hidden="true" />
      {!!count && <span className="notification-bell-count" aria-hidden="true">{visibleCount}</span>}
    </NavLink>
  );
}

export function WorkspaceLayout({ kind }: { kind: WorkspaceKind }) {
  const { session, signOut } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const preferenceKey = session && `minibank:settings:${session.user.id}:show-unread-count`;
  const appearanceKey = session && `minibank:settings:${session.user.id}:appearance`;
  const [appearance, setAppearance] = useState(() => readAppearancePreference(appearanceKey));
  const [showUnreadCount, setShowUnreadCount] = useState(() => {
    try {
      return !preferenceKey || localStorage.getItem(preferenceKey) !== 'false';
    } catch {
      return true;
    }
  });
  const isAdmin = kind === 'admin';
  const home = isAdmin ? '/quan-tri/tai-khoan' : '/tong-quan';
  const selectedTab = new URLSearchParams(location.search).get(settingsQueryKey);
  const workspaceTitle = isAdmin ? 'Không gian quản trị' : 'Ngân hàng cá nhân';
  const inboxPath = isAdmin ? adminNotificationsPath : notificationsPath;
  const WorkspaceIcon = isAdmin ? Landmark : LayoutGrid;

  function settingsLocation(tab: string | null) {
    const params = new URLSearchParams(location.search);
    if (tab === null) params.delete(settingsQueryKey);
    else params.set(settingsQueryKey, tab);

    return { pathname: location.pathname, search: params.toString(), hash: location.hash };
  }

  function closeSettings() {
    if (location.state?.openedSettings === true) navigate(-1);
    else navigate(settingsLocation(null), { replace: true, preventScrollReset: true, state: location.state });
  }

  const settingsLink = {
    to: settingsLocation('ho-so'),
    state: { ...location.state, openedSettings: true },
    preventScrollReset: true,
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': selectedTab !== null,
  };

  function saveUnreadCountPreference(show: boolean) {
    if (!preferenceKey) return false;

    try {
      localStorage.setItem(preferenceKey, String(show));
      setShowUnreadCount(show);
      return true;
    } catch {
      return false;
    }
  }

  function saveAppearance(value: AppearancePreferences) {
    if (!appearanceKey) return false;

    try {
      localStorage.setItem(appearanceKey, JSON.stringify(value));
      setAppearance(value);
      return true;
    } catch {
      return false;
    }
  }

  return (
    <div
      className="workspace"
      data-appearance-background={appearance.background}
      data-appearance-font={appearance.font}
      data-appearance-size={appearance.size}
    >
      <a className="skip-link" href="#main-content">Đến nội dung chính</a>
      <aside className="workspace-sidebar">
        <NavLink to={home} end className="brand-lockup">
          <span className="brand-mark"><Landmark size={22} aria-hidden="true" /></span>
          <span>MiniBank</span>
        </NavLink>
        <nav aria-label="Điều hướng chính" className="workspace-nav">
          <NavLink to={home} end={!isAdmin}>
            <WorkspaceIcon aria-hidden="true" size={19} />
            <span>{isAdmin ? 'Quản lý tài khoản' : 'Tổng quan'}</span>
          </NavLink>
          {!isAdmin && (
            <NavLink to="/chuyen-tien">
              <ArrowRightLeft aria-hidden="true" size={19} />
              <span>Chuyển tiền</span>
            </NavLink>
          )}
          <NavLink to={isAdmin ? '/quan-tri/giao-dich' : '/lich-su-giao-dich'}>
            <History aria-hidden="true" size={19} />
            <span>{isAdmin ? 'Quản lý giao dịch' : 'Lịch sử giao dịch'}</span>
          </NavLink>
          <NavLink to={isAdmin ? '/quan-tri/bao-cao' : '/bao-cao-giao-dich'}>
            <ChartNoAxesColumn aria-hidden="true" size={19} />
            <span>{isAdmin ? 'Báo cáo hệ thống' : 'Báo cáo giao dịch'}</span>
          </NavLink>
          <NavLink to={inboxPath}>
            <Bell aria-hidden="true" size={19} />
            <span>Thông báo</span>
          </NavLink>
          {isAdmin && (
            <NavLink to="/quan-tri/khoi-phuc-dang-nhap">
              <ShieldCheck aria-hidden="true" size={19} />
              <span>Yêu cầu mở khóa</span>
            </NavLink>
          )}
          <Link {...settingsLink}>
            <Settings aria-hidden="true" size={19} />
            <span>Cài đặt</span>
          </Link>
        </nav>
        <button type="button" className="workspace-signout" onClick={signOut}>
          <LogOut aria-hidden="true" size={18} />
          Đăng xuất
        </button>
      </aside>

      <div className="workspace-body">
        <header className="workspace-topbar">
          <p>{workspaceTitle}</p>
          <div className="workspace-topbar-actions">
            <span className="simulation-label">Môi trường mô phỏng</span>
            <NotificationBell to={inboxPath} showUnreadCount={showUnreadCount} />
            {session && (
              <Link {...settingsLink} className="workspace-identity">
                <span className="workspace-avatar" aria-hidden="true">
                  {session.user.avatarDataUrl ? <img src={session.user.avatarDataUrl} alt="" /> : Array.from(session.user.displayName)[0]?.toLocaleUpperCase('vi-VN')}
                </span>
                <span>
                  <strong>{session.user.displayName}</strong>
                  <small>{isAdmin ? 'Quản trị viên' : 'Khách hàng'}</small>
                </span>
              </Link>
            )}
          </div>
        </header>
        <main className="workspace-content" id="main-content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
      {selectedTab !== null && (
        <SettingsPage
          selectedTab={selectedTab}
          onSelectTab={(tab) => navigate(settingsLocation(tab), { replace: true, preventScrollReset: true, state: location.state })}
          onClose={closeSettings}
          showUnreadCount={showUnreadCount}
          saveUnreadCountPreference={saveUnreadCountPreference}
          appearance={appearance}
          saveAppearance={saveAppearance}
        />
      )}
    </div>
  );
}

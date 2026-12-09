import { IdCard, Palette, Settings, ShieldCheck, UserRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSession } from '../../shared/session/SessionProvider';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { ProfilePage } from '../auth/ProfilePage';
import { AppearanceSettings } from './AppearanceSettings';
import type { AppearancePreferences } from './AppearanceSettings';
import { ChangePassword } from './ChangePassword';
import { LockLogin } from './LockLogin';
import { TransferPinSettings } from './TransferPinSettings';

const tabs = [
  { id: 'ho-so', label: 'Hồ sơ cá nhân', icon: UserRound },
  { id: 'thong-tin', label: 'Thông tin', icon: IdCard },
  { id: 'bao-mat', label: 'Bảo mật & xác thực', icon: ShieldCheck },
  { id: 'he-thong', label: 'Hệ thống', icon: Settings },
  { id: 'giao-dien', label: 'Giao diện', icon: Palette },
] as const;

export const settingsQueryKey = 'cai-dat';

interface NotificationPreferences {
  showUnreadCount: boolean;
  saveUnreadCountPreference: (show: boolean) => boolean;
}

interface SettingsPageProps extends NotificationPreferences {
  selectedTab: string;
  onSelectTab: (tab: string) => void;
  onClose: () => void;
  appearance: AppearancePreferences;
  saveAppearance: (value: AppearancePreferences) => boolean;
}

function SecuritySettings() {
  const { session, signOut } = useSession();

  return (
    <div className="profile-content">
      <ChangePassword />
      {session?.user.role === 'CUSTOMER' && <TransferPinSettings />}
      {session?.user.role === 'CUSTOMER' && <LockLogin />}
      <section className="profile-card" aria-labelledby="session-settings-title">
        <h2 id="session-settings-title">Phiên đăng nhập hiện tại</h2>
        <div className="settings-row">
          <button className="secondary-button" type="button" onClick={signOut}>Đăng xuất</button>
        </div>
      </section>
    </div>
  );
}

function SystemSettings({ showUnreadCount, saveUnreadCountPreference }: NotificationPreferences) {
  const [saveError, setSaveError] = useState(false);

  return (
    <section className="profile-card settings-section" aria-labelledby="show-unread-title">
      <div className="settings-row">
        <div>
          <h3 id="show-unread-title">Hiển thị số thông báo chưa đọc</h3>
          <p id="show-unread-description">Hiện số lượng trên biểu tượng chuông ở đầu trang.</p>
        </div>
        <button
          className="settings-switch"
          type="button"
          role="switch"
          aria-checked={showUnreadCount}
          aria-labelledby="show-unread-title"
          aria-describedby="show-unread-description"
          onClick={() => setSaveError(!saveUnreadCountPreference(!showUnreadCount))}
        >
          <span aria-hidden="true" />
        </button>
      </div>
      {saveError && <RequestNotice tone="error">Không lưu được tùy chọn trên trình duyệt này.</RequestNotice>}
    </section>
  );
}

export function SettingsPage({ selectedTab, onSelectTab, onClose, appearance, saveAppearance, ...preferences }: SettingsPageProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const { session } = useSession();
  const isCustomer = session?.user.role === 'CUSTOMER';
  const availableTabs = isCustomer ? tabs : tabs.filter((tab) => tab.id !== 'he-thong');
  const activeTab = availableTabs.find((tab) => tab.id === selectedTab) ?? tabs[0];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    dialog.showModal();

    return () => {
      dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    panelRef.current?.scrollTo(0, 0);
  }, [activeTab.id]);

  return (
    <dialog
      ref={dialogRef}
      className="settings-dialog"
      aria-labelledby="settings-title"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
    >
      <button className="settings-close" type="button" aria-label="Đóng cài đặt" onClick={onClose} autoFocus>
        <X size={20} aria-hidden="true" />
      </button>
      <div className="settings-layout">
        <aside className="settings-sidebar">
          <h1 id="settings-title">Cài đặt</h1>
          <nav className="settings-tabs" aria-label="Các mục cài đặt">
            {availableTabs.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" aria-current={activeTab.id === id ? 'true' : undefined} onClick={() => onSelectTab(id)}>
                <Icon size={18} aria-hidden="true" />
                {label}
              </button>
            ))}
          </nav>
        </aside>
        <div ref={panelRef} className="settings-panel" role="region" aria-labelledby="settings-panel-title" tabIndex={0}>
          <h2 id="settings-panel-title" className="settings-panel-title">{activeTab.label}</h2>
          {(activeTab.id === 'ho-so' || activeTab.id === 'thong-tin') && (
            <ProfilePage section={activeTab.id} />
          )}
          {activeTab.id === 'bao-mat' && <SecuritySettings />}
          {activeTab.id === 'he-thong' && <SystemSettings {...preferences} />}
          {activeTab.id === 'giao-dien' && <AppearanceSettings preference={appearance} onSave={saveAppearance} />}
        </div>
      </div>
    </dialog>
  );
}

import { useRef } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronLeft, ChevronRight, LockKeyhole, LockKeyholeOpen } from 'lucide-react';
import { Link } from 'react-router';
import type { BankNotification } from '../../shared/api/contracts';
import { useSession } from '../../shared/session/SessionProvider';
import { formatVnd } from '../../shared/format/format-vnd';
import { PageState } from '../../shared/ui/PageState';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import { useNotificationInbox } from './NotificationInboxProvider';
import './notifications.css';

const dateTime = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
});
const count = new Intl.NumberFormat('vi-VN');

function NotificationItem({ item, historyPath, disabled, reading, onMarkRead }: {
  item: BankNotification;
  historyPath: string;
  disabled: boolean;
  reading: boolean;
  onMarkRead: (notification: BankNotification) => void;
}) {
  const statusNotice = item.type === 'ACCOUNT_STATUS_CHANGED';
  const incoming = !statusNotice && item.direction === 'INCOMING';
  const unread = item.readAt === null;
  const Icon = statusNotice
    ? item.accountStatus === 'FROZEN' ? LockKeyhole : LockKeyholeOpen
    : incoming ? ArrowDownLeft : ArrowUpRight;
  const title = statusNotice ? item.message : incoming ? 'Nhận tiền thành công' : 'Chuyển tiền thành công';
  const counterparty = statusNotice ? undefined : /tài khoản\s+([0-9]{10})$/iu.exec(item.message)?.[1]?.slice(-4);

  return (
    <li className={'notification-item' + (unread ? ' notification-item--unread' : '') + (statusNotice ? ' notification-item--account-status' : '')}>
      <span className={'notification-direction-icon' + (incoming ? ' notification-direction-icon--incoming' : '')}>
        <Icon size={20} aria-hidden="true" />
      </span>
      <div className="notification-item-main">
        <div className="notification-item-heading">
          <h3>{title}</h3>
          <span className={'notification-read-state' + (unread ? ' notification-read-state--unread' : '')}>
            {unread ? 'Chưa đọc' : 'Đã đọc'}
          </span>
        </div>
        {statusNotice && (
          <>
            <p className="notification-counterparty">
              Tài khoản <span aria-hidden="true">•••• {item.accountNumberLastFour}</span>
              <span className="visually-hidden">kết thúc bằng {item.accountNumberLastFour}</span>
            </p>
            <p className="notification-reason">Lý do: {item.reason}</p>
          </>
        )}
        {counterparty && (
          <p className="notification-counterparty">
            {incoming ? 'Từ tài khoản' : 'Đến tài khoản'}{' '}
            <span aria-hidden="true">•••• {counterparty}</span>
            <span className="visually-hidden">kết thúc bằng {counterparty}</span>
          </p>
        )}
        <time dateTime={item.createdAt}>{dateTime.format(new Date(item.createdAt))}</time>
      </div>
      {!statusNotice && (
        <p className={'notification-amount' + (incoming ? ' notification-amount--incoming' : '')}>
          {incoming ? '+' : '−'}{formatVnd(item.amount)}
        </p>
      )}
      {(!statusNotice || unread) && (
        <div className="notification-item-actions">
          {!statusNotice && (
            <Link className="notification-transfer-link" to={`${historyPath}/${encodeURIComponent(item.transferId)}`}>
              Xem chi tiết <span className="visually-hidden">giao dịch {item.transferId.slice(-8)}</span>
              <ChevronRight size={16} aria-hidden="true" />
            </Link>
          )}
          {unread && (
            <button type="button" className="secondary-button notification-mark" disabled={disabled} aria-busy={reading}
              onClick={() => onMarkRead(item)}>
              {reading ? 'Đang cập nhật…' : 'Đánh dấu đã đọc'}
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function NotificationsPage() {
  const { session } = useSession();
  const admin = session?.user.role === 'ADMIN';
  const historyPath = admin ? '/quan-tri/giao-dich' : '/lich-su-giao-dich';
  const { unreadCount, query, response, listError, readError, readingId, retrySeconds,
    showUnreadOnly, goToPage, refresh, markRead } = useNotificationInbox();
  const results = useRef<HTMLDivElement>(null);
  const controlsDisabled = Boolean(readingId) || retrySeconds > 0;
  const retryLabel = retrySeconds ? `Thử lại sau ${retrySeconds} giây` : 'Thử lại';
  const items = response?.data.items;
  const meta = response?.meta;
  const refillingPage = items?.length === 0 && !!meta?.totalItems;
  const showPagination = meta && items?.length && meta.totalPages > 1;

  function selectPage(page: number) {
    results.current?.focus();
    goToPage(page);
  }

  function markItem(notification: BankNotification) {
    results.current?.focus({ preventScroll: true });
    void markRead(notification);
  }

  const retryButton = (
    <button type="button" className="secondary-button" disabled={controlsDisabled} onClick={refresh}>
      {retryLabel}
    </button>
  );

  return (
    <section className="notifications-page">
      <header className="notifications-heading">
        <h1>Thông báo</h1>
        <p className="page-description">{admin ? 'Hộp thư của tài khoản quản trị đang đăng nhập.' : 'Cập nhật giao dịch và trạng thái tài khoản VND của bạn.'}</p>
      </header>

      <section className="notification-inbox" aria-labelledby="notification-inbox-heading">
        <header className="notification-inbox-heading">
          <h2 id="notification-inbox-heading">Hộp thông báo</h2>
          {unreadCount !== undefined && (
            <p className="notification-unread-count" role="status">{count.format(unreadCount)} chưa đọc</p>
          )}
        </header>
        <div className="notification-filters" role="group" aria-label="Lọc thông báo">
          <button type="button" className="notification-filter" aria-pressed={!query.unreadOnly}
            disabled={controlsDisabled} onClick={() => showUnreadOnly(false)}>Tất cả</button>
          <button type="button" className="notification-filter" aria-pressed={query.unreadOnly}
            disabled={controlsDisabled} onClick={() => showUnreadOnly(true)}>Chưa đọc</button>
        </div>

        {readError && <RequestNotice tone="error">{readError}</RequestNotice>}
        {retrySeconds > 0 && !listError && <p className="field-message" role="status">{retryLabel}.</p>}

        <div className="notification-results" role="region" aria-label="Kết quả thông báo" ref={results} tabIndex={-1}>
          {(!response || refillingPage) && !listError && <PageState variant="loading" title="Đang tải thông báo" />}
          {listError && (
            <PageState variant="error" title="Không tải được thông báo" description={listError} action={retryButton} />
          )}
          {items?.length === 0 && !refillingPage && !listError && (
            <PageState variant="empty" title={query.unreadOnly ? 'Bạn đã đọc hết thông báo' : 'Chưa có thông báo'}
              description={query.unreadOnly || admin ? undefined : 'Thông báo mới về giao dịch và trạng thái tài khoản sẽ xuất hiện tại đây.'}
              action={query.unreadOnly && (
                <button type="button" className="secondary-button" disabled={controlsDisabled} onClick={() => showUnreadOnly(false)}>
                  Xem tất cả
                </button>
              )} />
          )}
          {!!items?.length && (
            <ul className="notification-items" aria-label="Danh sách thông báo" role="list">
              {items.map((item) => (
                <NotificationItem key={item.id} item={item} historyPath={historyPath} disabled={controlsDisabled} reading={readingId === item.id}
                  onMarkRead={markItem} />
              ))}
            </ul>
          )}
          {Boolean(showPagination) && meta && (
            <nav className="notification-pagination" aria-label="Phân trang thông báo">
              <button type="button" className="secondary-button" aria-label="Trang trước"
                disabled={controlsDisabled || meta.page <= 1} onClick={() => selectPage(meta.page - 1)}>
                <ChevronLeft size={18} aria-hidden="true" />
              </button>
              <span>Trang {count.format(meta.page)} / {count.format(meta.totalPages)}</span>
              <button type="button" className="secondary-button" aria-label="Trang sau"
                disabled={controlsDisabled || meta.page >= meta.totalPages} onClick={() => selectPage(meta.page + 1)}>
                <ChevronRight size={18} aria-hidden="true" />
              </button>
            </nav>
          )}
        </div>
      </section>
    </section>
  );
}

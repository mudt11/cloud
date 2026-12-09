import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError } from '../../shared/api/client';
import type { Transfer } from '../../shared/api/contracts';
import { useRetryAfter } from '../../shared/api/useRetryAfter';
import { formatVnd } from '../../shared/format/format-vnd';
import { useSession } from '../../shared/session/SessionProvider';
import { PageState } from '../../shared/ui/PageState';
import { getTransfer, lookUpRecipient } from './transfer-api';
import { MaskedAccountNumber, TransferDateTime, TransferStatusBadge } from './TransferHistoryPage';

type DetailError = { kind: 'error'; title: string; message?: string; retryable: boolean };
type DetailView = { kind: 'loading' } | { kind: 'ready'; transfer: Transfer } | DetailError;

function detailError(error: unknown): DetailError {
  if (error instanceof ApiError && error.status === 400 && error.code === 'VALIDATION_ERROR') {
    return { kind: 'error', title: 'Mã giao dịch không hợp lệ', retryable: false };
  }
  if (error instanceof ApiError && error.status === 404) {
    return { kind: 'error', title: 'Không tìm thấy giao dịch', retryable: false };
  }
  return {
    kind: 'error',
    title: 'Không tải được chi tiết giao dịch',
    message: error instanceof ApiError ? error.message : 'Vui lòng kiểm tra kết nối rồi thử lại.',
    retryable: !(error instanceof ApiError) || error.status === 429 || error.status >= 500,
  };
}

function BackToHistory() {
  const { session } = useSession();
  return <Link className="secondary-button transfer-detail-back" to="..">{session?.user.role === 'ADMIN' ? 'Quay lại danh sách giao dịch' : 'Quay lại lịch sử'}</Link>;
}

function TransferDetailCard({ transfer, recipientName, onRefresh, retrySeconds }: {
  transfer: Transfer;
  recipientName?: string | null;
  onRefresh: () => void;
  retrySeconds: number;
}) {
  const { session } = useSession();
  const recipientLabel = recipientName === undefined ? 'Đang tra cứu…' : recipientName ?? 'Chưa tra cứu được';

  return (
    <div className="transfer-card transfer-detail-card">
      <div className="transfer-detail-summary" role="status">
        <TransferStatusBadge status={transfer.status} />
        <p className="transfer-detail-total">{formatVnd(transfer.amount)}</p>
        <p className="page-description">Chuyển tiền nội bộ</p>
      </div>

      <dl className="transfer-details">
        <div><dt>Mã giao dịch</dt><dd className="transfer-reference">{transfer.id}</dd></div>
        <div><dt>Tài khoản gửi</dt><dd><MaskedAccountNumber number={transfer.fromAccountNumber} /></dd></div>
        <div><dt>Tài khoản nhận</dt><dd><MaskedAccountNumber number={transfer.toAccountNumber} /></dd></div>
        {session?.user.role !== 'ADMIN' && <div><dt>Tên người nhận</dt><dd><span role="status">{recipientLabel}</span></dd></div>}
        <div><dt>Nội dung</dt><dd>{transfer.description || '—'}</dd></div>
        <div><dt>Thời gian tạo</dt><dd><TransferDateTime value={transfer.createdAt} /></dd></div>
        <div>
          <dt>Thời gian ghi tiền</dt>
          <dd>{transfer.committedAt ? <TransferDateTime value={transfer.committedAt} /> : 'Chưa ghi tiền'}</dd>
        </div>
      </dl>

      <div className="transfer-actions transfer-detail-actions">
        <BackToHistory />
        {transfer.status === 'PENDING' && (
          <button type="button" className="primary-link" onClick={onRefresh} disabled={retrySeconds > 0}>
            Kiểm tra trạng thái
          </button>
        )}
      </div>
    </div>
  );
}

function TransferDetail({ transferId, accessToken }: { transferId: string; accessToken: string }) {
  const [view, setView] = useState<DetailView>({ kind: 'loading' });
  const [recipient, setRecipient] = useState<{ number: string; name: string | null }>();
  const [attempt, setAttempt] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const retry = useRetryAfter();
  const { session } = useSession();
  const admin = session?.user.role === 'ADMIN';
  const recipientNumber = !admin && view.kind === 'ready' ? view.transfer.toAccountNumber : undefined;
  const currentRecipient = recipient?.number === recipientNumber ? recipient : undefined;
  const rememberRetry = useEffectEvent((error: ApiError) => {
    if (error.retryAfterSeconds) retry.start(error.retryAfterSeconds);
  });

  useEffect(() => { headingRef.current?.focus(); }, []);

  useEffect(() => {
    let active = true;
    getTransfer(accessToken, transferId).then(
      (transfer) => { if (active) setView({ kind: 'ready', transfer }); },
      (error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError) rememberRetry(error);
        setView(detailError(error));
      },
    );
    return () => { active = false; };
  }, [accessToken, transferId, attempt]);

  useEffect(() => {
    if (!recipientNumber || currentRecipient) return;
    let active = true;

    lookUpRecipient(accessToken, recipientNumber).then(
      ({ accountNumber, accountName }) => {
        if (!active) return;
        const matchesAccount = accountNumber === recipientNumber && typeof accountName === 'string';
        const name = matchesAccount ? accountName.trim() || null : null;
        setRecipient({ number: recipientNumber, name });
      },
      () => {
        if (active) setRecipient({ number: recipientNumber, name: null });
      },
    );

    return () => { active = false; };
  }, [accessToken, recipientNumber, currentRecipient]);

  function reload() {
    if (retry.seconds) return;
    setView({ kind: 'loading' });
    setAttempt((current) => current + 1);
  }

  return (
    <section className="transfer-detail-page">
      <header>
        <h1 ref={headingRef} tabIndex={-1}>Chi tiết giao dịch</h1>
        <nav className="transfer-detail-breadcrumb" aria-label="Đường dẫn">
          <Link to="..">{admin ? 'Quản lý giao dịch' : 'Lịch sử giao dịch'}</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Chi tiết</span>
        </nav>
      </header>

      {view.kind === 'loading' && <PageState variant="loading" title="Đang tải chi tiết giao dịch" />}
      {view.kind === 'error' && (
        <PageState variant="error" title={view.title} description={view.message} action={
          view.retryable ? (
            <button type="button" className="secondary-button" onClick={reload} disabled={retry.seconds > 0}>
              {retry.seconds ? `Thử lại sau ${retry.seconds} giây` : 'Thử lại'}
            </button>
          ) : <BackToHistory />
        } />
      )}
      {view.kind === 'ready' && (
        <TransferDetailCard
          transfer={view.transfer}
          recipientName={currentRecipient?.name}
          onRefresh={reload}
          retrySeconds={retry.seconds}
        />
      )}
    </section>
  );
}

export function TransferDetailPage() {
  const { transferId } = useParams();
  const { session } = useSession();
  if (!transferId || !session) return null;
  return <TransferDetail key={transferId} transferId={transferId} accessToken={session.accessToken} />;
}

import { useEffect, useEffectEvent, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { ApiError } from '../../shared/api/client';
import type { Transfer } from '../../shared/api/contracts';
import { useRetryAfter } from '../../shared/api/useRetryAfter';
import { formatVnd } from '../../shared/format/format-vnd';
import { PageState } from '../../shared/ui/PageState';
import { MaskedAccountNumber, TransferDateTime, TransferStatusBadge } from '../transfers/TransferHistoryPage';
import { listTransfers } from '../transfers/transfer-api';
import './recent-transfers.css';

type RecentView =
  | { kind: 'loading' }
  | { kind: 'ready'; items: Transfer[] }
  | { kind: 'error'; message: string };

export function RecentTransfers({ accessToken, accountId }: { accessToken: string; accountId: string }) {
  const [view, setView] = useState<RecentView>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const retry = useRetryAfter();
  const rememberRateLimit = useEffectEvent((error: ApiError) => {
    if (error.retryAfterSeconds) retry.start(error.retryAfterSeconds);
  });

  useEffect(() => {
    let active = true;
    listTransfers(accessToken, { accountId, page: 1, pageSize: 5 }).then(
      ({ data }) => { if (active) setView({ kind: 'ready', items: data.items }); },
      (error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError) rememberRateLimit(error);
        setView({ kind: 'error', message: error instanceof ApiError ? error.message : 'Vui lòng kiểm tra kết nối rồi thử lại.' });
      },
    );
    return () => { active = false; };
  }, [accessToken, accountId, attempt]);

  return (
    <section className="recent-transfers" aria-labelledby="recent-transfers-heading">
      <header>
        <h2 id="recent-transfers-heading">Giao dịch gần đây</h2>
        <Link className="recent-transfers-all" to="/lich-su-giao-dich">
          Xem tất cả <ChevronRight aria-hidden="true" size={16} />
        </Link>
      </header>
      {view.kind === 'loading' && <PageState variant="loading" title="Đang tải giao dịch gần đây" />}
      {view.kind === 'error' && (
        <PageState variant="error" title="Không tải được giao dịch gần đây" description={view.message}
          action={<button className="secondary-button" type="button" disabled={retry.seconds > 0} onClick={() => {
            setView({ kind: 'loading' });
            setAttempt((previous) => previous + 1);
          }}>
            {retry.seconds ? `Thử lại sau ${retry.seconds} giây` : 'Thử lại'}
          </button>} />
      )}
      {view.kind === 'ready' && view.items.length === 0 && <PageState variant="empty" title="Chưa có giao dịch" />}
      {view.kind === 'ready' && view.items.length > 0 && (
        <ul className="recent-transfer-list">
          {view.items.map((transfer) => {
            const outgoing = transfer.fromAccountId === accountId;
            const counterparty = outgoing ? transfer.toAccountNumber : transfer.fromAccountNumber;
            const posted = transfer.status === 'SUCCEEDED';
            const sign = posted ? (outgoing ? '−' : '+') : '';
            return (
              <li key={transfer.id}>
                <Link className="recent-transfer" to={`/lich-su-giao-dich/${encodeURIComponent(transfer.id)}`}>
                  <span className="recent-transfer-party">
                    <strong>{outgoing ? 'Tiền ra' : 'Tiền vào'}</strong>
                    <MaskedAccountNumber number={counterparty} />
                  </span>
                  <TransferDateTime value={transfer.createdAt} />
                  <TransferStatusBadge status={transfer.status} />
                  <strong className={posted && !outgoing ? 'history-amount--credit' : undefined}>
                    {sign}{formatVnd(transfer.amount)}
                  </strong>
                  <ChevronRight aria-hidden="true" size={18} />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

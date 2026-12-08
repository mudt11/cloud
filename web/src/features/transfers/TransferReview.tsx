import { formatVnd } from '../../shared/format/format-vnd';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import type { TransferReview } from './transfer-intent';

interface TransferReviewProps {
  data: TransferReview;
  error?: string;
  retrySeconds: number;
  onEdit: () => void;
  onConfirm: () => void;
}

export function TransferReviewPanel({ data, error, retrySeconds, onEdit, onConfirm }: TransferReviewProps) {
  return (
    <section className="transfer-card transfer-review">
      <div className="transfer-card-heading">
        <h2>Kiểm tra thông tin</h2>
        <p>Kiểm tra người nhận, số tiền và nội dung trước khi xác nhận.</p>
      </div>

      <dl className="transfer-details">
        <div><dt>Tài khoản nguồn</dt><dd>{data.source.accountName} · {data.source.accountNumber}</dd></div>
        <div><dt>Người nhận</dt><dd>{data.recipient.accountName}</dd></div>
        <div><dt>Số tài khoản nhận</dt><dd>{data.recipient.accountNumber}</dd></div>
        {data.body.description && <div><dt>Nội dung</dt><dd>{data.body.description}</dd></div>}
        <div><dt>Phí giao dịch</dt><dd>{formatVnd('0')}</dd></div>
        <div className="transfer-amount-row"><dt>Số tiền chuyển</dt><dd>{formatVnd(data.body.amount)}</dd></div>
      </dl>

      {error && <RequestNotice tone="error">{error}</RequestNotice>}

      <div className="transfer-actions">
        <button className="secondary-button" type="button" onClick={onEdit}>Quay lại</button>
        <button className="primary-link" type="button" onClick={onConfirm} disabled={retrySeconds > 0}>
          {retrySeconds ? 'Thử lại sau ' + retrySeconds + ' giây' : 'Xác nhận chuyển tiền'}
        </button>
      </div>
    </section>
  );
}

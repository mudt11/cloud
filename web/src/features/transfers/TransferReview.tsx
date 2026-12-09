import { formatVnd } from '../../shared/format/format-vnd';
import { useState } from 'react';
import { Link } from 'react-router';
import { SmartPinInput } from '../../shared/ui/SmartPinInput';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import type { TransferReview } from './transfer-intent';

interface TransferReviewProps {
  data: TransferReview;
  error?: string;
  retrySeconds: number;
  onEdit: () => void;
  onConfirm: (pin: string) => void;
  sending?: boolean;
  canEdit?: boolean;
}

export function TransferReviewPanel({ data, error, retrySeconds, onEdit, onConfirm, sending, canEdit = true }: TransferReviewProps) {
  const [pin, setPin] = useState('');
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

      <form className="profile-form" aria-busy={sending} onSubmit={(event) => {
        event.preventDefault();
        if (sending || retrySeconds || !/^[0-9]{6}$/.test(pin)) return;
        onConfirm(pin);
        setPin('');
      }}>
        <SmartPinInput label="PIN chuyển tiền" name="transferPin" readOnly={sending}
          value={pin} onChange={setPin} />
        <p className="field-message">Nhập 6 số. Sai 5 lần liên tiếp sẽ khóa chuyển tiền.</p>
        <Link to="/tong-quan?cai-dat=bao-mat">Thiết lập hoặc khôi phục PIN</Link>
        <div className="transfer-actions">
          {canEdit && <button className="secondary-button" type="button" onClick={onEdit} disabled={sending}>Quay lại</button>}
          <button className="primary-link" type="submit" disabled={sending || retrySeconds > 0 || pin.length !== 6}>
            {sending ? 'Đang xác thực…' : retrySeconds ? 'Thử lại sau ' + retrySeconds + ' giây' : 'Xác nhận chuyển tiền'}
          </button>
        </div>
      </form>
    </section>
  );
}

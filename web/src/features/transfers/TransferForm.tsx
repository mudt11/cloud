import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import type { ChangeEvent, ClipboardEvent, FormEvent } from 'react';
import { CircleCheck, Landmark } from 'lucide-react';
import { ApiError } from '../../shared/api/client';
import type { Account, RecipientLookup } from '../../shared/api/contracts';
import { useRetryAfter } from '../../shared/api/useRetryAfter';
import { formatVnd } from '../../shared/format/format-vnd';
import { FormField } from '../../shared/ui/FormField';
import { RequestNotice } from '../../shared/ui/RequestNotice';
import type { SavedRecipient } from './saved-recipients';
import { lookUpRecipient } from './transfer-api';
import type { TransferReview } from './transfer-intent';
import {
  accountNumberPattern,
  amountExceedsBalance,
  defaultTransferDescription,
  digitsFromPastedAmount,
  editTransferAmount,
  formatTransferAmountInput,
  normalizeTransferAmount,
  normalizeTransferDescription,
} from './transfer-validation';

interface TransferFormProps {
  source: Account;
  senderName: string;
  accessToken: string;
  previous?: TransferReview;
  savedRecipients: readonly SavedRecipient[];
  onReview: (data: TransferReview) => void;
}

type LookupResult =
  | { kind: 'verified'; recipient: RecipientLookup }
  | { kind: 'not-found' }
  | { kind: 'error'; message: string };

const lookupDelayMs = 250;

export function TransferForm({ source, senderName, accessToken, previous, savedRecipients, onReview }: TransferFormProps) {
  const descriptionId = useId();
  const savedRecipientId = useId();
  const [number, setNumber] = useState(previous?.body.toAccountNumber ?? '');
  const [amount, setAmount] = useState(previous?.body.amount ?? '');
  const [description, setDescription] = useState(() => previous?.body.description ?? defaultTransferDescription(senderName));
  const [lookup, setLookup] = useState<LookupResult | undefined>(() => {
    if (previous && previous.recipient.accountNumber === previous.body.toAccountNumber) {
      return { kind: 'verified', recipient: previous.recipient };
    }
    return undefined;
  });
  const [amountError, setAmountError] = useState('');
  const [descriptionError, setDescriptionError] = useState('');
  const lookupVersion = useRef(0);
  const retry = useRetryAfter();
  const rateLimited = retry.seconds > 0;
  const validNumber = accountNumberPattern.test(number);
  const ownAccount = validNumber && number === source.accountNumber;
  const canLookUp = validNumber && !ownAccount;
  const recipient = canLookUp && lookup?.kind === 'verified' && lookup.recipient.accountNumber === number
    ? lookup.recipient
    : undefined;
  const lookingUp = canLookUp && !lookup && !rateLimited;
  const selectableRecipients = savedRecipients.filter((saved) => saved.accountNumber !== source.accountNumber);
  const selectedRecipient = selectableRecipients.some((saved) => saved.accountNumber === number) ? number : '';

  let numberError = '';
  if (ownAccount) numberError = 'Chọn tài khoản nhận khác tài khoản nguồn.';
  else if (!validNumber && number.length >= 10) numberError = 'Nhập đúng 10 chữ số của tài khoản nhận.';
  else if (lookup?.kind === 'not-found') numberError = 'Không tìm thấy số tài khoản này.';

  const descriptionLength = Array.from(normalizeTransferDescription(description)).length;
  const balanceWarning = amountExceedsBalance(amount, source.balance)
    ? 'Số tiền vượt số dư hiện có (' + formatVnd(source.balance) + ').'
    : '';

  const rememberRetry = useEffectEvent((error: ApiError) => {
    if (error.retryAfterSeconds) retry.start(error.retryAfterSeconds);
  });

  useEffect(() => {
    if (!lookingUp) return;
    const version = lookupVersion.current;
    let active = true;
    const isCurrent = () => active && version === lookupVersion.current;

    async function verifyRecipient() {
      if (!isCurrent()) return;
      try {
        const result = await lookUpRecipient(accessToken, number);
        if (!isCurrent()) return;

        if (result.accountNumber !== number || typeof result.accountName !== 'string' || !result.accountName.trim()) {
          setLookup({ kind: 'error', message: 'MiniBank chưa xác minh được tên người nhận.' });
          return;
        }
        setLookup({ kind: 'verified', recipient: result });
      } catch (error) {
        if (!isCurrent()) return;

        if (error instanceof ApiError && error.code === 'RECIPIENT_NOT_FOUND') {
          setLookup({ kind: 'not-found' });
          return;
        }
        if (error instanceof ApiError) rememberRetry(error);
        const message = error instanceof ApiError ? error.message : 'Không xác minh được người nhận.';
        setLookup({ kind: 'error', message });
      }
    }

    const timer = window.setTimeout(() => { void verifyRecipient(); }, lookupDelayMs);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [accessToken, lookingUp, number]);

  function updateAmount(input: HTMLInputElement, value: string, caret: number, inputType?: string) {
    const next = editTransferAmount(amount, value, caret, inputType);
    if (!next) {
      setAmountError('Nhập số tiền nguyên VND, ví dụ 100.000.');
      return;
    }

    setAmount(next.amount);
    setAmountError('');
    window.requestAnimationFrame(() => {
      if (document.activeElement === input && input.value === next.display) {
        input.setSelectionRange(next.caret, next.caret);
      }
    });
  }

  function changeAmount(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    updateAmount(input, input.value, input.selectionStart ?? input.value.length, (event.nativeEvent as InputEvent).inputType);
  }

  function pasteAmount(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();
    const pasted = digitsFromPastedAmount(event.clipboardData.getData('text/plain'));
    if (!pasted) {
      setAmountError('Nhập số tiền nguyên VND, ví dụ 100.000.');
      return;
    }

    const input = event.currentTarget;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const value = input.value.slice(0, start) + pasted + input.value.slice(end);
    updateAmount(input, value, start + pasted.length);
  }

  function changeNumber(value: string) {
    if (value === number) return;
    lookupVersion.current += 1;
    setNumber(value);
    setLookup(undefined);
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!recipient || balanceWarning || amountError) return;

    const normalizedAmount = normalizeTransferAmount(amount);
    const normalizedDescription = normalizeTransferDescription(description);
    setAmountError(normalizedAmount ? '' : 'Nhập số tiền nguyên từ 1 đến 1.000.000.000 VND.');
    setDescriptionError(descriptionLength > 140 ? 'Nội dung tối đa 140 ký tự.' : '');

    if (!normalizedAmount || descriptionLength > 140) return;

    onReview({
      source,
      recipient,
      body: {
        fromAccountId: source.id,
        toAccountNumber: recipient.accountNumber,
        amount: normalizedAmount,
        description: normalizedDescription,
      },
    });
  }

  return (
    <section className="transfer-card">
      <div className="transfer-source">
        <span className="transfer-source-icon"><Landmark aria-hidden="true" size={20} /></span>
        <div>
          <span className="transfer-muted">Tài khoản nguồn</span>
          <strong>{source.accountName}</strong>
          <span className="transfer-muted">{source.accountNumber}</span>
        </div>
        <div className="transfer-source-balance">
          <span className="transfer-muted">Số dư hiện tại</span>
          <strong>{formatVnd(source.balance)}</strong>
        </div>
      </div>

      <form className="transfer-form" onSubmit={review} noValidate>
        {selectableRecipients.length > 0 && (
          <div className="form-field transfer-saved-recipients">
            <label htmlFor={savedRecipientId}>Người nhận đã lưu</label>
            <select
              id={savedRecipientId}
              className="form-input"
              value={selectedRecipient}
              onChange={(event) => changeNumber(event.currentTarget.value)}
            >
              <option value="">Chọn người nhận</option>
              {selectableRecipients.map(({ accountNumber, accountName }) => (
                <option key={accountNumber} value={accountNumber}>{accountName} · {accountNumber}</option>
              ))}
            </select>
          </div>
        )}
        <FormField
          label="Số tài khoản nhận"
          name="toAccountNumber"
          inputMode="numeric"
          autoComplete="off"
          value={number}
          error={numberError}
          placeholder="Nhập 10 chữ số"
          required
          aria-busy={lookingUp || undefined}
          onChange={(event) => changeNumber(event.currentTarget.value)}
        />

        {lookingUp && <p className="field-message" role="status">Đang tra cứu người nhận…</p>}
        {canLookUp && !lookup && rateLimited && (
          <p className="field-message" role="status">Sẽ tra cứu lại sau {retry.seconds} giây.</p>
        )}
        {lookup?.kind === 'error' && (
          <div className="transfer-lookup-error">
            <RequestNotice tone="error">{lookup.message}</RequestNotice>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setLookup(undefined)}
              disabled={rateLimited}
            >
              {rateLimited ? `Thử lại sau ${retry.seconds} giây` : 'Thử lại tra cứu'}
            </button>
          </div>
        )}
        {recipient && (
          <div className="recipient-verified" role="status">
            <CircleCheck aria-hidden="true" size={19} />
            <span>Đã xác minh: <strong>{recipient.accountName}</strong></span>
          </div>
        )}

        <FormField
          label="Số tiền chuyển (VND)"
          name="amount"
          inputMode="numeric"
          autoComplete="off"
          value={formatTransferAmountInput(amount)}
          error={balanceWarning || amountError}
          placeholder="Ví dụ: 100.000"
          required
          onChange={changeAmount}
          onPaste={pasteAmount}
        />
        <span className="visually-hidden" role="status">{balanceWarning}</span>

        <div className="form-field">
          <label htmlFor={descriptionId}>Nội dung chuyển tiền <span className="transfer-muted">(tùy chọn)</span></label>
          <textarea
            id={descriptionId}
            name="description"
            rows={3}
            className="form-input transfer-description"
            value={description}
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={descriptionId + '-detail'}
            placeholder="Nhập nội dung"
            onChange={(event) => {
              setDescription(event.target.value);
              setDescriptionError('');
            }}
          />
          <p id={descriptionId + '-detail'} className={descriptionError ? 'field-message field-message--error' : 'field-message'}>
            {descriptionError || descriptionLength + '/140 ký tự'}
          </p>
        </div>

        <button
          type="submit"
          className="primary-link transfer-primary"
          disabled={!recipient || Boolean(balanceWarning || amountError)}
        >
          Tiếp tục
        </button>
      </form>
    </section>
  );
}

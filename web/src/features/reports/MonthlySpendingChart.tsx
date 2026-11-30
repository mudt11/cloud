import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { ApiError } from '../../shared/api/client';
import type { ReportSummaryQuery } from '../../shared/api/contracts';
import { useRetryAfter } from '../../shared/api/useRetryAfter';
import { formatVnd } from '../../shared/format/format-vnd';
import { FormField } from '../../shared/ui/FormField';
import { PageState } from '../../shared/ui/PageState';
import { getReportSummary } from './report-api';

type SpendingPeriod = Pick<ReportSummaryQuery, 'fromDate' | 'toDate'>;
type SpendingBucket = SpendingPeriod & {
  incoming: bigint;
  outgoing: bigint;
  outgoingCount: number;
  transactionCount: number;
};
type CashFlowPoint = SpendingBucket & { net: bigint };

interface MonthlySpendingChartProps {
  accessToken: string;
  accountId: string;
  today: string;
}

type SpendingResult = { kind: 'ready'; buckets: SpendingBucket[] } | { kind: 'error'; message: string };

const countFormatter = new Intl.NumberFormat('vi-VN');
const compactAmount = new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 2 });

function monthlySpendingPeriods(month: string, today: string): SpendingPeriod[] {
  const currentMonth = today.slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < '0100-01' || month > currentMonth) return [];

  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5));
  const lastDay = month === currentMonth ? Number(today.slice(8)) : new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const periods: SpendingPeriod[] = [];
  for (let day = 1; day <= lastDay; day += 7) {
    const from = String(day).padStart(2, '0');
    const to = String(Math.min(day + 6, lastDay)).padStart(2, '0');
    periods.push({ fromDate: `${month}-${from}`, toDate: `${month}-${to}` });
  }
  return periods;
}

function dayRange({ fromDate, toDate }: SpendingPeriod) {
  const start = fromDate.slice(8);
  const end = toDate.slice(8);
  return start === end ? start : `${start}–${end}`;
}

function formatNetAmount(amount: bigint) {
  const value = formatVnd(amount.toString());
  return amount > 0n ? `+${value}` : value;
}

function CashFlowPlot({ points, selected, onSelect }: {
  points: CashFlowPoint[];
  selected: CashFlowPoint;
  onSelect: (date: string) => void;
}) {
  const peakOutgoing = points.reduce((peak, point) => point.outgoing > peak ? point.outgoing : peak, 0n);
  const barTops = points.map(({ outgoing }) => (
    peakOutgoing === 0n ? 100 : Number((peakOutgoing - outgoing) * 10_000n / peakOutgoing) / 100
  ));
  const linePoints = barTops.map((top, index) => `${index * 100 + 50},${top}`).join(' ');

  return (
    <>
      <div className="report-flow-legend">
        <span><i className="report-flow-key-bar" aria-hidden="true" />Tiền chuyển ra</span>
        <span><i className="report-flow-key-line" aria-hidden="true" />Xu hướng tiền chuyển ra</span>
      </div>
      <div className="report-flow-plot">
        <div className="report-flow-axis" aria-hidden="true">
          <span className="report-flow-unit">VND</span>
          {peakOutgoing > 0n && (
            <span className="report-flow-tick" style={{ top: 0 }}>
              {(peakOutgoing >= 1_000_000n ? compactAmount : countFormatter).format(peakOutgoing)}
            </span>
          )}
          <span className="report-flow-tick" style={{ top: '100%' }}>0</span>
        </div>
        <div className="report-flow-graph">
          <ul className="report-flow-buckets" aria-label="Tiền chuyển ra theo khoảng ngày" role="list">
            {points.map((point, index) => {
              const days = dayRange(point);
              const style = { '--report-flow-point-top': `${barTops[index]}%` } as CSSProperties;

              return (
                <li key={point.fromDate}>
                  <button type="button" className="report-flow-period" style={style}
                    aria-label={`${days}: tiền ra ${formatVnd(point.outgoing.toString())}`}
                    aria-pressed={selected === point} onClick={() => onSelect(point.fromDate)}>
                    <span className="report-flow-slot" aria-hidden="true">
                      {point.outgoing > 0n && <span className="report-flow-fill" />}
                      <span className="report-flow-dot" />
                    </span>
                    <span className="report-flow-range">{days}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <svg className="report-flow-lines" viewBox={`0 0 ${points.length * 100} 100`}
            preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <line className="report-flow-zero" x1="0" x2={points.length * 100} y1="100" y2="100"
              vectorEffect="non-scaling-stroke" />
            {points.length > 1 && <polyline className="report-flow-trend-line" points={linePoints} vectorEffect="non-scaling-stroke" />}
          </svg>
        </div>
      </div>
    </>
  );
}

function SpendingChart({ buckets, selectedDate, onSelect }: {
  buckets: SpendingBucket[];
  selectedDate?: string;
  onSelect: (date: string) => void;
}) {
  const total = buckets.reduce((sum, bucket) => sum + bucket.outgoing, 0n);
  const totalOutgoingCount = buckets.reduce((sum, bucket) => sum + bucket.outgoingCount, 0);
  const hasActivity = buckets.some((bucket) => bucket.transactionCount > 0);
  const points = buckets.map((bucket) => ({ ...bucket, net: bucket.incoming - bucket.outgoing }));
  const mostActive = points.reduce((highest, point) => (
    point.incoming + point.outgoing > highest.incoming + highest.outgoing ? point : highest
  ));
  const selected = points.find((point) => point.fromDate === selectedDate) ?? mostActive;

  return (
    <>
      <div className="report-chart-total" role="status">
        <span>Tiền chuyển ra</span>
        <strong>{formatVnd(total.toString())}</strong>
        <span>{countFormatter.format(totalOutgoingCount)} giao dịch</span>
      </div>

      {hasActivity ? (
        <>
          <CashFlowPlot points={points} selected={selected} onSelect={onSelect} />
          <div className="report-chart-selection" role="status">
            <div className="report-flow-selection-heading">
              <strong>{dayRange(selected)}/{selected.toDate.slice(5, 7)}</strong>
              <span>{countFormatter.format(selected.transactionCount)} giao dịch</span>
            </div>
            <dl className="report-flow-breakdown">
              <div><dt>Tiền vào</dt><dd>{formatVnd(selected.incoming.toString())}</dd></div>
              <div><dt>Tiền ra</dt><dd>{formatVnd(selected.outgoing.toString())}</dd></div>
              <div><dt>Dòng tiền ròng</dt><dd>{formatNetAmount(selected.net)}</dd></div>
            </dl>
          </div>
        </>
      ) : (
        <PageState variant="empty" title="Chưa có dòng tiền trong tháng đã chọn"
          description="Biểu đồ tổng hợp các giao dịch đã ghi tiền." />
      )}
    </>
  );
}

export function MonthlySpendingChart({ accessToken, accountId, today }: MonthlySpendingChartProps) {
  const currentMonth = today.slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
  const [attempt, setAttempt] = useState(0);
  const [selectedDate, setSelectedDate] = useState<string>();
  const [result, setResult] = useState<{ periods: SpendingPeriod[]; attempt: number; view: SpendingResult }>();
  const retry = useRetryAfter();
  const periods = useMemo(() => monthlySpendingPeriods(month, today), [month, today]);
  const view = result?.periods === periods && result.attempt === attempt ? result.view : undefined;

  const rememberRetry = useEffectEvent((error: ApiError) => {
    if (error.retryAfterSeconds) retry.start(error.retryAfterSeconds);
  });

  useEffect(() => {
    if (periods.length === 0) return;
    let active = true;
    const requests = periods.map(async (period): Promise<SpendingBucket> => {
      const summary = await getReportSummary(accessToken, { ...period, scope: 'ACCOUNT', accountId });
      if (summary.scope !== 'ACCOUNT' || summary.accountId !== accountId) {
        throw new Error('Phạm vi dữ liệu chi tiêu không khớp với tài khoản.');
      }
      return {
        ...period,
        incoming: BigInt(summary.totalIncoming),
        outgoing: BigInt(summary.totalOutgoing),
        outgoingCount: summary.outgoingCount,
        transactionCount: summary.transactionCount,
      };
    });

    Promise.all(requests).then(
      (buckets) => { if (active) setResult({ periods, attempt, view: { kind: 'ready', buckets } }); },
      (error: unknown) => {
        if (!active) return;
        if (error instanceof ApiError) rememberRetry(error);
        const message = error instanceof Error ? error.message : 'Vui lòng thử lại.';
        setResult({ periods, attempt, view: { kind: 'error', message } });
      },
    );
    return () => { active = false; };
  }, [accessToken, accountId, attempt, periods]);

  return (
    <section className="report-chart-card" aria-labelledby="report-chart-heading">
      <div className="report-chart-header">
        <div>
          <h2 id="report-chart-heading">Chi tiêu tháng</h2>
          {periods.length > 0 && month === currentMonth && (
            <p>Đến ngày {today.slice(8)}/{today.slice(5, 7)}/{today.slice(0, 4)}</p>
          )}
        </div>
        <FormField label="Tháng" name="spendingMonth" type="month" value={month} max={currentMonth}
          placeholder="YYYY-MM" disabled={retry.seconds > 0}
          error={periods.length === 0 ? 'Chọn tháng hiện tại hoặc một tháng trước đó.' : undefined}
          onChange={(event) => {
            setMonth(event.currentTarget.value);
            setSelectedDate(undefined);
          }} />
      </div>

      {periods.length > 0 && !view && <PageState variant="loading" title="Đang tải chi tiêu tháng" />}
      {view?.kind === 'error' && (
        <PageState variant="error" title="Không tải được biểu đồ chi tiêu" description={view.message}
          action={
            <button type="button" className="secondary-button" disabled={retry.seconds > 0}
              onClick={() => setAttempt((previous) => previous + 1)}>
              {retry.seconds ? `Thử lại sau ${retry.seconds} giây` : 'Thử lại'}
            </button>
          } />
      )}
      {view?.kind === 'ready' && (
        <SpendingChart buckets={view.buckets} selectedDate={selectedDate} onSelect={setSelectedDate} />
      )}
    </section>
  );
}

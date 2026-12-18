import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  formatCount,
  formatDurationMin,
  formatMoneyGrouped,
  formatPercent,
  formatSeconds,
} from '../../shared/ui/format';
import { COURIER_STATE_LABEL, PERIOD_LABEL, type Period } from './labels';
import type { CourierRow, SectionsApi } from './sectionsApi';
import { PageHead, Pill, QueryGate, Segmented, StatCard } from './SectionUi';

const PERIODS: Period[] = ['today', 'week', 'month'];

function AcceptBar({ row }: { row: CourierRow }) {
  if (row.offers === 0) return <span className="sub">لسه معرضناش عليه</span>;
  const ratio = row.offers_accepted / row.offers;
  return (
    <div className="accept">
      <div className="bar" aria-hidden="true">
        <i style={{ width: `${Math.round(ratio * 100)}%` }} />
      </div>
      <span className="tabular-nums">
        {formatPercent(ratio)} · {row.offers_accepted} من {row.offers}
      </span>
    </div>
  );
}

function StateCell({ state }: { state: CourierRow['state'] }) {
  return (
    <Pill tone={state === 'free' ? 'good' : 'plain'} hollow={state === 'off'}>
      {COURIER_STATE_LABEL[state]}
    </Pill>
  );
}

export function CouriersPage({ api }: { api: SectionsApi }) {
  const [period, setPeriod] = useState<Period>('today');
  const query = useQuery({
    queryKey: ['courier-stats', period],
    queryFn: ({ signal }) => api.getCourierStats(period, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });

  return (
    <div className="sec-page">
      <PageHead
        title="المناديب"
        hint="مين شغّال، شغله عامل إزاي، وحصّل كام"
        control={
          <Segmented
            label="الفترة"
            options={PERIODS.map((p) => ({ value: p, label: PERIOD_LABEL[p] }))}
            value={period}
            onChange={setPeriod}
          />
        }
      />
      <QueryGate query={query}>
        {({ summary, couriers }) => (
          <>
            <div className="grid g4">
              <StatCard
                label="شغّالين دلوقتي"
                value={`${formatCount(summary.on_shift)} من ${formatCount(summary.couriers)}`}
                note={`${formatCount(summary.free)} فاضيين`}
              />
              <StatCard
                label="متوسط القبول"
                value={summary.avg_accept_seconds === null ? '—' : formatSeconds(summary.avg_accept_seconds)}
                note="من العرض لحد ما يقبل"
              />
              <StatCard
                label="قبلوا من العروض"
                value={summary.accept_ratio === null ? '—' : formatPercent(summary.accept_ratio)}
                note="من اللي ردّوا عليه"
              />
              <StatCard
                label="حصّلوا"
                value={formatMoneyGrouped(summary.collected_piastres)}
                note="في الفترة دي"
              />
            </div>
            <div className="card">
              {couriers.length === 0 ? (
                <p className="sec-empty">مفيش مناديب شغّالين في المدينة.</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>المندوب</th>
                      <th>الحالة</th>
                      <th>طلبات</th>
                      <th>متوسط التوصيل</th>
                      <th>قبول العروض</th>
                      <th>رسوم التوصيل</th>
                      <th className="n">حصّل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {couriers.map((c) => (
                      <tr key={c.courier_id}>
                        <td>{c.name ?? 'مندوب من غير اسم'}</td>
                        <td>
                          <StateCell state={c.state} />
                        </td>
                        <td className="tabular-nums">{formatCount(c.delivered)}</td>
                        <td className="tabular-nums">
                          {c.avg_delivery_minutes === null ? '—' : formatDurationMin(c.avg_delivery_minutes)}
                        </td>
                        <td>
                          <AcceptBar row={c} />
                        </td>
                        <td className="tabular-nums">{formatMoneyGrouped(c.fees_piastres)}</td>
                        <td className="n tabular-nums">{formatMoneyGrouped(c.collected_piastres)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </QueryGate>
    </div>
  );
}

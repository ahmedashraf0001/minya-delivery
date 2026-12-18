import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { formatCount, formatMoneyGrouped, formatPercent } from '../../shared/ui/format';
import { barLayout, changeOf, heatLevel, labelIndexes, markSlowest, percentText } from './chartScale';
import { PERIOD_LABEL, reasonLabel, STAGE_LABEL, WEEKDAY_LABEL, type NumbersPeriod } from './labels';
import type { Numbers, SectionsApi } from './sectionsApi';
import { PageHead, QueryGate, Segmented, StatCard } from './SectionUi';

const PERIODS: NumbersPeriod[] = ['week', 'month', 'quarter'];
const CHART_W = 600;
const CHART_H = 170;

/** The day shown is 8 to 23, widened to the whole day when an order came outside it. */
function heatHours(cells: Numbers['by_hour']): number[] {
  const outside = cells.some((c) => c.hour < 8);
  const from = outside ? 0 : 8;
  return Array.from({ length: 24 - from }, (_, i) => i + from);
}

function delta(now: number | null, before: number | null, higherIsBetter: boolean) {
  const c = changeOf(now, before);
  if (c.percent === null) return {};
  const good = c.direction === 'same' ? 'plain' : (c.direction === 'up') === higherIsBetter ? 'good' : 'bad';
  return { note: `${percentText(c.percent)} عن اللي قبله`, noteKind: good } as const;
}

function dayLabel(day: string): string {
  return String(Number(day.slice(8, 10)));
}

function PerDayChart({ days }: { days: Numbers['per_day'] }) {
  const bars = barLayout(
    days.map((d) => d.orders),
    CHART_W,
    CHART_H
  );
  const labeled = new Set(labelIndexes(days.length, 14));
  const last = days.length - 1;
  return (
    <svg
      className="chart"
      viewBox={`0 0 ${CHART_W} ${CHART_H + 22}`}
      role="img"
      aria-label={`الطلبات كل يوم، ${days.map((d) => `${dayLabel(d.day)}: ${d.orders}`).join('، ')}`}
    >
      {bars.map((b, i) => (
        <rect key={days[i]?.day} className={i === last ? 'bar-today' : 'bar-day'} {...b} rx={5}>
          <title>{`${days[i]?.day}: ${days[i]?.orders}`}</title>
        </rect>
      ))}
      {days.map((d, i) =>
        labeled.has(i) ? (
          <text key={d.day} className="chart__label" x={(bars[i]?.x ?? 0) + (bars[i]?.width ?? 0) / 2} y={CHART_H + 17} textAnchor="middle">
            {i === last ? 'النهارده' : dayLabel(d.day)}
          </text>
        ) : null
      )}
    </svg>
  );
}

function Stages({ data }: { data: Numbers }) {
  const stages = markSlowest(data.stages);
  return (
    <>
      <div className="stages">
        {stages.map((s) => (
          <div key={s.stage} className={s.slowest ? 'slow' : ''}>
            <b className="tabular-nums">{s.minutes === null ? '—' : Math.round(s.minutes)}</b>
            <span>{STAGE_LABEL[s.stage] ?? s.stage}</span>
            {s.slowest ? <strong className="stages__tag">أطول خطوة</strong> : null}
          </div>
        ))}
      </div>
      {data.dearer_ratio !== null ? (
        <p className="note">
          {formatPercent(data.dearer_ratio)} من الطلبات اللي اتسلّمت سعرها طلع أعلى من الميزانية.
        </p>
      ) : null}
    </>
  );
}

function Heat({ cells }: { cells: Numbers['by_hour'] }) {
  const max = Math.max(0, ...cells.map((c) => c.orders));
  const at = new Map(cells.map((c) => [c.weekday * 24 + c.hour, c.orders]));
  // Saturday first, as the week starts in Egypt.
  const order = [6, 0, 1, 2, 3, 4, 5];
  const hours = heatHours(cells);
  return (
    <div
      className="heat"
      style={{ gridTemplateColumns: `44px repeat(${hours.length}, 1fr)` }}
      role="img"
      aria-label="الطلبات في كل ساعة وكل يوم، الأغمق أكتر"
    >
      <span />
      {hours.map((h) => (
        <span key={h} className="heat__h tabular-nums">
          {h}
        </span>
      ))}
      {order.map((wd) => (
        <HeatRow key={wd} weekday={wd} hours={hours} at={at} max={max} />
      ))}
    </div>
  );
}

function HeatRow({ weekday, hours, at, max }: { weekday: number; hours: number[]; at: Map<number, number>; max: number }) {
  return (
    <>
      <span>{WEEKDAY_LABEL[weekday]}</span>
      {hours.map((h) => {
        const n = at.get(weekday * 24 + h) ?? 0;
        return (
          <i
            key={h}
            className="heat__cell"
            style={{ opacity: n === 0 ? 1 : 0.18 + heatLevel(n, max) * 0.82 }}
            data-on={n > 0 ? '' : undefined}
            title={`${WEEKDAY_LABEL[weekday]} ${h}:00 — ${n}`}
          />
        );
      })}
    </>
  );
}

function NotCompleted({ rows }: { rows: Numbers['not_completed'] }) {
  if (rows.length === 0) return <p className="sec-empty">كل الطلبات في الفترة دي اتسلّمت أو لسه شغّالة.</p>;
  const max = Math.max(1, ...rows.map((r) => r.orders));
  return (
    <table className="table table--plain">
      <tbody>
        {rows.map((r) => (
          <tr key={r.reason}>
            <td>{reasonLabel(r.reason)}</td>
            <td className="wide">
              <div className="bar bar--red" aria-hidden="true">
                <i style={{ width: `${Math.round((r.orders / max) * 100)}%` }} />
              </div>
            </td>
            <td className="n tabular-nums">{formatCount(r.orders)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function NumbersPage({ api }: { api: SectionsApi }) {
  const [period, setPeriod] = useState<NumbersPeriod>('week');
  const query = useQuery({
    queryKey: ['numbers', period],
    queryFn: ({ signal }) => api.getNumbers(period, signal),
    placeholderData: keepPreviousData,
    refetchInterval: 120_000,
  });

  return (
    <div className="sec-page">
      <PageHead
        title="الأرقام"
        hint="الصورة الكبيرة: الشغل ماشي إزاي وفين بيتأخر"
        control={
          <Segmented
            label="الفترة"
            options={PERIODS.map((p) => ({ value: p, label: PERIOD_LABEL[p] }))}
            value={period}
            onChange={setPeriod}
          />
        }
      />
      <QueryGate query={query} rows={6}>
        {(d) => (
          <>
            <div className="grid g4">
              <StatCard
                label="طلبات"
                value={formatCount(d.totals.orders)}
                {...delta(d.totals.orders, d.previous.orders, true)}
              />
              <StatCard
                label="اتسلّم"
                value={d.totals.delivered_ratio === null ? '—' : formatPercent(d.totals.delivered_ratio)}
                {...delta(d.totals.delivered_ratio, d.previous.delivered_ratio, true)}
              />
              <StatCard
                label="متوسط الطلب كله"
                value={d.totals.avg_minutes === null ? '—' : `${Math.round(d.totals.avg_minutes)} د`}
                {...delta(d.totals.avg_minutes, d.previous.avg_minutes, false)}
              />
              <StatCard
                label="رسوم التوصيل"
                value={formatMoneyGrouped(d.totals.fees_piastres)}
                {...delta(d.totals.fees_piastres, d.previous.fees_piastres, true)}
              />
            </div>
            <div className="grid g2">
              <div className="card">
                <h2 className="card__h">
                  الطلبات كل يوم <i>آخر {d.per_day.length} يوم</i>
                </h2>
                <PerDayChart days={d.per_day} />
              </div>
              <div className="card">
                <h2 className="card__h">
                  الطلب بيقضي وقته فين <i>متوسط بالدقايق</i>
                </h2>
                <Stages data={d} />
              </div>
            </div>
            <div className="grid g2">
              <div className="card">
                <h2 className="card__h">
                  الزحمة إمتى <i>طلبات في الساعة</i>
                </h2>
                <Heat cells={d.by_hour} />
              </div>
              <div className="card">
                <h2 className="card__h">ليه الطلبات مكملتش</h2>
                <NotCompleted rows={d.not_completed} />
              </div>
            </div>
          </>
        )}
      </QueryGate>
    </div>
  );
}

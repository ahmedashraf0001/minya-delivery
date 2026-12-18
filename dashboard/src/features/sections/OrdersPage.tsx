import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { formatDurationMin, formatMoneyPiastres } from '../../shared/ui/format';
import { orderPillText, PERIOD_LABEL, stateTone, type Period } from './labels';
import { OrderPanel } from './OrderPanel';
import { cleanSearch, ORDER_STATE_FILTERS, type OrderStateFilter } from './query';
import type { OrderRow, SectionsApi } from './sectionsApi';
import { ErrorLine, PageHead, Pill, Segmented, Skeleton } from './SectionUi';

const PERIODS: Period[] = ['today', 'week', 'month'];
const STATE_LABEL: Record<OrderStateFilter, string> = {
  all: 'الكل',
  delivered: 'اتسلّم',
  cancelled: 'اتلغى',
  refused: 'اترفض',
  active: 'شغّال',
};
const SEARCH_DELAY_MS = 350;

function OrderLine({ order, open, onOpen }: { order: OrderRow; open: boolean; onOpen: () => void }) {
  const tone = stateTone(order.state);
  return (
    <tr className={open ? 'on' : ''} onClick={onOpen}>
      <td>
        <button type="button" className="row-open" onClick={onOpen} aria-pressed={open}>
          {order.request_text}
        </button>
        <span className="sub tabular-nums">{order.code}</span>
      </td>
      <td>{order.customer_name ?? '—'}</td>
      <td>{order.courier_name ?? '—'}</td>
      <td>
        <Pill tone={tone === 'done' ? 'good' : tone === 'bad' ? 'bad' : 'plain'}>
          {orderPillText(order.state, order.end_reason)}
        </Pill>
      </td>
      <td className="tabular-nums">{formatDurationMin(order.minutes)}</td>
      <td className="n tabular-nums">
        {order.amount_piastres === null ? '—' : formatMoneyPiastres(order.amount_piastres)}
      </td>
    </tr>
  );
}

export function OrdersPage({ api }: { api: SectionsApi }) {
  const [period, setPeriod] = useState<Period>('today');
  const [state, setState] = useState<OrderStateFilter>('all');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQ(cleanSearch(typed)), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const query = useInfiniteQuery({
    queryKey: ['orders', period, state, q],
    queryFn: ({ pageParam, signal }) => api.getOrders({ period, state, q, before: pageParam }, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_before ?? undefined,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });

  const pages = query.data?.pages;
  const counts = pages?.[0]?.counts;
  const rows = pages?.flatMap((p) => p.orders) ?? [];

  return (
    <div className="sec-page">
      <PageHead
        title="الطلبات"
        hint="كل الطلبات، تدوّر فيها وتفتح أي واحد"
        control={
          <Segmented
            label="الفترة"
            options={PERIODS.map((p) => ({ value: p, label: PERIOD_LABEL[p] }))}
            value={period}
            onChange={setPeriod}
          />
        }
      />
      <div className="filters">
        {ORDER_STATE_FILTERS.map((f) => (
          <button key={f} type="button" className="chip" aria-pressed={f === state} onClick={() => setState(f)}>
            {STATE_LABEL[f]}
            {counts ? <span className="tabular-nums"> {counts[f]}</span> : null}
          </button>
        ))}
        <input
          type="search"
          className="search"
          value={typed}
          maxLength={80}
          placeholder="رقم أو اسم أو حاجة"
          aria-label="دوّر في الطلبات"
          onChange={(e) => setTyped(e.target.value)}
        />
      </div>

      {query.isError && !pages ? <ErrorLine error={query.error} onRetry={() => void query.refetch()} /> : null}
      {!pages && !query.isError ? <Skeleton /> : null}
      {pages ? (
        <div className="card">
          {query.isError ? <ErrorLine error={query.error} onRetry={() => void query.refetch()} /> : null}
          {rows.length === 0 ? (
            <p className="sec-empty">مفيش طلبات بالشكل ده في الفترة دي.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>الطلب</th>
                  <th>الزبون</th>
                  <th>المندوب</th>
                  <th>الحالة</th>
                  <th>المدة</th>
                  <th className="n">المبلغ</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <OrderLine key={o.id} order={o} open={o.id === openId} onOpen={() => setOpenId(o.id)} />
                ))}
              </tbody>
            </table>
          )}
          {query.hasNextPage ? (
            <button
              type="button"
              className="more"
              disabled={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              {query.isFetchingNextPage ? 'بنجيب…' : 'كمان'}
            </button>
          ) : null}
        </div>
      ) : null}

      {openId ? <OrderPanel api={api} orderId={openId} onClose={() => setOpenId(null)} /> : null}
    </div>
  );
}

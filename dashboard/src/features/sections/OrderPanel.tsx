import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { ApiError } from '../../shared/api/apiClient';
import { formatCairoDateTime, formatMoneyPiastres, formatPaymentMethod } from '../../shared/ui/format';
import { flagLabel } from '../orders/flags';
import { OrderFlags } from '../orders/OrderFlags';
import type { PaymentMethod } from '../orders/types';
import { eventText, FINE_STATUS_LABEL, PHOTO_LABEL, reasonShort, ROLE_LABEL, stateLabel } from './labels';
import type { Fine, Flag, OrderTimeline, SectionsApi } from './sectionsApi';
import { QueryGate } from './SectionUi';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const money = (p: number | null) => (p === null ? '—' : formatMoneyPiastres(p));

function payment(method: string | null): string {
  if (method === 'cash' || method === 'vodafone_cash' || method === 'instapay') {
    return formatPaymentMethod(method as PaymentMethod);
  }
  return method ?? '—';
}

/** What went wrong with a fine or a block, and that nothing changed. */
function actionErrorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.kind !== 'server') return 'مفيش اتصال، ومفيش حاجة اتغيّرت. حاول تاني.';
    if (err.status === 403) return 'مش مسموح لك بده.';
    if (err.status === 404 || err.code.startsWith('guard_failed')) return 'الحالة اتغيّرت. حدّث الصفحة.';
  }
  return 'مفيش حاجة اتغيّرت. حاول تاني.';
}

/** The order's cancel fine: amount and status; a due one can be marked paid or forgiven. */
function FineBlock({ api, orderId, fine }: { api: SectionsApi; orderId: string; fine: Fine }) {
  const queryClient = useQueryClient();
  const settle = useMutation({
    mutationFn: (status: 'paid' | 'forgiven') => api.settleFine(fine.id, status),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['order-timeline', orderId] });
      void queryClient.invalidateQueries({ queryKey: ['admin-fines'] });
    },
  });
  const status = settle.data?.status ?? fine.status;
  return (
    <>
      <h3 className="panel__h">غرامة الإلغاء</h3>
      <dl className="facts">
        <Fact label="المبلغ">{formatMoneyPiastres(fine.amount_piastres)}</Fact>
        <Fact label="الحالة">{FINE_STATUS_LABEL[status]}</Fact>
      </dl>
      {status === 'due' ? (
        <div className="shop-actions__row">
          <button type="button" className="btn btn--ink" disabled={settle.isPending} onClick={() => settle.mutate('paid')}>
            اتدفعت
          </button>
          <button type="button" className="btn" disabled={settle.isPending} onClick={() => settle.mutate('forgiven')}>
            سامحه
          </button>
        </div>
      ) : null}
      {settle.isError ? (
        <p className="sec-error-text" role="alert">
          {actionErrorText(settle.error)}
        </p>
      ) : null}
    </>
  );
}

/** Problems reported on the order: open ones with «تمام», and those already dealt with. */
function FlagsBlock({ api, orderId, flags }: { api: SectionsApi; orderId: string; flags: readonly Flag[] }) {
  const queryClient = useQueryClient();
  if (flags.length === 0) return null;
  const open = flags.filter((f) => f.resolved_at === null);
  const done = flags.filter((f) => f.resolved_at !== null);
  const resolve = async (flagId: string) => {
    await api.resolveFlag(flagId);
    await queryClient.invalidateQueries({ queryKey: ['order-timeline', orderId] });
    void queryClient.invalidateQueries({ queryKey: ['queue'] });
  };
  return (
    <>
      <h3 className="panel__h">ملاحظات</h3>
      <OrderFlags
        flags={open.map((f) => ({ id: f.id, kind: f.kind, ...(f.note ? { note: f.note } : {}) }))}
        onResolve={resolve}
      />
      {done.length > 0 ? (
        <ul className="timeline">
          {done.map((f) => (
            <li key={f.id}>
              <time className="tabular-nums">{formatCairoDateTime(f.created_at)}</time>
              <b>{flagLabel(f.kind)}</b>
              <span className="sub">{[f.note, 'اتحلّت', f.resolved_by_name].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {flags.some((f) => f.photo_url) ? (
        <div className="photos">
          {flags
            .filter((f) => f.photo_url)
            .map((f) => (
              <a key={f.id} href={f.photo_url} target="_blank" rel="noopener noreferrer" className="photo">
                <img src={f.photo_url} alt={flagLabel(f.kind)} loading="lazy" />
                <span>{flagLabel(f.kind)}</span>
              </a>
            ))}
        </div>
      ) : null}
    </>
  );
}

/** Stop or allow a customer's orders, after a confirm. */
function BlockCustomer({ api, customerId, blocked }: { api: SectionsApi; customerId: string; blocked: boolean }) {
  const [asking, setAsking] = useState(false);
  const block = useMutation({
    mutationFn: (next: boolean) => api.setCustomerBlocked(customerId, next),
    onSuccess: () => setAsking(false),
  });
  const now = block.data ?? blocked;
  if (!asking) {
    return (
      <>
        {now ? <span className="sub">موقوف</span> : null}
        <button type="button" className={now ? 'btn btn--text' : 'btn btn--danger-text'} onClick={() => setAsking(true)}>
          {now ? 'فك الإيقاف' : 'أوقف العميل'}
        </button>
      </>
    );
  }
  return (
    <div className="shop-form">
      <p>{now ? 'العميل هيقدر يطلب تاني. أكيد؟' : 'العميل مش هيقدر يبعت طلبات لحد ما تفك الإيقاف. أكيد؟'}</p>
      <div className="shop-actions__row">
        <button
          type="button"
          className={now ? 'btn btn--ink' : 'btn btn--danger'}
          disabled={block.isPending}
          onClick={() => block.mutate(!now)}
        >
          {now ? 'فك الإيقاف' : 'أوقفه'}
        </button>
        <button type="button" className="btn" disabled={block.isPending} onClick={() => setAsking(false)}>
          رجوع
        </button>
      </div>
      {block.isError ? (
        <p className="sec-error-text" role="alert">
          {actionErrorText(block.error)}
        </p>
      ) : null}
    </div>
  );
}

function Body({ api, data }: { api: SectionsApi; data: OrderTimeline }) {
  const { order, events, shop, photos } = data;
  // A timeline without the fine or the customer's id: the city's fines list has both for an order with a fine.
  const needList = data.fine === undefined || !order.customer_id;
  const fines = useQuery({
    queryKey: ['admin-fines', 'all'],
    queryFn: ({ signal }) => api.getFines(null, signal),
    enabled: needList,
    staleTime: 60_000,
  });
  const listed = needList ? fines.data?.fines.find((f) => f.order_id === order.id) : undefined;
  const fine = data.fine === undefined ? (listed ?? null) : data.fine;
  const customerId = order.customer_id ?? listed?.customer_id;
  const customerBlocked = order.customer_blocked ?? listed?.customer_blocked ?? false;
  return (
    <>
      <h2 className="panel__title">{order.request_text}</h2>
      <p className="sub tabular-nums">
        {order.code} · {stateLabel(order.state)}
      </p>

      <h3 className="panel__h">الخط الزمني</h3>
      {events.length === 0 ? (
        <p className="sec-empty">مفيش خطوات متسجلة.</p>
      ) : (
        <ol className="timeline">
          {events.map((e, i) => {
            const who = e.actor_name ?? (e.actor_role ? (ROLE_LABEL[e.actor_role] ?? e.actor_role) : null);
            const why = reasonShort(e.reason);
            return (
              <li key={`${e.at}-${i}`}>
                <time className="tabular-nums">{formatCairoDateTime(e.at)}</time>
                <b>{eventText(e.action, e.payload)}</b>
                {who || why ? (
                  <span className="sub">{[who, why].filter(Boolean).join(' · ')}</span>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}

      <h3 className="panel__h">الطلب</h3>
      <dl className="facts">
        <Fact label="الزبون">
          {order.customer_name || '—'}
          {order.customer_phone ? (
            <>
              {' · '}
              <bdi dir="ltr">{order.customer_phone}</bdi>
            </>
          ) : null}
        </Fact>
        {customerId ? (
          <div className="fact">
            <dt>إيقاف العميل</dt>
            <dd>
              <BlockCustomer api={api} customerId={customerId} blocked={customerBlocked} />
            </dd>
          </div>
        ) : null}
        <Fact label="العنوان">{order.address ?? '—'}</Fact>
        <Fact label="المندوب">{order.courier_name ?? '—'}</Fact>
        <Fact label="المحل">{shop ? shop.name : (order.purchase_place_text ?? '—')}</Fact>
        <Fact label="الدفع">{payment(order.payment_method)}</Fact>
        <Fact label="الميزانية">{money(order.budget_piastres)}</Fact>
        <Fact label="السعر المطلوب">{money(order.quoted_price_piastres)}</Fact>
        <Fact label="السعر الموافَق عليه">{money(order.approved_price_piastres)}</Fact>
        <Fact label="رسوم التوصيل">{money(order.delivery_fee_piastres)}</Fact>
        <Fact label="المطلوب">{money(order.amount_due_piastres)}</Fact>
        <Fact label="اتحصّل">{money(order.collected_piastres)}</Fact>
      </dl>

      <FlagsBlock api={api} orderId={order.id} flags={data.flags ?? []} />

      {fine ? <FineBlock api={api} orderId={order.id} fine={fine} /> : null}

      {photos.length > 0 ? (
        <>
          <h3 className="panel__h">الصور</h3>
          <div className="photos">
            {photos.map((p) => (
              <a key={p.url} href={p.url} target="_blank" rel="noopener noreferrer" className="photo">
                <img src={p.url} alt={PHOTO_LABEL[p.kind] ?? p.kind} loading="lazy" />
                <span>{PHOTO_LABEL[p.kind] ?? p.kind}</span>
              </a>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}

export function OrderPanel({ api, orderId, onClose }: { api: SectionsApi; orderId: string; onClose: () => void }) {
  const query = useQuery({
    queryKey: ['order-timeline', orderId],
    queryFn: ({ signal }) => api.getTimeline(orderId, signal),
    // The photo links last an hour; a read now and then keeps them fresh.
    staleTime: 30 * 60_000,
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden="true" />
      <aside className="panel" role="dialog" aria-label="تفاصيل الطلب">
        <button type="button" className="panel__close" onClick={onClose}>
          اقفل
        </button>
        <QueryGate query={query} rows={6}>
          {(data) => <Body api={api} data={data} />}
        </QueryGate>
      </aside>
    </>
  );
}

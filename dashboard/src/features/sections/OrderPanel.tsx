import { useQuery } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { formatCairoDateTime, formatMoneyPiastres, formatPaymentMethod } from '../../shared/ui/format';
import type { PaymentMethod } from '../orders/types';
import { eventLabel, PHOTO_LABEL, reasonShort, ROLE_LABEL, stateLabel } from './labels';
import type { OrderTimeline, SectionsApi } from './sectionsApi';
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

function Body({ data }: { data: OrderTimeline }) {
  const { order, events, shop, photos } = data;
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
                <b>{eventLabel(e.action)}</b>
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
          {(data) => <Body data={data} />}
        </QueryGate>
      </aside>
    </>
  );
}

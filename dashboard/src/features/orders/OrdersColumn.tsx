import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ColumnState } from '../../shared/ui/ColumnState';
import { formatWaitingAdminCount } from '../../shared/ui/format';
import { groupOrders } from './grouping';
import { OrderRow } from './OrderRow';
import type { ColumnLoadState, OrderItem } from './types';
import './orders.css';

interface OrdersColumnProps {
  readonly orders: readonly OrderItem[];
  readonly selectedOrderId: string | null;
  readonly lateLimitMinutes?: number;
  readonly onSelectOrder?: (orderId: string) => void;
  readonly state?: ColumnLoadState;
  readonly onRetry?: () => void;
  readonly footer?: ReactNode;
}

export function OrdersColumn({
  orders,
  selectedOrderId,
  lateLimitMinutes,
  onSelectOrder,
  state = 'ready',
  onRetry,
  footer,
}: OrdersColumnProps) {
  const [inTransitOpen, setInTransitOpen] = useState(false);
  const inTransitGroupRef = useRef<HTMLDivElement | null>(null);

  const grouped = useMemo(() => groupOrders(orders), [orders]);
  const totalActive = grouped.waitingAdminCount + grouped.inTransit.length;

  const effectiveState: ColumnLoadState =
    state === 'ready' && totalActive === 0 ? 'empty' : state;

  useEffect(() => {
    if (inTransitOpen && inTransitGroupRef.current) {
      inTransitGroupRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [inTransitOpen]);

  const isLate = (order: OrderItem): boolean =>
    lateLimitMinutes !== undefined && order.waitingMinutes > lateLimitMinutes;

  return (
    <section className="orders-col" aria-label="الطلبات">
      <header className="orders-col__head">
        <h1 className="orders-col__brand">المباشر</h1>
        <span className="orders-col__count tabular-nums" data-testid="orders-count">
          {effectiveState === 'loading' ? '...' : formatWaitingAdminCount(grouped.waitingAdminCount)}
        </span>
      </header>

      {effectiveState === 'offline' && totalActive > 0 ? (
        <ColumnState
          kind="offline"
          compact
          title="مفيش اتصال بالإنترنت"
          message="الطلبات مش بتتحدث دلوقتي، بنحاول نرجع تلقائي."
          actionLabel="تحديث"
          {...(onRetry ? { onAction: onRetry } : {})}
        />
      ) : null}

      {effectiveState === 'loading' ? (
        <ColumnState kind="loading" title="بنحمّل الطلبات" skeletonCount={5} />
      ) : effectiveState === 'empty' ? (
        <ColumnState
          kind="empty"
          title="مفيش طلبات مستنية دلوقتي"
          message="أول ما يوصل طلب جديد هيظهر هنا على طول."
        />
      ) : effectiveState === 'error' ? (
        <ColumnState
          kind="error"
          title="معرفناش نحمّل الطلبات"
          message="حصل عطل مؤقت في الاتصال. مفيش أي طلب اتغير، جرب تاني دلوقتي."
          actionLabel="حاول تاني"
          {...(onRetry ? { onAction: onRetry } : {})}
        />
      ) : effectiveState === 'offline' && totalActive === 0 ? (
        <ColumnState
          kind="offline"
          title="مفيش اتصال بالإنترنت"
          message="معرفناش نجيب الطلبات من غير نت. أول ما الاتصال يرجع هتتحدث تلقائي."
          actionLabel="تحديث"
          {...(onRetry ? { onAction: onRetry } : {})}
        />
      ) : (
        <>
          <div className="orders-col__scroll" data-testid="orders-scroll">
            {grouped.needsCourier.length > 0 ? (
              <div className="orders-group" data-testid="group-needs-courier">
                <div className="orders-group__head">
                  <h2 className="orders-group__title">محتاج مندوب</h2>
                  <span className="orders-group__count tabular-nums">{grouped.needsCourier.length}</span>
                </div>
                <ul className="orders-group__list">
                  {grouped.needsCourier.map((order) => {
                    const selected = order.id === selectedOrderId;
                    return (
                      <li
                        key={order.id}
                        className={selected ? 'orders-group__item orders-group__item--selected' : 'orders-group__item'}
                      >
                        <OrderRow
                          order={order}
                          selected={selected}
                          late={isLate(order)}
                          {...(onSelectOrder ? { onSelect: onSelectOrder } : {})}
                        />
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            {grouped.needsReview.length > 0 ? (
              <div className="orders-group" data-testid="group-needs-review">
                <div className="orders-group__head">
                  <h2 className="orders-group__title">محتاج مراجعة</h2>
                  <span className="orders-group__count tabular-nums">{grouped.needsReview.length}</span>
                </div>
                <ul className="orders-group__list">
                  {grouped.needsReview.map((order) => {
                    const selected = order.id === selectedOrderId;
                    return (
                      <li
                        key={order.id}
                        className={selected ? 'orders-group__item orders-group__item--selected' : 'orders-group__item'}
                      >
                        <OrderRow
                          order={order}
                          selected={selected}
                          late={isLate(order)}
                          {...(onSelectOrder ? { onSelect: onSelectOrder } : {})}
                        />
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}

            {grouped.waitingAdminCount === 0 && !inTransitOpen ? (
              <p className="orders-col__calm">مفيش طلبات مستنية تدخلك دلوقتي.</p>
            ) : null}

            {inTransitOpen && grouped.inTransit.length > 0 ? (
              <div
                ref={inTransitGroupRef}
                className="orders-group"
                data-testid="group-in-transit"
              >
                <div className="orders-group__head">
                  <h2 className="orders-group__title">في الطريق</h2>
                  <span className="orders-group__count tabular-nums">{grouped.inTransit.length}</span>
                </div>
                <ul className="orders-group__list">
                  {grouped.inTransit.map((order) => {
                    const selected = order.id === selectedOrderId;
                    return (
                      <li
                        key={order.id}
                        className={selected ? 'orders-group__item orders-group__item--selected' : 'orders-group__item'}
                      >
                        <OrderRow
                          order={order}
                          selected={selected}
                          {...(onSelectOrder ? { onSelect: onSelectOrder } : {})}
                        />
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className="orders-col__transit-toggle"
            aria-expanded={inTransitOpen}
            disabled={grouped.inTransit.length === 0}
            onClick={() => setInTransitOpen((prev) => !prev)}
            data-testid="in-transit-toggle"
          >
            <span>في الطريق</span>
            <span className="tabular-nums">{grouped.inTransit.length}</span>
          </button>
        </>
      )}
      {footer ? <footer className="orders-col__footer">{footer}</footer> : null}
    </section>
  );
}

import { useEffect, useState } from 'react';
import { formatMoneyPiastres, formatOrderStatusLabel } from '../../shared/ui/format';
import type { SendOrderCommand } from '../orders/commands';
import { OrderFlags } from '../orders/OrderFlags';
import type { OrderItem } from '../orders/types';
import { ReasonForm } from './ReasonForm';
import { reasonChoices, type ReasonChoice } from './reasonActions';

function Countdown({ endsAtMs, serverNow }: { readonly endsAtMs: number; readonly serverNow: () => number }) {
  const secondsLeft = () => Math.max(0, Math.ceil((endsAtMs - serverNow()) / 1000));
  const [left, setLeft] = useState(secondsLeft);
  useEffect(() => {
    const timer = setInterval(() => setLeft(Math.max(0, Math.ceil((endsAtMs - serverNow()) / 1000))), 500);
    return () => clearInterval(timer);
  }, [endsAtMs, serverNow]);
  return (
    <span className="order-tray__status-pill tabular-nums" data-testid="offer-countdown">
      {left > 0 ? `قدامه ${left} ث يوافق` : 'الوقت خلص، والطلب هيرجعلك'}
    </span>
  );
}

interface ProgressContentProps {
  readonly order: OrderItem;
  readonly offline: boolean;
  readonly submitting: boolean;
  readonly serverNow: () => number;
  readonly onCommand: SendOrderCommand;
  /** Marks a reported problem as dealt with. */
  readonly onResolveFlag?: (flagId: string) => Promise<void>;
}

/** An order that is with a courier: where it stands, and what the admin may still do. */
export function ProgressContent({ order, offline, submitting, serverNow, onCommand, onResolveFlag }: ProgressContentProps) {
  const [chosen, setChosen] = useState<ReasonChoice | null>(null);

  if (chosen) {
    return (
      <ReasonForm
        title={`${chosen.label}: ${order.customerName}`}
        label="السبب"
        placeholder="اكتب السبب..."
        submitLabel="تأكيد"
        danger
        blocked={offline}
        submitting={submitting}
        onClose={() => setChosen(null)}
        onSubmit={(reason) => onCommand({ orderId: order.id, action: chosen.action, reason })}
      />
    );
  }

  const summary = [
    order.requestSummary || order.placeName,
    order.budgetPiastres === undefined ? null : formatMoneyPiastres(order.budgetPiastres),
  ]
    .filter(Boolean)
    .join('، ');

  return (
    <div className="order-tray__content order-tray__transit" data-testid="transit-tray">
      <div className="order-tray__head">
        <h2 className="order-tray__question">
          {order.status === 'offered' && order.courierName
            ? `عرضنا طلب ${order.customerName} على ${order.courierName}`
            : `طلب ${order.customerName}`}
        </h2>
        {order.status === 'offered' && order.offerExpiresAtMs !== undefined ? (
          <Countdown endsAtMs={order.offerExpiresAtMs} serverNow={serverNow} />
        ) : (
          <span className="order-tray__status-pill">{formatOrderStatusLabel(order.status)}</span>
        )}
      </div>
      <p className="order-tray__transit-summary">{summary}</p>
      {onResolveFlag && order.openFlags ? (
        <OrderFlags flags={order.openFlags} disabled={offline} onResolve={onResolveFlag} />
      ) : null}
      <div className="order-tray__alt order-tray__alt--start">
        {order.customerPhone ? (
          <a className="order-tray__text-btn" href={`tel:${order.customerPhone}`} data-testid="call-customer">
            كلّم {order.customerName}
          </a>
        ) : null}
        {order.courierPhone ? (
          <a className="order-tray__text-btn" href={`tel:${order.courierPhone}`}>
            كلّم {order.courierName ?? 'المندوب'}
          </a>
        ) : null}
        {reasonChoices(order).map((choice) => (
          <button
            key={choice.action}
            type="button"
            className="order-tray__text-btn order-tray__text-btn--danger"
            disabled={offline || submitting}
            onClick={() => setChosen(choice)}
            data-testid={`reason-${choice.action}`}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </div>
  );
}

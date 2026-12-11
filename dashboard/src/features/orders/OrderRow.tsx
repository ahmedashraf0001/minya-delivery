import { formatMoneyPiastres, formatWaitingMin } from '../../shared/ui/format';
import type { OrderItem } from './types';

interface OrderRowProps {
  readonly order: OrderItem;
  readonly selected: boolean;
  readonly late?: boolean;
  readonly onSelect?: (orderId: string) => void;
}

export function OrderRow({ order, selected, late = false, onSelect }: OrderRowProps) {
  const requestText = order.requestSummary || order.placeName;
  const subText = `${order.customerName}، ${order.placeName}`;
  const priceText = order.budgetPiastres !== undefined ? formatMoneyPiastres(order.budgetPiastres) : '';

  const className = [
    'order-row',
    selected ? 'order-row--selected' : '',
    late ? 'order-row--late' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      aria-pressed={selected}
      className={className}
      onClick={onSelect ? () => onSelect(order.id) : undefined}
      data-order-id={order.id}
      data-late={late ? 'true' : undefined}
    >
      <span className="order-row__request">{requestText}</span>
      <span className="order-row__wait tabular-nums">{formatWaitingMin(order.waitingMinutes)}</span>
      <span className="order-row__sub">{subText}</span>
      <span className="order-row__price tabular-nums">{priceText}</span>
    </button>
  );
}

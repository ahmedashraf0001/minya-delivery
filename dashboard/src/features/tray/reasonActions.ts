import { REASON_ACTIONS, type ReasonAction } from '../orders/commands';
import type { OrderItem } from '../orders/types';

const ACTION_LABEL: Record<ReasonAction, string> = {
  mark_unavailable: 'الطلب مش موجود',
  cancel: 'الغي الطلب',
  reassign: 'اسحبه من المندوب',
  mark_refused: 'الزبون رفض يستلم',
  mark_failed: 'التوصيل فشل',
};

export interface ReasonChoice {
  readonly action: ReasonAction;
  readonly label: string;
}

/** The decisions with a reason that the server allows for this order now. */
export function reasonChoices(order: OrderItem): ReasonChoice[] {
  return REASON_ACTIONS.filter((a) => order.allowedActions?.includes(a)).map((action) => ({
    action,
    label: ACTION_LABEL[action],
  }));
}

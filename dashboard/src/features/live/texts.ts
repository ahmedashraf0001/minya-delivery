import { ApiError } from '../../shared/api/apiClient';

export const ORDER_GONE = 'الطلب ده مبقاش موجود.';

const SERVER_TEXT: Record<string, string> = {
  version_conflict: 'حد تاني غيّر الطلب قبلك. حدّثناه، راجعه تاني.',
  transition_not_allowed: 'حالة الطلب اتغيرت والخطوة دي مبقتش متاحة.',
  not_found: ORDER_GONE,
  rate_limited: 'أوامر كتير ورا بعض. استنى دقيقة وجرب تاني.',
  'guard_failed:courier_busy': 'المندوب أخد طلب تاني. اختار غيره.',
  'guard_failed:courier_off_shift': 'المندوب قفل الوردية. اختار غيره.',
  'guard_failed:courier_inactive': 'المندوب ده موقوف. اختار غيره.',
  'guard_failed:above_order_limit': 'الميزانية أعلى من أقصى مبلغ للطلب ده.',
  'guard_failed:clarification_open': 'الزبون لسه مردش على سؤالك.',
  'guard_failed:payment_not_confirmed': 'الدفع لسه متأكدش.',
  'guard_failed:prepaid_not_available': 'الطلبات المدفوعة مقدم لسه مش متاحة.',
};

export function commandProblemText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.outcomeUnknown) return 'مش متأكدين إن الأمر وصل. ابعته تاني، ومش هيتكرر مرتين.';
    return SERVER_TEXT[error.code] ?? 'السيرفر رفض الأمر ومفيش حاجة اتغيرت. راجع البيانات وجرب تاني.';
  }
  return 'حصل عطل ومفيش حاجة اتغيرت. جرب تاني.';
}

interface EventSubject {
  readonly customerName: string;
  readonly courierName?: string;
}

/** What the admin should hear about an order someone else moved; null when the list says enough. */
export function eventText(kind: string, { customerName, courierName = 'المندوب' }: EventSubject): string | null {
  switch (kind) {
    case 'decline_offer':
      return `${courierName} رفض طلب ${customerName}. اختار مندوب تاني.`;
    case 'expire_offer':
      return `${courierName} مردش على طلب ${customerName}. اختار مندوب تاني.`;
    case 'accept_offer':
      return `${courierName} وافق على طلب ${customerName}.`;
    case 'answer_clarification':
      return `${customerName} رد على سؤالك.`;
    case 'mark_delivered':
      return `طلب ${customerName} اتسلم.`;
    default:
      return null;
  }
}

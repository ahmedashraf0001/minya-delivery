import type { OrderStatus, PaymentMethod } from '../../features/orders/types';

// Western-digit formatters per docs/VISUAL_RULES.md (money is integer piastres).

export function formatMoneyPiastres(piastres: number): string {
  const egp = piastres / 100;
  const formatted = Number.isInteger(egp) ? String(egp) : egp.toFixed(2).replace(/\.?0+$/, '');
  return `${formatted} ج.م`;
}

export function formatDistanceM(metres: number): string {
  const rounded = Math.max(0, Math.round(metres));
  if (rounded >= 1000) {
    return `${(rounded / 1000).toFixed(1)} كم`;
  }
  return `${rounded} م`;
}

export function formatWaitingMin(minutes: number): string {
  return `${Math.max(0, Math.round(minutes))} د`;
}

function formatClockTime(unixMs: number): string {
  const d = new Date(unixMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatLastSeen(unixMs: number): string {
  return `آخر ظهور ${formatClockTime(unixMs)}`;
}

export function formatWaitingAdminCount(count: number): string {
  if (count === 0) return '0 مستنيينك';
  if (count === 1) return '1 مستنيك';
  return `${count} مستنيينك`;
}

export function formatPaymentMethod(method: PaymentMethod): string {
  if (method === 'vodafone_cash') return 'فودافون كاش';
  if (method === 'instapay') return 'إنستا باي';
  return 'كاش عند الاستلام';
}

export function formatOrderStatusLabel(status: OrderStatus): string {
  switch (status) {
    case 'offered':
      return 'معروض على مندوب';
    case 'accepted':
      return 'المندوب وافق';
    case 'at_source':
      return 'عند المحل';
    case 'price_pending':
      return 'في انتظار تأكيد السعر';
    case 'purchased':
      return 'تم الشراء';
    case 'on_the_way':
      return 'في الطريق';
    case 'arrived':
      return 'وصل للعميل';
    default:
      return status;
  }
}

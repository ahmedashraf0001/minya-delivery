// The courier's and the customer's reports on an order, in the office's words.

const FLAG_LABEL: Record<string, string> = {
  shop_closed: 'المحل مقفول',
  item_missing: 'الحاجة مش موجودة',
  bought_elsewhere: 'اشترى من محل تاني',
  no_answer: 'الزبون مبيردّش',
  no_receipt: 'مفيش فاتورة',
  address_changed: 'غيّر مكان التسليم',
  customer_absent: 'الزبون مش موجود',
  far_from_shop: 'بعيد عن المحل',
  other: 'مشكلة تانية',
  not_received: 'الزبون بيقول إنه مستلمش',
};

export function flagLabel(kind: string): string {
  return FLAG_LABEL[kind] ?? kind;
}

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PrimaryButton } from '../../shared/ui/PrimaryButton';
import { formatDistanceM, formatMoneyPiastres } from '../../shared/ui/format';
import type { CourierListItem } from '../couriers/types';
import type { SendOrderCommand } from '../orders/commands';
import { getOrderGroup } from '../orders/grouping';
import type { ColumnLoadState, OrderItem, OrderPhotos } from '../orders/types';
import { ProgressContent } from './ProgressContent';
import { ReasonForm } from './ReasonForm';
import { reasonChoices } from './reasonActions';
import { ReviewContent } from './ReviewContent';
import './OrderTray.css';

interface OrderTrayProps {
  readonly order: OrderItem;
  readonly state?: ColumnLoadState;
  readonly submitting?: boolean;
  /** Why the last decision did not go through. */
  readonly problem?: string | null;
  readonly photos?: OrderPhotos | null;
  readonly couriers: readonly CourierListItem[];
  readonly selectedCourierId: string | null;
  readonly serverNow?: () => number;
  readonly onSelectCourier?: (courierId: string) => void;
  readonly onCommand: SendOrderCommand;
  readonly onResolveFlag?: (flagId: string) => Promise<void>;
  readonly onRetry?: () => void;
  readonly onHeightChange?: (clearancePx: number) => void;
}

const TRAY_BOTTOM_GAP_PX = 20;

function courierMetaNote(courier: CourierListItem): string | null {
  if (!courier.online) return 'مفيش إشارة';
  if (courier.status === 'busy') return 'مشغول';
  if (courier.floatInsufficient && courier.cashFloatPiastres !== undefined) {
    return `معاه ${formatMoneyPiastres(courier.cashFloatPiastres)} (أقل)`;
  }
  if (courier.cashFloatPiastres !== undefined) {
    return `معاه ${formatMoneyPiastres(courier.cashFloatPiastres)}`;
  }
  return null;
}

function courierDistance(courier: CourierListItem): string {
  return courier.distanceM === null ? 'مكانه مش معروف' : formatDistanceM(courier.distanceM);
}

export function OrderTray({
  order,
  state = 'ready',
  submitting = false,
  problem = null,
  photos = null,
  couriers,
  selectedCourierId,
  serverNow = Date.now,
  onSelectCourier,
  onCommand,
  onResolveFlag,
  onRetry,
  onHeightChange,
}: OrderTrayProps) {
  const trayRef = useRef<HTMLElement | null>(null);
  const [othersOpenForOrderId, setOthersOpenForOrderId] = useState<string | null>(null);
  const othersOpen = othersOpenForOrderId === order.id;

  const onHeightChangeRef = useRef(onHeightChange);
  useEffect(() => {
    onHeightChangeRef.current = onHeightChange;
  }, [onHeightChange]);

  // Report rendered height (+ bottom gap) synchronously on layout and whenever tray resizes
  useLayoutEffect(() => {
    const el = trayRef.current;
    if (!el) return;

    const emit = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 0) {
        onHeightChangeRef.current?.(h + TRAY_BOTTOM_GAP_PX);
      }
    };

    emit();
    const ro = new ResizeObserver(emit);
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, []);

  const group = getOrderGroup(order.status);
  const top3 = couriers.slice(0, 3);
  const others = couriers.slice(3);
  const selectedCourier = couriers.find((c) => c.id === selectedCourierId) ?? null;

  const isOffline = state === 'offline';
  const canOffer = order.allowedActions?.includes('offer') ?? false;
  const cancelChoice = reasonChoices(order).find((c) => c.action === 'cancel');
  const [cancelForOrderId, setCancelForOrderId] = useState<string | null>(null);

  return (
    <section
      ref={trayRef}
      className="order-tray"
      aria-label={`تفاصيل طلب ${order.customerName}`}
      data-testid="order-tray"
    >
      {problem ? (
        <p className="order-tray__problem" role="alert" data-testid="tray-problem">
          {problem}
        </p>
      ) : null}
      {state === 'loading' ? (
        <div key={`${order.id}-loading`} className="order-tray__content" role="status" aria-busy="true">
          <div className="order-tray__head">
            <h2 className="order-tray__question">
              {group === 'needs_courier'
                ? `مين ياخد طلب ${order.customerName}؟`
                : `طلب ${order.customerName}`}
            </h2>
          </div>
          <div className="order-tray__skeleton-row" aria-hidden="true">
            <div className="order-tray__skel" />
            <div className="order-tray__skel" />
            <div className="order-tray__skel" />
            <div className="order-tray__skel order-tray__skel--btn" />
          </div>
        </div>
      ) : state === 'error' ? (
        <div
          key={`${order.id}-error`}
          className="order-tray__content order-tray__notice order-tray__notice--error"
          role="alert"
        >
          <div className="order-tray__notice-body">
            <strong className="order-tray__notice-title">معرفناش نحمّل بيانات الطلب</strong>
            <span className="order-tray__notice-msg">
              حصل عطل مؤقت في الاتصال. مفيش أي أمر اتبعت، جرب تاني دلوقتي.
            </span>
          </div>
          {onRetry ? (
            <button type="button" className="order-tray__quiet-btn" onClick={onRetry}>
              حاول تاني
            </button>
          ) : null}
        </div>
      ) : group === 'needs_review' ? (
        <>
          {isOffline ? (
            <div className="order-tray__offline-strip" role="status">
              <span>مفيش اتصال بالإنترنت. التعديل والموافقة متوقفين لحد ما الاتصال يرجع.</span>
              {onRetry ? (
                <button type="button" className="order-tray__inline-retry" onClick={onRetry}>
                  تحديث
                </button>
              ) : null}
            </div>
          ) : null}
          <ReviewContent
            key={order.id}
            order={order}
            photos={photos}
            offline={isOffline}
            submitting={submitting}
            onCommand={onCommand}
          />
        </>
      ) : group === 'in_transit' ? (
        <ProgressContent
          key={order.id}
          order={order}
          offline={isOffline}
          submitting={submitting}
          serverNow={serverNow}
          onCommand={onCommand}
          {...(onResolveFlag ? { onResolveFlag } : {})}
        />
      ) : cancelChoice && cancelForOrderId === order.id ? (
        <ReasonForm
          title={`${cancelChoice.label}: ${order.customerName}`}
          label="السبب"
          placeholder="اكتب السبب..."
          submitLabel="تأكيد"
          danger
          blocked={isOffline}
          submitting={submitting}
          onClose={() => setCancelForOrderId(null)}
          onSubmit={(reason) => onCommand({ orderId: order.id, action: 'cancel', reason })}
        />
      ) : (
        <div key={`${order.id}-assign`} className="order-tray__content" data-testid="assign-tray">
          {isOffline ? (
            <div className="order-tray__offline-strip" role="status">
              <span>مفيش اتصال بالإنترنت. الإرسال متوقف لحد ما الاتصال يرجع.</span>
              {onRetry ? (
                <button type="button" className="order-tray__inline-retry" onClick={onRetry}>
                  تحديث
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="order-tray__head">
            <h2 className="order-tray__question">مين ياخد طلب {order.customerName}؟</h2>
            <span className="order-tray__distance-from">
              {order.pickupLngLat ? 'المسافة لحد المحل' : 'المسافة لحد الزبون'}
            </span>
            {cancelChoice ? (
              <button
                type="button"
                className="order-tray__others-toggle order-tray__text-btn--danger"
                disabled={isOffline || submitting}
                onClick={() => setCancelForOrderId(order.id)}
                data-testid="reason-cancel"
              >
                {cancelChoice.label}
              </button>
            ) : null}
            {canOffer && others.length > 0 ? (
              <button
                type="button"
                className="order-tray__others-toggle tabular-nums"
                aria-expanded={othersOpen}
                onClick={() =>
                  setOthersOpenForOrderId((prev) => (prev === order.id ? null : order.id))
                }
                data-testid="others-toggle"
              >
                باقي المناديب ({others.length})
              </button>
            ) : null}
          </div>

          {!canOffer ? (
            <p className="order-tray__empty-line" role="status">
              الطلب مدفوع مقدم. هيتبعت لمندوب بعد ما الدفع يتأكد.
            </p>
          ) : state === 'empty' || couriers.length === 0 ? (
            <p className="order-tray__empty-line" role="status" data-testid="tray-empty">
              مفيش مناديب متاحين دلوقتي.
            </p>
          ) : (
            <>
              <div className="order-tray__assign-grid">
                {top3.map((courier, idx) => {
                  const chosen = courier.id === selectedCourierId;
                  const note = courierMetaNote(courier);
                  return (
                    <button
                      key={courier.id}
                      type="button"
                      aria-pressed={chosen}
                      className={
                        chosen
                          ? 'courier-card courier-card--chosen'
                          : courier.eligible
                            ? 'courier-card'
                            : 'courier-card courier-card--muted'
                      }
                      onClick={onSelectCourier ? () => onSelectCourier(courier.id) : undefined}
                      data-courier-id={courier.id}
                      data-courier-rank={idx + 1}
                    >
                      <span className="courier-card__num tabular-nums" aria-hidden="true">
                        {idx + 1}
                      </span>
                      <span className="courier-card__name">{courier.name}</span>
                      <span className="courier-card__meta tabular-nums">
                        <em className="courier-card__dist">{courierDistance(courier)}</em>
                        {note ? <span className="courier-card__note">{note}</span> : null}
                      </span>
                    </button>
                  );
                })}

                <div className="order-tray__cta">
                  <PrimaryButton
                    disabled={
                      isOffline ||
                      submitting ||
                      !selectedCourier ||
                      !selectedCourier.eligible
                    }
                    aria-busy={submitting || undefined}
                    onClick={() => {
                      if (selectedCourier && selectedCourier.eligible && !submitting) {
                        void onCommand({ orderId: order.id, action: 'offer', courierId: selectedCourier.id });
                      }
                    }}
                    data-testid="primary-assign-btn"
                  >
                    {submitting
                      ? 'بنبعت...'
                      : selectedCourier
                        ? selectedCourier.eligible
                          ? `ابعت ل${selectedCourier.name}`
                          : `${selectedCourier.name} غير متاح`
                        : 'اختار مندوب'}
                  </PrimaryButton>
                </div>
              </div>

              {othersOpen && others.length > 0 ? (
                <div className="order-tray__others-grid" data-testid="others-list">
                  {others.map((courier) => {
                    const chosen = courier.id === selectedCourierId;
                    const note = courierMetaNote(courier);
                    return (
                      <button
                        key={courier.id}
                        type="button"
                        aria-pressed={chosen}
                        className={
                          chosen
                            ? 'courier-card courier-card--plain courier-card--chosen'
                            : courier.eligible
                              ? 'courier-card courier-card--plain'
                              : 'courier-card courier-card--plain courier-card--muted'
                        }
                        onClick={onSelectCourier ? () => onSelectCourier(courier.id) : undefined}
                        data-courier-id={courier.id}
                      >
                        <span className="courier-card__name">{courier.name}</span>
                        <span className="courier-card__meta tabular-nums">
                          <em className="courier-card__dist">{courierDistance(courier)}</em>
                          {note ? <span className="courier-card__note">{note}</span> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </>
          )}
        </div>
      )}
    </section>
  );
}

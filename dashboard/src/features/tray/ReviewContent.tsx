import { useId, useState } from 'react';
import { PrimaryButton } from '../../shared/ui/PrimaryButton';
import { formatPaymentMethod } from '../../shared/ui/format';
import type { SendOrderCommand } from '../orders/commands';
import type { OrderItem, OrderPhotos } from '../orders/types';
import { ReasonForm } from './ReasonForm';

function piastresToEgpInput(piastres?: number): string {
  if (piastres === undefined) return '';
  const egp = piastres / 100;
  return Number.isInteger(egp) ? String(egp) : egp.toFixed(2).replace(/\.?0+$/, '');
}

function egpInputToPiastres(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

interface MoneyFieldProps {
  readonly label: string;
  readonly value: string;
  readonly min: string;
  readonly onChange: (value: string) => void;
  readonly testId: string;
}

function MoneyField({ label, value, min, onChange, testId }: MoneyFieldProps) {
  const id = useId();
  return (
    <div className="order-tray__field">
      <label htmlFor={id} className="order-tray__label">
        {label}
      </label>
      <div className="order-tray__money-box">
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={min}
          step="any"
          className="order-tray__money-input tabular-nums"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          data-testid={testId}
        />
        <span className="order-tray__unit" aria-hidden="true">
          ج.م
        </span>
      </div>
    </div>
  );
}

interface ReviewContentProps {
  readonly order: OrderItem;
  readonly photos: OrderPhotos | null;
  readonly offline: boolean;
  readonly submitting: boolean;
  readonly onCommand: SendOrderCommand;
}

export function ReviewContent({ order, photos, offline, submitting, onCommand }: ReviewContentProps) {
  const [form, setForm] = useState<'ask' | 'refuse' | null>(null);
  const [feeInput, setFeeInput] = useState(() => piastresToEgpInput(order.deliveryFeePiastres));
  const [budgetInput, setBudgetInput] = useState(() => piastresToEgpInput(order.budgetPiastres));

  const allows = (action: string) => order.allowedActions?.includes(action) ?? false;
  const refusal = allows('mark_unavailable') ? 'mark_unavailable' : allows('cancel') ? 'cancel' : null;
  const blocked = offline || submitting;

  if (form) {
    const asking = form === 'ask';
    return (
      <ReasonForm
        title={asking ? `اسأل ${order.customerName}` : `رفض طلب ${order.customerName}`}
        label={asking ? 'سؤالك للزبون' : 'سبب الرفض'}
        placeholder={asking ? 'اكتب سؤالك بوضوح...' : 'اكتب السبب للزبون...'}
        submitLabel={asking ? 'ابعت السؤال' : 'تأكيد الرفض'}
        danger={!asking}
        blocked={offline}
        submitting={submitting}
        onClose={() => setForm(null)}
        onSubmit={async (note) => {
          if (asking) return onCommand({ orderId: order.id, action: 'ask_clarification', question: note });
          return refusal ? onCommand({ orderId: order.id, action: refusal, reason: note }) : false;
        }}
      />
    );
  }

  const feePiastres = egpInputToPiastres(feeInput);
  const budgetPiastres = egpInputToPiastres(budgetInput);
  const amountsReady = feePiastres !== null && budgetPiastres !== null && budgetPiastres > 0;

  return (
    <div className="order-tray__content order-tray__review" data-testid="review-tray">
      <div className="order-tray__review-info">
        <h2 className="order-tray__review-title" data-testid="review-title">
          {order.requestSummary || order.placeName}
        </h2>
        {photos && photos.urls.length > 0 ? (
          <div className="order-tray__photos" data-testid="review-photos">
            {photos.urls.map((url, i) => (
              <a key={url} href={url} target="_blank" rel="noreferrer" aria-label={`افتح صورة ${i + 1}`}>
                <img src={url} alt="" />
              </a>
            ))}
          </div>
        ) : null}
        {photos?.unavailable ? <p className="order-tray__hint">الطلب معاه صور، ومعرفناش نفتحها دلوقتي.</p> : null}
        <dl className="order-tray__facts">
          <dt>الزبون</dt>
          <dd>
            {order.customerName}
            {order.customerPhone ? (
              <a className="order-tray__call" href={`tel:${order.customerPhone}`} data-testid="call-customer">
                كلّمه
              </a>
            ) : null}
          </dd>
          <dt>الشراء من</dt>
          <dd>{order.placeName}</dd>
          {order.deliveryAddress ? (
            <>
              <dt>التوصيل</dt>
              <dd>{order.deliveryAddress}</dd>
            </>
          ) : null}
          {order.paymentMethod ? (
            <>
              <dt>الدفع</dt>
              <dd>{formatPaymentMethod(order.paymentMethod)}</dd>
            </>
          ) : null}
          {order.question ? (
            <>
              <dt>سألته</dt>
              <dd>{order.question}</dd>
              <dt>رده</dt>
              <dd data-testid="review-answer">{order.answer ?? 'لسه مردش'}</dd>
            </>
          ) : null}
        </dl>
      </div>

      <form
        className="order-tray__review-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (blocked) return;
          if (allows('start_review')) void onCommand({ orderId: order.id, action: 'start_review' });
          else if (allows('approve') && amountsReady) {
            void onCommand({
              orderId: order.id,
              action: 'approve',
              deliveryFeePiastres: feePiastres,
              budgetPiastres,
            });
          }
        }}
      >
        {allows('start_review') ? (
          <PrimaryButton
            type="submit"
            disabled={blocked}
            aria-busy={submitting || undefined}
            data-testid="review-start-btn"
          >
            {submitting ? 'ثانية واحدة...' : 'ابدأ المراجعة'}
          </PrimaryButton>
        ) : (
          <>
            <div className="order-tray__fields">
              <MoneyField
                label="الميزانية"
                min="1"
                value={budgetInput}
                onChange={setBudgetInput}
                testId="review-budget-input"
              />
              <MoneyField
                label="التوصيل"
                min="0"
                value={feeInput}
                onChange={setFeeInput}
                testId="review-fee-input"
              />
            </div>
            {allows('approve') ? (
              <PrimaryButton
                type="submit"
                disabled={blocked || !amountsReady}
                aria-busy={submitting || undefined}
                data-testid="review-approve-btn"
              >
                {submitting ? 'بنوافق...' : 'وافق على الطلب'}
              </PrimaryButton>
            ) : order.needsClarification ? (
              <p className="order-tray__hint" role="status">
                مستنيين رد {order.customerName} على سؤالك.
              </p>
            ) : null}
          </>
        )}

        <div className="order-tray__alt">
          {allows('ask_clarification') ? (
            <button
              type="button"
              className="order-tray__text-btn"
              onClick={() => setForm('ask')}
              disabled={blocked}
              data-testid="review-ask-btn"
            >
              اسأل {order.customerName}
            </button>
          ) : null}
          {refusal ? (
            <button
              type="button"
              className="order-tray__text-btn order-tray__text-btn--danger"
              onClick={() => setForm('refuse')}
              disabled={blocked}
              data-testid="review-refuse-btn"
            >
              ارفض الطلب
            </button>
          ) : null}
        </div>
      </form>
    </div>
  );
}

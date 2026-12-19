import { Fragment, useState, type ReactNode } from 'react';
import {
  BY_WORD,
  cairoTime,
  egpNumber,
  FINE_WORD,
  formatEgp,
  GROUP_TEXT,
  KIND_PILL,
  leftCount,
  ruleText,
} from './dayCount';
import { stateLabel } from './labels';
import type { DayCount, DayCourier, DayOrder, DayTotals, ReviewGroupId, ReviewItem } from './sectionsApi';
import { Pill, Segmented } from './SectionUi';

const PATHS = {
  prev: <path d="M9 6l6 6-6 6" />,
  next: <path d="M15 6l-6 6 6 6" />,
  down: <path d="M6 9l6 6 6-6" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  print: (
    <>
      <path d="M7 9V3h10v6" />
      <rect x="3" y="9" width="18" height="8" rx="2" />
      <path d="M7 14h10v7H7z" />
    </>
  ),
  download: <path d="M12 4v11M7 10l5 5 5-5M4 20h16" />,
  plus: <path d="M12 5v14M5 12h14" />,
  done: <path d="M5 12l4.5 4.5L19 7" />,
} as const;

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="dc-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

export function Tick() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

function Money({ piastres }: { piastres: number }) {
  return (
    <b>
      {egpNumber(piastres)} <small>ج.م</small>
    </b>
  );
}

// ---- totals --------------------------------------------------------------------------------------------

export function TotalsRow({ t }: { t: DayTotals }) {
  return (
    <div className="dc-grid dc-g5" data-testid="day-totals">
      <div className="dc-card dc-stat">
        <span>طلبات</span>
        <b>{t.orders}</b>
        <div className="dc-split">
          <span><strong>{t.delivered}</strong> اتسلّم</span>
          <span><strong>{t.cancelled}</strong> اتلغى</span>
          <span><strong>{t.no_courier}</strong> مفيش مندوب</span>
          <span><strong>{t.open}</strong> لسه مفتوح</span>
        </div>
      </div>
      <div className="dc-card dc-stat">
        <span>مشتريات المناديب</span>
        <Money piastres={t.bought_piastres} />
        <div className="dc-split"><span>من جيبهم للمحلات</span></div>
      </div>
      <div className="dc-card dc-stat">
        <span>التوصيل</span>
        <Money piastres={t.fees_piastres} />
        <div className="dc-split"><span>على {t.delivered} طلب اتسلّم</span></div>
      </div>
      <div className="dc-card dc-stat">
        <span>نصيب المكتب</span>
        <Money piastres={t.office_share_piastres} />
        <div className="dc-split"><span>عند المناديب للمكتب</span></div>
      </div>
      <div className="dc-card dc-stat">
        <span>الغرامات</span>
        <Money piastres={t.fines_paid_piastres + t.fines_due_piastres} />
        <div className="dc-split">
          <span><strong>{egpNumber(t.fines_paid_piastres)}</strong> اتحصّلت</span>
          <span className="r"><strong>{egpNumber(t.fines_due_piastres)}</strong> لسه</span>
        </div>
      </div>
    </div>
  );
}

// ---- couriers ------------------------------------------------------------------------------------------

function StateCell({ o }: { o: DayOrder }) {
  const pill = KIND_PILL[o.kind];
  return <Pill tone={pill.tone}>{pill.text ?? stateLabel(o.state)}</Pill>;
}

function NoteCell({ o, today }: { o: DayOrder; today: boolean }) {
  const notes: ReactNode[] = [];
  if (o.price_by) notes.push(<span className="dc-tag">السعر {BY_WORD[o.price_by]}</span>);
  if (o.kind === 'delivered' && !o.has_receipt) notes.push(<span className="dc-tag dc-tag--r">من غير صورة فاتورة</span>);
  if (o.paid_cancel && !o.fine) {
    notes.push(<span className="dc-tag">{today ? 'أول إلغاء النهارده' : 'أول إلغاء في اليوم'} · من غير غرامة</span>);
  }
  if (o.fine && o.fine.status !== 'forgiven') {
    notes.push(
      <span className={o.fine.status === 'due' ? 'dc-tag dc-tag--r' : 'dc-tag'}>
        غرامة {formatEgp(o.fine.amount_piastres)} · {FINE_WORD[o.fine.status]}
      </span>
    );
  } else if (o.fine) {
    notes.push(<span className="dc-tag">غرامة {formatEgp(o.fine.amount_piastres)} · {FINE_WORD.forgiven}</span>);
  }
  if (o.kind === 'price_refused' && o.price_piastres !== null) {
    notes.push(<span className="dc-tag">السعر كان {formatEgp(o.price_piastres)}</span>);
  }
  if (notes.length === 0) return <span className="dc-tag">—</span>;
  return (
    <>
      {notes.map((n, i) => (
        <Fragment key={i}>
          {i > 0 ? ' · ' : null}
          {n}
        </Fragment>
      ))}
    </>
  );
}

function CourierOrders({ c, today }: { c: DayCourier; today: boolean }) {
  return (
    <tr className="dc-subrow">
      <td colSpan={9}>
        <div className="dc-subbox">
          <table className="dc-table">
            <thead>
              <tr>
                <th>الساعة</th>
                <th>الطلب</th>
                <th>العميل</th>
                <th>الحالة</th>
                <th className="n">اشترى بـ</th>
                <th className="n">التوصيل</th>
                <th className="n">نصيب المكتب</th>
                <th>ملاحظة</th>
              </tr>
            </thead>
            <tbody>
              {c.orders.map((o) => {
                const done = o.kind === 'delivered';
                return (
                  <tr key={o.id}>
                    <td className="tabular-nums">{cairoTime(o.created_at)}</td>
                    <td>
                      <span className="dc-id">#{o.code}</span>
                    </td>
                    <td>{o.customer_name ?? '—'}</td>
                    <td>
                      <StateCell o={o} />
                    </td>
                    <td className="n">{done && o.price_piastres !== null ? formatEgp(o.price_piastres) : '—'}</td>
                    <td className="n">{done ? formatEgp(o.fee_piastres) : '—'}</td>
                    <td className="n">{done ? formatEgp(o.office_share_piastres) : '—'}</td>
                    <td>
                      <NoteCell o={o} today={today} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </td>
    </tr>
  );
}

export function CouriersCard({ doc }: { doc: DayCount }) {
  const [open, setOpen] = useState<string | null>(null);
  const t = doc.totals;
  return (
    <div className="dc-card" data-testid="day-couriers">
      <h2>
        حساب كل مندوب <i>دوس على مندوب تشوف طلباته {doc.today ? 'النهارده' : 'في اليوم ده'}</i>
      </h2>
      {doc.couriers.length === 0 ? (
        <p className="dc-empty-day">مفيش مندوب شال طلب {doc.today ? 'النهارده لسه' : 'في اليوم ده'}.</p>
      ) : (
        <table className="dc-table">
          <thead>
            <tr>
              <th>المندوب</th>
              <th>الحساب</th>
              <th className="n">طلبات اتسلّمت</th>
              <th className="n">اشترى بـ</th>
              <th className="n">حصّل من العملا</th>
              <th className="n">التوصيل</th>
              <th className="n">نصيب المكتب</th>
              <th className="n">غرامات حصّلها</th>
              <th className="n">الإجمالي المطلوب منه</th>
            </tr>
          </thead>
          <tbody>
            {doc.couriers.map((c) => {
              const on = open === c.courier_id;
              const toggle = () => setOpen(on ? null : c.courier_id);
              return (
                <Fragment key={c.courier_id}>
                  <tr
                    className={on ? 'c on' : 'c'}
                    tabIndex={0}
                    aria-expanded={on}
                    onClick={toggle}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggle();
                      }
                    }}
                  >
                    <td>
                      <span className="dc-who">
                        <Icon name="next" />
                        {c.name ?? 'مندوب من غير اسم'}
                      </span>
                    </td>
                    <td>
                      <span className="dc-tag">
                        {ruleText(c.rule)}
                        {c.rule.own ? ' · خاص' : ''}
                      </span>
                    </td>
                    <td className="n">{c.delivered}</td>
                    <td className="n">{formatEgp(c.bought_piastres)}</td>
                    <td className="n">{formatEgp(c.collected_piastres)}</td>
                    <td className="n">{formatEgp(c.fees_piastres)}</td>
                    <td className="n">{formatEgp(c.office_share_piastres)}</td>
                    <td className="n">{c.fines_collected_piastres ? formatEgp(c.fines_collected_piastres) : '—'}</td>
                    <td className="n owe">{formatEgp(c.owed_piastres)}</td>
                  </tr>
                  {on ? <CourierOrders c={c} today={doc.today} /> : null}
                </Fragment>
              );
            })}
            <tr className="tot">
              <td>الإجمالي</td>
              <td />
              <td className="n">{t.delivered}</td>
              <td className="n">{formatEgp(t.bought_piastres)}</td>
              <td className="n">{formatEgp(t.collected_piastres)}</td>
              <td className="n">{formatEgp(t.fees_piastres)}</td>
              <td className="n">{formatEgp(t.office_share_piastres)}</td>
              <td className="n">{formatEgp(t.fines_collected_piastres)}</td>
              <td className="n">{formatEgp(t.owed_piastres)}</td>
            </tr>
          </tbody>
        </table>
      )}
      <p className="dc-note">
        المندوب بيدفع للمحل من جيبه وبيحصّل التمن والتوصيل من العميل، فاللي عليه للمكتب هو نصيب المكتب من التوصيل
        والغرامات اللي حصّلها.
      </p>
    </div>
  );
}

// ---- review --------------------------------------------------------------------------------------------

export type ReviewFilter = 'left' | 'all';

export interface ReviewActions {
  readonly onTick: (item: ReviewItem, group: ReviewGroupId, done: boolean) => void;
  readonly onSettle: (fineId: string, status: 'paid' | 'forgiven') => void;
  /** The fine being settled now, and what went wrong with the last try. */
  readonly settling: string | null;
  readonly settleProblem: { fineId: string; text: string } | null;
}

function Amount({ group, item }: { group: ReviewGroupId; item: ReviewItem }) {
  const a = item.amount_piastres;
  switch (group) {
    case 'price_refused':
      return (
        <div className="dc-it__amt">
          <small>السعر</small>
          {a === null ? '—' : formatEgp(a)}
        </div>
      );
    case 'cancelled_at_shop':
      if (a !== null) {
        return (
          <div className="dc-it__amt">
            <small>غرامة</small>
            {formatEgp(a)}
          </div>
        );
      }
      return (
        <div className="dc-it__amt">
          <small>{item.paid_cancel ? 'أول مرة' : item.end_actor === 'admin' ? 'لغاه المكتب' : 'من غير دفع'}</small>
          من غير غرامة
        </div>
      );
    case 'fine_due':
      return <div className="dc-it__amt dc-it__amt--r">{a === null ? '—' : formatEgp(a)}</div>;
    case 'open':
      return (
        <div className="dc-it__amt">
          <small>من {cairoTime(item.created_at)}</small>
          {stateLabel(item.state)}
        </div>
      );
    default:
      return <div className="dc-it__amt">{a === null ? '—' : formatEgp(a)}</div>;
  }
}

function Item({ group, item, actions }: { group: ReviewGroupId; item: ReviewItem; actions: ReviewActions }) {
  const fine = item.fine;
  const problem = fine && actions.settleProblem?.fineId === fine.id ? actions.settleProblem.text : null;
  return (
    <div className={item.done ? 'dc-it dc-it--ok' : 'dc-it'}>
      <div className="dc-it__l">
        <b>
          <span className="dc-id">#{item.code}</span> · {item.customer_name ?? 'عميل من غير اسم'}
        </b>
        <span>
          {item.courier_name ?? 'من غير مندوب'} · {cairoTime(item.created_at)}
          {item.by === 'whatsapp' ? ' · بالواتساب' : ''}
        </span>
      </div>
      <Amount group={group} item={item} />
      <button
        type="button"
        className="dc-chk"
        aria-pressed={item.done}
        onClick={() => actions.onTick(item, group, !item.done)}
      >
        <i>{item.done ? <Tick /> : null}</i>
        اتراجع
      </button>
      {group === 'fine_due' && fine ? (
        <div className="dc-it__fx">
          <button type="button" disabled={actions.settling === fine.id} onClick={() => actions.onSettle(fine.id, 'paid')}>
            اتدفعت
          </button>
          <button
            type="button"
            className="no"
            disabled={actions.settling === fine.id}
            onClick={() => actions.onSettle(fine.id, 'forgiven')}
          >
            سامحه
          </button>
          {problem ? <em role="alert">{problem}</em> : null}
        </div>
      ) : null}
    </div>
  );
}

export function ReviewSection({ doc, actions }: { doc: DayCount; actions: ReviewActions }) {
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const all = doc.review.reduce((n, g) => n + g.items.length, 0);
  const left = doc.review.reduce((n, g) => n + leftCount(g.items), 0);
  return (
    <section aria-label="محتاج مراجعة" data-testid="day-review">
      <div className="dc-sec-h">
        <div>
          <h2>محتاج مراجعة</h2>
          <p>حاجات حصلت {doc.today ? 'النهارده' : 'في اليوم ده'} محتاجة عين المكتب. علّم «اتراجع» على اللي شفته.</p>
        </div>
        <div className="dc-seg">
          <Segmented
            label="اللي يظهر"
            options={[
              { value: 'left', label: `اللي لسه ${left}` },
              { value: 'all', label: `الكل ${all}` },
            ]}
            value={filter}
            onChange={setFilter}
          />
        </div>
      </div>
      <div className="dc-grid dc-g3">
        {doc.review.map((g) => {
          const text = GROUP_TEXT[g.group];
          const n = leftCount(g.items);
          const shown = filter === 'all' ? g.items : g.items.filter((i) => !i.done);
          return (
            <div key={g.group} className="dc-card dc-grp" data-testid={`review-${g.group}`}>
              <h2>
                {text.title}
                <span className={n ? 'dc-cnt' : 'dc-cnt dc-cnt--zero'}>{n}</span>
              </h2>
              {text.hint ? <p className="dc-hint">{text.hint}</p> : null}
              {shown.length > 0 ? (
                shown.map((item) => <Item key={item.order_id} group={g.group} item={item} actions={actions} />)
              ) : (
                <div className="dc-empty">
                  {g.items.length > 0 ? 'كله اتراجع' : doc.today ? 'مفيش حاجة النهارده' : 'مفيش حاجة في اليوم ده'}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

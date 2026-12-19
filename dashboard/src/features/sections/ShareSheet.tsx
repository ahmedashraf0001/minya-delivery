import { useEffect, useRef, useState } from 'react';
import { cairoToday, formatEgp, parseShareInput, ruleText, shareOf } from './dayCount';
import { Icon, Tick } from './DayCountParts';
import type { ShareChange, ShareMode, ShareRule, ShareSettings } from './sectionsApi';

/** Whose share is being edited: the city's, a courier's override, or a new override (courier not picked yet). */
type Target = { kind: 'city' } | { kind: 'courier'; id: string | null };

const EXAMPLE_FEE = 2000;

function textOf(rule: ShareRule): string {
  if (rule.mode === 'percent') return String(rule.value);
  if (rule.mode === 'fixed') return String(rule.value / 100);
  return '';
}

const OPTIONS: readonly { mode: ShareMode; label: string }[] = [
  { mode: 'percent', label: 'نسبة من التوصيل' },
  { mode: 'fixed', label: 'مبلغ ثابت على كل طلب' },
  { mode: 'none', label: 'مفيش' },
];

export function ShareSheet({
  share,
  onSave,
  onClose,
}: {
  share: ShareSettings;
  /** Resolves when the server took the change; rejects when nothing changed. */
  onSave: (change: ShareChange) => Promise<unknown>;
  onClose: () => void;
}) {
  const [target, setTarget] = useState<Target>({ kind: 'city' });
  const [mode, setMode] = useState<ShareMode>(share.city.mode);
  const [text, setText] = useState(textOf(share.city));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const edit = (next: Target, rule: ShareRule) => {
    setTarget(next);
    setMode(rule.mode);
    setText(textOf(rule));
    setProblem(null);
  };

  const value = mode === 'none' ? 0 : parseShareInput(mode, text);
  const rule: ShareRule | null = value === null ? null : { mode, value };
  const courierPicked = target.kind === 'city' || target.id !== null;
  const canSave = rule !== null && courierPicked && !busy;
  const nameOf = (id: string) => share.couriers.find((c) => c.id === id)?.name ?? share.overrides.find((o) => o.courier_id === id)?.name ?? 'مندوب';
  const free = share.couriers.filter((c) => !share.overrides.some((o) => o.courier_id === c.id));
  const today = cairoToday();

  const run = async (change: ShareChange, closeAfter: boolean) => {
    setBusy(true);
    setProblem(null);
    try {
      await onSave(change);
      if (closeAfter) onClose();
      else edit({ kind: 'city' }, share.city);
    } catch {
      setProblem('متحفظش، ومفيش حاجة اتغيّرت. حاول تاني.');
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    if (!canSave || rule === null) return;
    const change: ShareChange = {
      mode,
      ...(mode === 'none' ? {} : { value: rule.value }),
      ...(target.kind === 'courier' && target.id ? { courierId: target.id } : {}),
    };
    void run(change, true);
  };

  const share20 = rule ? shareOf(rule, EXAMPLE_FEE) : 0;

  return (
    <>
      <div className="dc-scrim" onClick={onClose} aria-hidden="true" />
      <aside className="dc-sheet" role="dialog" aria-modal="true" aria-label="نصيب المكتب" data-testid="share-sheet">
        <div className="dc-sheet__top">
          <div>
            <h2>نصيب المكتب</h2>
            <p>
              من رسوم توصيل كل طلب بيتسلّم
              {share.city_name ? ` · ${share.city_name}` : ''}
            </p>
          </div>
          <button ref={closeRef} type="button" className="dc-x" aria-label="اقفل" onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        <div className="dc-sheet__body">
          {target.kind === 'city' ? (
            <h3>
              للمدينة كلها<i>التغيير بيتحسب على الطلبات الجديدة بس</i>
            </h3>
          ) : (
            <h3>
              {target.id ? `لـ${nameOf(target.id)}` : 'لمندوب معيّن'}
              <i>بيغطي على حساب المدينة للمندوب ده بس</i>
            </h3>
          )}
          {target.kind === 'courier' && target.id === null ? (
            <select
              className="dc-select"
              aria-label="المندوب"
              defaultValue=""
              onChange={(e) => setTarget({ kind: 'courier', id: e.target.value || null })}
            >
              <option value="" disabled>
                اختار المندوب
              </option>
              {free.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name ?? 'مندوب من غير اسم'}
                </option>
              ))}
            </select>
          ) : null}
          <div role="radiogroup" aria-label="طريقة الحساب">
            {OPTIONS.map((o) => {
              const on = o.mode === mode;
              const em =
                o.mode === 'none'
                  ? 'التوصيل كله للمندوب'
                  : on && rule
                    ? o.mode === 'percent'
                      ? `${rule.value}%`
                      : formatEgp(rule.value)
                    : null;
              return (
                <button
                  key={o.mode}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className="dc-opt"
                  onClick={() => {
                    if (o.mode !== mode) setText('');
                    setMode(o.mode);
                  }}
                >
                  <i>{on ? <Tick /> : null}</i>
                  <span>{o.label}</span>
                  {em ? <em>{em}</em> : null}
                </button>
              );
            })}
          </div>
          {mode !== 'none' ? (
            <div className="dc-field">
              <label htmlFor="share-value">{mode === 'percent' ? 'النسبة' : 'المبلغ'}</label>
              <div className={rule ? 'dc-inp' : 'dc-inp dc-inp--bad'}>
                <input
                  id="share-value"
                  value={text}
                  inputMode="decimal"
                  autoComplete="off"
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') save();
                  }}
                />
                <span>{mode === 'percent' ? '%' : 'ج.م'}</span>
              </div>
            </div>
          ) : null}
          {rule ? (
            <div className="dc-ex">
              طلب توصيله <b>{formatEgp(EXAMPLE_FEE)}</b>: المكتب <b>{formatEgp(share20)}</b> والمندوب{' '}
              <b>{formatEgp(EXAMPLE_FEE - share20)}</b>
            </div>
          ) : (
            <div className="dc-ex dc-ex--bad" role="alert">
              {mode === 'percent' ? 'اكتب نسبة من 0 لـ 100.' : 'اكتب مبلغ بالجنيه، صفر أو أكتر.'}
            </div>
          )}

          <h3>
            لمندوب معيّن<i>بيغطي على حساب المدينة للمندوب ده بس</i>
          </h3>
          {share.overrides.map((o) => {
            const editing = target.kind === 'courier' && target.id === o.courier_id;
            return (
              <div key={o.courier_id} className={editing ? 'dc-ov dc-ov--on' : 'dc-ov'}>
                <b>{o.name ?? 'مندوب من غير اسم'}</b>
                <span>
                  {ruleText(o, true)}
                  {cairoToday(new Date(o.updated_at)) === today ? ' · لسه جديد' : ''}
                </span>
                <div className="dc-ov__acts">
                  <button type="button" disabled={busy} onClick={() => edit({ kind: 'courier', id: o.courier_id }, o)}>
                    غيّر
                  </button>
                  <button
                    type="button"
                    className="no"
                    disabled={busy}
                    onClick={() => void run({ mode: 'city', courierId: o.courier_id }, false)}
                  >
                    شيل
                  </button>
                </div>
              </div>
            );
          })}
          {free.length > 0 ? (
            <button
              type="button"
              className="dc-add"
              disabled={busy}
              onClick={() => edit({ kind: 'courier', id: null }, share.city)}
            >
              <Icon name="plus" />
              مندوب بحساب مختلف
            </button>
          ) : null}
        </div>
        <div className="dc-sheet__foot">
          <button type="button" className="dc-btn dc-btn--pri" disabled={!canSave} onClick={save}>
            احفظ
          </button>
          <button type="button" className="dc-btn dc-btn--txt" onClick={onClose}>
            سيبه زي ما هو
          </button>
        </div>
        {problem ? (
          <p className="dc-problem dc-sheet__problem" role="alert">
            {problem}
          </p>
        ) : null}
      </aside>
    </>
  );
}

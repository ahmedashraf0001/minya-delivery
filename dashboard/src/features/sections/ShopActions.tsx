import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { formatDistanceM } from '../../shared/ui/format';
import { categoryLabel, SHOP_CATEGORY_LABEL } from './labels';
import type { SectionsApi, Shop, ShopPatch } from './sectionsApi';
import { mergeCandidates, metresBetween, shopErrorText } from './shopTools';

export type ShopOutcome = 'updated' | 'moved' | 'stopped' | 'merged';

interface ShopActionsProps {
  readonly api: SectionsApi;
  readonly shop: Shop;
  readonly allShops: readonly Shop[];
  readonly placing: boolean;
  readonly draft: readonly [number, number] | null;
  readonly onStartPlacing: () => void;
  readonly onStopPlacing: () => void;
  readonly onDone: (outcome: ShopOutcome, kept: Shop) => void;
  readonly onClose: () => void;
}

type Mode = 'menu' | 'edit' | 'merge' | 'stop';

const SOURCE_TEXT: Record<Shop['source'], string> = {
  person: 'ضافه مندوب أو الإدارة',
  purchase: 'اتعلّمناه من مشوار',
  open_data: 'من الداتا المفتوحة',
};

function EditForm({ shop, busy, onSave, onBack }: {
  shop: Shop;
  busy: boolean;
  onSave: (patch: ShopPatch) => void;
  onBack: () => void;
}) {
  const [name, setName] = useState(shop.name);
  const [category, setCategory] = useState(shop.category ?? 'other');
  const trimmed = name.trim();
  const valid = trimmed.length >= 2 && trimmed.length <= 80;
  const categoryChanged = category !== (shop.category ?? 'other');
  const changed = trimmed !== shop.name || categoryChanged;
  const kinds = Object.keys(SHOP_CATEGORY_LABEL);
  return (
    <form
      className="shop-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid || !changed) return;
        onSave({
          ...(trimmed !== shop.name ? { name: trimmed } : {}),
          ...(categoryChanged ? { category } : {}),
        });
      }}
    >
      <label>
        الاسم
        <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        النوع
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {categoryLabel(k)}
            </option>
          ))}
        </select>
      </label>
      {!valid ? <p className="sub">الاسم من حرفين لـ 80 حرف.</p> : null}
      <div className="shop-actions__row">
        <button type="submit" className="btn btn--ink" disabled={busy || !valid || !changed}>
          احفظ
        </button>
        <button type="button" className="btn" onClick={onBack} disabled={busy}>
          رجوع
        </button>
      </div>
    </form>
  );
}

function MergePicker({ shop, allShops, busy, onPick, onBack }: {
  shop: Shop;
  allShops: readonly Shop[];
  busy: boolean;
  onPick: (into: Shop) => void;
  onBack: () => void;
}) {
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<Shop | null>(null);
  const list = mergeCandidates(shop, allShops, text);
  if (chosen) {
    return (
      <div className="shop-form">
        <p>
          ادمج «{shop.name}» في «{chosen.name}»؟ مشتريات «{shop.name}» هتتنقل لـ «{chosen.name}»، و«{shop.name}» هيتوقف.
        </p>
        <div className="shop-actions__row">
          <button type="button" className="btn btn--ink" disabled={busy} onClick={() => onPick(chosen)}>
            ادمج
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => setChosen(null)}>
            رجوع
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="shop-form">
      <label>
        ادمجه في محل
        <input value={text} placeholder="دوّر باسم المحل" onChange={(e) => setText(e.target.value)} />
      </label>
      {list.length === 0 ? (
        <p className="sub">مفيش محل بالاسم ده.</p>
      ) : (
        <ul className="pick">
          {list.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => setChosen(s)}>
                <b>{s.name}</b>
                <span className="sub">
                  {categoryLabel(s.category)} · {formatDistanceM(metresBetween(shop, s))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn" onClick={onBack}>
        رجوع
      </button>
    </div>
  );
}

export function ShopActions({
  api,
  shop,
  allShops,
  placing,
  draft,
  onStartPlacing,
  onStopPlacing,
  onDone,
  onClose,
}: ShopActionsProps) {
  const [mode, setMode] = useState<Mode>('menu');
  const edit = useMutation({
    mutationFn: async (op: { kind: ShopOutcome; patch?: ShopPatch; into?: string }) =>
      op.kind === 'merged' && op.into
        ? { op, shop: await api.mergeShop(shop.id, op.into) }
        : { op, shop: await api.patchShop(shop.id, op.patch ?? {}) },
    onSuccess: ({ op, shop: kept }) => {
      setMode('menu');
      onStopPlacing();
      onDone(op.kind, kept);
    },
  });
  const busy = edit.isPending;
  const patch = (kind: ShopOutcome, body: ShopPatch) => edit.mutate({ kind, patch: body });
  const back = () => {
    edit.reset();
    setMode('menu');
  };

  return (
    <section className="card shop-actions" aria-label="المحل المختار">
      <header className="shop-actions__head">
        <div>
          <h2>{shop.name}</h2>
          <p className="sub">
            {categoryLabel(shop.category)} · {SOURCE_TEXT[shop.source]}
            {shop.added_by_name ? ` · ${shop.added_by_name}` : ''}
          </p>
          <p className="sub tabular-nums">
            {shop.purchases === 0 ? 'محدش اشترى منه لسه' : `اتشرى منه ${shop.purchases} مرة`}
            {' · '}
            {shop.confirmed ? 'مؤكد' : 'لسه محتاج تأكيد'}
          </p>
        </div>
        <button type="button" className="btn btn--text" onClick={onClose}>
          اقفل
        </button>
      </header>

      {placing ? (
        <div className="shop-form">
          <p>{draft ? 'ده المكان الجديد. ثبّته أو اضغط مكان تاني.' : 'اضغط على الخريطة في مكان المحل الصح.'}</p>
          <div className="shop-actions__row">
            <button
              type="button"
              className="btn btn--ink"
              disabled={busy || !draft}
              onClick={() => draft && patch('moved', { lng: draft[0], lat: draft[1] })}
            >
              ثبّت المكان
            </button>
            <button type="button" className="btn" disabled={busy} onClick={onStopPlacing}>
              سيبه
            </button>
          </div>
        </div>
      ) : mode === 'edit' ? (
        <EditForm shop={shop} busy={busy} onSave={(p) => patch('updated', p)} onBack={back} />
      ) : mode === 'merge' ? (
        <MergePicker
          shop={shop}
          allShops={allShops}
          busy={busy}
          onPick={(into) => edit.mutate({ kind: 'merged', into: into.id })}
          onBack={back}
        />
      ) : mode === 'stop' ? (
        <div className="shop-form">
          <p>وقّف «{shop.name}»؟ مش هيظهر في الاقتراحات ولا على الخريطة.</p>
          <div className="shop-actions__row">
            <button type="button" className="btn btn--danger" disabled={busy} onClick={() => patch('stopped', { active: false })}>
              وقّفه
            </button>
            <button type="button" className="btn" disabled={busy} onClick={back}>
              رجوع
            </button>
          </div>
        </div>
      ) : (
        <div className="shop-actions__row shop-actions__row--wrap">
          {!shop.confirmed ? (
            <button type="button" className="btn btn--ink" disabled={busy} onClick={() => patch('updated', { confirmed: true })}>
              أكّد
            </button>
          ) : null}
          <button type="button" className="btn" onClick={() => setMode('edit')}>
            غيّر الاسم أو النوع
          </button>
          <button type="button" className="btn" onClick={onStartPlacing}>
            حرّك
          </button>
          <button type="button" className="btn" onClick={() => setMode('merge')}>
            ادمج في…
          </button>
          <button type="button" className="btn btn--danger-text" onClick={() => setMode('stop')}>
            وقّف
          </button>
        </div>
      )}

      {edit.isError ? (
        <p className="sec-error-text" role="alert">
          {shopErrorText(edit.error)}
        </p>
      ) : null}
    </section>
  );
}

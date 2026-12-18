import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { categoryLabel } from './labels';
import type { SectionsApi, Shop } from './sectionsApi';
import type { ShopFilter } from './query';
import { PageHead, QueryGate, Segmented } from './SectionUi';
import { ShopActions, type ShopOutcome } from './ShopActions';
import { ShopsMap } from './ShopsMap';
import { learnedRecently, topPurchased } from './shopTools';

export const SHOPS_ALL_KEY = ['shops', 'all'] as const;

function ShopList({ title, shops, note, onPick }: {
  title: string;
  shops: readonly Shop[];
  note: (s: Shop) => string;
  onPick: (id: string) => void;
}) {
  return (
    <>
      <h2 className="card__h">{title}</h2>
      {shops.length === 0 ? (
        <p className="sec-empty">لسه مفيش.</p>
      ) : (
        <ul className="shop-list">
          {shops.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => onPick(s.id)}>
                <span>
                  <b>{s.name}</b>
                  <span className="sub">
                    {categoryLabel(s.category)}
                    {s.added_by_name ? ` · ضافه ${s.added_by_name}` : ''}
                  </span>
                </span>
                <span className="n tabular-nums">{note(s)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const timesText = (n: number) => (n === 1 ? 'مرة' : n === 2 ? 'مرتين' : `${n} مرات`);

export function ShopsPage({ api }: { api: SectionsApi }) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<ShopFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [draft, setDraft] = useState<readonly [number, number] | null>(null);
  const [now] = useState(Date.now);

  const all = useQuery({
    queryKey: SHOPS_ALL_KEY,
    queryFn: ({ signal }) => api.getShops('all', '', signal),
    refetchInterval: 5 * 60_000,
  });
  const filtered = useQuery({
    queryKey: ['shops', filter],
    queryFn: ({ signal }) => api.getShops(filter, '', signal),
    enabled: filter !== 'all',
    placeholderData: keepPreviousData,
  });

  const everyShop = useMemo(() => all.data?.shops ?? [], [all.data]);
  const shown = useMemo(
    () => (filter === 'all' ? everyShop : (filtered.data?.shops ?? [])),
    [filter, everyShop, filtered.data]
  );
  const selected = selectedId ? (everyShop.find((s) => s.id === selectedId) ?? null) : null;
  const counts = all.data?.counts;

  const select = (id: string | null) => {
    setSelectedId(id);
    setPlacing(false);
    setDraft(null);
  };

  const done = (outcome: ShopOutcome, kept: Shop) => {
    setDraft(null);
    if (outcome === 'stopped') setSelectedId(null);
    else setSelectedId(kept.id);
    void queryClient.invalidateQueries({ queryKey: ['shops'] });
  };

  return (
    <div className="sec-page">
      <PageHead
        title="المحلات"
        hint="اللي النظام اتعلّمه من المناديب، واللي لسه محتاج تأكيد"
        control={
          <Segmented
            label="المحلات"
            options={[
              { value: 'all', label: 'كله' },
              { value: 'unconfirmed', label: `محتاج تأكيد${counts ? ` ${counts.unconfirmed}` : ''}` },
              { value: 'new', label: `جديد الأسبوع ده${counts ? ` ${counts.new}` : ''}` },
            ]}
            value={filter}
            onChange={(f) => {
              setFilter(f);
              select(null);
            }}
          />
        }
      />
      <QueryGate query={all} rows={6}>
        {(data) => (
          <div className="grid g3">
            <div className="card">
              <h2 className="card__h">
                على الخريطة <i className="tabular-nums">{shown.length} محل</i>
              </h2>
              <ShopsMap
                shops={shown}
                fitKey={filter !== 'all' && filtered.isPlaceholderData ? null : filter}
                selectedId={selectedId}
                onSelect={select}
                placing={placing}
                draft={draft}
                onPlace={(lng, lat) => setDraft([lng, lat])}
              />
              <div className="legend">
                <span>
                  <i className="legend__d legend__d--c" />
                  مؤكد
                </span>
                <span>
                  <i className="legend__d legend__d--l" />
                  اتعلّمناه من مشوار
                </span>
                <span>
                  <i className="legend__d legend__d--u" />
                  لسه مش مؤكد
                </span>
              </div>
            </div>
            <div className="side">
              {selected ? (
                <ShopActions
                  key={selected.id}
                  api={api}
                  shop={selected}
                  allShops={everyShop}
                  placing={placing}
                  draft={draft}
                  onStartPlacing={() => {
                    setDraft(null);
                    setPlacing(true);
                  }}
                  onStopPlacing={() => {
                    setPlacing(false);
                    setDraft(null);
                  }}
                  onDone={done}
                  onClose={() => select(null)}
                />
              ) : null}
              <div className="card">
                <ShopList
                  title="اتعلّمناه جديد"
                  shops={learnedRecently(data.shops, now)}
                  note={(s) => timesText(s.purchases)}
                  onPick={select}
                />
                <div className="gap" />
                <ShopList
                  title="الأكتر شراء منه"
                  shops={topPurchased(data.shops)}
                  note={(s) => String(s.purchases)}
                  onPick={select}
                />
              </div>
            </div>
          </div>
        )}
      </QueryGate>
    </div>
  );
}

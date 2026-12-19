import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { ApiError } from '../../shared/api/apiClient';
import { cairoClock, cairoToday, csvFileName, dayCsv, dayLabel, ruleText, shiftDay } from './dayCount';
import { CouriersCard, Icon, ReviewSection, TotalsRow, type ReviewActions } from './DayCountParts';
import type { DayCount, ReviewGroupId, ReviewItem, SectionsApi, ShareChange } from './sectionsApi';
import { QueryGate } from './SectionUi';
import { ShareSheet } from './ShareSheet';
import './daycount.css';

function problemText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.kind !== 'server') return 'مفيش اتصال، ومفيش حاجة اتغيّرت. حاول تاني.';
    if (err.status === 403) return 'مش مسموح لك بده.';
    if (err.status === 404 || err.code.startsWith('guard_failed')) return 'الحالة اتغيّرت. حدّث الصفحة.';
  }
  return 'مفيش حاجة اتغيّرت. حاول تاني.';
}

function downloadCsv(doc: DayCount) {
  const url = URL.createObjectURL(new Blob([dayCsv(doc)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = csvFileName(doc.day);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** «الجرد»: the day's money per courier, what needs the office's eye, and closing the day. */
export function DayCountPage({ api }: { api: SectionsApi }) {
  const today = cairoToday();
  const [day, setDay] = useState(today);
  const [sheetOpen, setSheetOpen] = useState(false);
  const queryClient = useQueryClient();
  const key = ['day-count', day] as const;

  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.getDayCount(day === today ? null : day, signal),
    placeholderData: keepPreviousData,
    refetchInterval: day === today ? 60_000 : false,
  });

  const refresh = useCallback(() => void queryClient.invalidateQueries({ queryKey: ['day-count'] }), [queryClient]);

  const close = useMutation({ mutationFn: () => api.closeDay(day), onSettled: refresh });

  const tick = useMutation({
    mutationFn: ({ item, group, done }: { item: ReviewItem; group: ReviewGroupId; done: boolean }) =>
      api.reviewTick(item.order_id, group, done),
    onMutate: ({ item, group, done }) => {
      // The tick shows at once; a failed save puts it back when the count is read again.
      queryClient.setQueryData<DayCount>(key, (doc) =>
        doc
          ? {
              ...doc,
              review: doc.review.map((g) =>
                g.group === group
                  ? { ...g, items: g.items.map((i) => (i.order_id === item.order_id ? { ...i, done } : i)) }
                  : g
              ),
            }
          : doc
      );
    },
    onSettled: refresh,
  });

  const [settleProblem, setSettleProblem] = useState<{ fineId: string; text: string } | null>(null);
  const settle = useMutation({
    mutationFn: ({ fineId, status }: { fineId: string; status: 'paid' | 'forgiven' }) => api.settleFine(fineId, status),
    onMutate: () => setSettleProblem(null),
    onError: (err, { fineId }) => setSettleProblem({ fineId, text: problemText(err) }),
    onSettled: () => {
      refresh();
      void queryClient.invalidateQueries({ queryKey: ['admin-fines'] });
    },
  });

  const saveShare = useCallback(
    async (change: ShareChange) => {
      const share = await api.setShare(change);
      queryClient.setQueryData<DayCount>(['day-count', day], (doc) => (doc ? { ...doc, share } : doc));
      refresh();
    },
    [api, queryClient, day, refresh]
  );

  const closeSheet = useCallback(() => setSheetOpen(false), []);

  const actions: ReviewActions = {
    onTick: (item, group, done) => tick.mutate({ item, group, done }),
    onSettle: (fineId, status) => settle.mutate({ fineId, status }),
    settling: settle.isPending ? (settle.variables?.fineId ?? null) : null,
    settleProblem,
  };

  const doc = query.data;
  const closed = doc?.day === day ? doc.report : null;
  const canGoNext = day < today;

  return (
    <div className="sec-page" data-testid="day-count">
      <header className="dc-head">
        <div>
          <h1>الجرد</h1>
          <p>حساب اليوم: كل طلب، مين اشترى بكام، وكل مندوب عليه كام للمكتب</p>
        </div>
        <div className="dc-tools">
          <div className="dc-day">
            <button type="button" aria-label="اليوم اللي قبله" onClick={() => setDay(shiftDay(day, -1))}>
              <Icon name="prev" />
            </button>
            <span>
              {dayLabel(day)} {day === today ? <i>· النهارده</i> : null}
            </span>
            <button
              type="button"
              aria-label="اليوم اللي بعده"
              disabled={!canGoNext}
              onClick={() => setDay(shiftDay(day, 1))}
            >
              <Icon name="next" />
            </button>
          </div>
          {doc ? (
            <button type="button" className="dc-share" onClick={() => setSheetOpen(true)} data-testid="share-button">
              نصيب المكتب: <em>{ruleText(doc.share.city)}</em>
              <Icon name="down" />
            </button>
          ) : null}
          {doc && !closed ? (
            <button
              type="button"
              className="dc-btn dc-btn--pri"
              disabled={close.isPending}
              onClick={() => close.mutate()}
              data-testid="close-day"
            >
              اقفل اليوم
            </button>
          ) : null}
        </div>
      </header>
      {close.isError ? (
        <p className="dc-problem" role="alert">
          اليوم متقفلش. {problemText(close.error)}
        </p>
      ) : null}
      {doc && closed ? (
        <div className="dc-banner" data-testid="day-closed">
          <span className="dc-done">
            <Icon name="done" />
            اتقفل {cairoClock(closed.closed_at)}
            {closed.closed_by_name ? ` · بواسطة ${closed.closed_by_name}` : ''}
          </span>
          <p>
            التقرير محفوظ. القفل مبيقفلش حاجة ومبيرحّلش حاجة لبكرة: لو حاجة اتعدّلت، اقفل تاني والتقرير الجديد يحل محل
            القديم.
          </p>
          <div className="dc-banner__acts">
            <button type="button" className="dc-btn dc-btn--sec" onClick={() => window.print()}>
              <Icon name="print" />
              اطبع
            </button>
            <button type="button" className="dc-btn dc-btn--sec" onClick={() => downloadCsv(doc)}>
              <Icon name="download" />
              نزّل Excel (CSV)
            </button>
            <button
              type="button"
              className="dc-btn dc-btn--txt"
              disabled={close.isPending}
              onClick={() => close.mutate()}
            >
              اقفل تاني
            </button>
          </div>
        </div>
      ) : null}
      <QueryGate query={query} rows={6}>
        {(d) => (
          <>
            <TotalsRow t={d.totals} />
            <CouriersCard key={d.day} doc={d} />
            <ReviewSection key={`review-${d.day}`} doc={d} actions={actions} />
          </>
        )}
      </QueryGate>
      {sheetOpen && doc ? <ShareSheet share={doc.share} onSave={saveShare} onClose={closeSheet} /> : null}
    </div>
  );
}

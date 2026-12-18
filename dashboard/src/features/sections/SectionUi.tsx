import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ApiError } from '../../shared/api/apiClient';

export function PageHead({ title, hint, control }: { title: string; hint: string; control?: ReactNode }) {
  return (
    <header className="sec-head">
      <div>
        <h1 className="sec-head__title">{title}</h1>
        <p className="sec-head__hint">{hint}</p>
      </div>
      {control}
    </header>
  );
}

export interface SegmentOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="seg__btn"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function StatCard({ label, value, note, noteKind = 'plain' }: {
  label: string;
  value: string;
  note?: string;
  /** The note always says it in words or a sign; the colour only agrees. */
  noteKind?: 'good' | 'bad' | 'plain';
}) {
  return (
    <div className="card stat">
      <span className="stat__label">{label}</span>
      <b className="stat__value">{value}</b>
      {note ? <em className={`stat__note stat__note--${noteKind}`}>{note}</em> : null}
    </div>
  );
}

export function Pill({ tone = 'plain', hollow = false, children }: {
  tone?: 'plain' | 'good' | 'bad';
  hollow?: boolean;
  children: ReactNode;
}) {
  return <span className={`pill pill--${tone}${hollow ? ' pill--hollow' : ''}`}>{children}</span>;
}

export function ErrorLine({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const offline = error instanceof ApiError && error.kind !== 'server';
  return (
    <div className="sec-error" role="alert">
      <span>{offline ? 'مفيش اتصال بالسيرفر، ولسه مجبناش البيانات دي.' : 'حصلت مشكلة وإحنا بنجيب البيانات دي.'}</span>
      <button type="button" className="sec-error__retry" onClick={onRetry}>
        حاول تاني
      </button>
    </div>
  );
}

export function Skeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="sec-skeleton" role="status" aria-busy="true" aria-label="جاري التحميل">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="sec-skeleton__row" />
      ))}
    </div>
  );
}

/** Quiet loading, one line on error with a retry; with data on screen, a failed refresh keeps the data. */
export function QueryGate<T>({
  query,
  rows,
  children,
}: {
  query: UseQueryResult<T>;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  if (query.data !== undefined) {
    return (
      <>
        {query.isError ? <ErrorLine error={query.error} onRetry={() => void query.refetch()} /> : null}
        {children(query.data)}
      </>
    );
  }
  if (query.isError) return <ErrorLine error={query.error} onRetry={() => void query.refetch()} />;
  return <Skeleton {...(rows ? { rows } : {})} />;
}

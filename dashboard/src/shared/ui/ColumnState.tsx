import './ColumnState.css';

type ColumnStateKind = 'loading' | 'empty' | 'error' | 'offline';

interface ColumnStateProps {
  readonly kind: ColumnStateKind;
  readonly title?: string;
  readonly message?: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly skeletonCount?: number;
  readonly compact?: boolean;
}

export function ColumnState({
  kind,
  title,
  message,
  actionLabel,
  onAction,
  skeletonCount = 4,
  compact = false,
}: ColumnStateProps) {
  if (kind === 'loading') {
    return (
      <div className="col-state col-state--loading" role="status" aria-busy="true" aria-label={title ?? 'جاري التحميل'}>
        {Array.from({ length: skeletonCount }, (_, idx) => (
          <div key={idx} className="col-state__skel" />
        ))}
      </div>
    );
  }

  if (kind === 'offline' && compact) {
    return (
      <div className="col-state-banner" role="status" aria-live="polite">
        <div className="col-state-banner__body">
          <span className="col-state-banner__dot" aria-hidden="true" />
          <div className="col-state-banner__text">
            <div className="col-state-banner__title">{title ?? 'مفيش اتصال بالإنترنت'}</div>
            {message ? <div className="col-state-banner__msg">{message}</div> : null}
          </div>
        </div>
        {onAction ? (
          <button type="button" className="col-state-banner__btn" onClick={onAction}>
            {actionLabel ?? 'تحديث'}
          </button>
        ) : null}
      </div>
    );
  }

  const isError = kind === 'error';
  const isOffline = kind === 'offline';

  return (
    <div
      className={`col-state ${isError ? 'col-state--error' : ''} ${isOffline ? 'col-state--offline' : ''}`}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
    >
      <div className="col-state__badge" aria-hidden="true">
        {isError ? (
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
            <circle cx="10" cy="10" r="8.5" stroke="currentColor" strokeWidth="2" />
            <path d="M10 6v4.5M10 13.7v.3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        ) : isOffline ? (
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
            <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="2" strokeDasharray="3 3" />
            <path d="M7 7l6 6M13 7l-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        ) : (
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
            <rect x="3.5" y="5" width="13" height="10" rx="2.5" stroke="currentColor" strokeWidth="2" />
            <path d="M7 10h6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        )}
      </div>
      {title ? <div className="col-state__title">{title}</div> : null}
      {message ? <p className="col-state__msg">{message}</p> : null}
      {onAction ? (
        <button type="button" className="col-state__btn" onClick={onAction}>
          {actionLabel ?? 'حاول تاني'}
        </button>
      ) : null}
    </div>
  );
}

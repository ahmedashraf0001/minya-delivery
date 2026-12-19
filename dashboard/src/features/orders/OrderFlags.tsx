import { useState } from 'react';
import { flagLabel } from './flags';
import './orders.css';
import type { OrderFlag } from './types';

interface OrderFlagsProps {
  readonly flags: readonly OrderFlag[];
  readonly disabled?: boolean;
  /** Marks one flag as dealt with; the list then comes back without it. */
  readonly onResolve: (flagId: string) => Promise<void>;
}

/** The problems reported on an order that nobody has dealt with, each with «تمام». */
export function OrderFlags({ flags, disabled = false, onResolve }: OrderFlagsProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  if (flags.length === 0) return null;

  const resolve = async (flagId: string) => {
    setBusy(flagId);
    setFailed(false);
    try {
      await onResolve(flagId);
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="order-flags" data-testid="order-flags">
      <ul className="order-flags__list">
        {flags.map((flag) => (
          <li key={flag.id} className="order-flags__item">
            <span className="order-flags__text">
              <b>{flagLabel(flag.kind)}</b>
              {flag.note ? <span className="order-flags__note">{flag.note}</span> : null}
            </span>
            <button
              type="button"
              className="order-tray__text-btn"
              disabled={disabled || busy !== null}
              onClick={() => void resolve(flag.id)}
              data-testid={`resolve-flag-${flag.id}`}
            >
              تمام
            </button>
          </li>
        ))}
      </ul>
      {failed ? (
        <p className="order-flags__error" role="alert">
          مفيش حاجة اتغيّرت. حاول تاني.
        </p>
      ) : null}
    </div>
  );
}

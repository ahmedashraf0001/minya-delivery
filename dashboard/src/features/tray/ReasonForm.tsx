import { useId, useState } from 'react';
import { PrimaryButton } from '../../shared/ui/PrimaryButton';

const MAX_NOTE_CHARS = 500;

interface ReasonFormProps {
  readonly title: string;
  readonly label: string;
  readonly placeholder: string;
  readonly submitLabel: string;
  readonly danger: boolean;
  readonly blocked: boolean;
  readonly submitting: boolean;
  /** True once the server confirmed; until then the text stays. */
  readonly onSubmit: (note: string) => Promise<boolean>;
  readonly onClose: () => void;
}

/** One written line for a decision that needs words: a question, or the reason for a refusal. */
export function ReasonForm(props: ReasonFormProps) {
  const [note, setNote] = useState('');
  const noteId = useId();
  const trimmed = note.trim();
  const canSubmit = !props.blocked && !props.submitting && trimmed.length > 0;
  const submitText = props.submitting ? 'بنبعت...' : props.submitLabel;

  return (
    <div className="order-tray__content order-tray__subform" data-testid="reason-form">
      <div className="order-tray__subform-head">
        <button
          type="button"
          className="order-tray__quiet-btn"
          onClick={props.onClose}
          data-testid="review-subform-back"
        >
          رجوع
        </button>
        <h2 className="order-tray__subform-title">{props.title}</h2>
      </div>
      <form
        className="order-tray__subform-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!canSubmit) return;
          void props.onSubmit(trimmed).then((done) => {
            if (done) props.onClose();
          });
        }}
      >
        <div className="order-tray__field order-tray__field--grow">
          <label htmlFor={noteId} className="order-tray__label">
            {props.label}
          </label>
          <input
            id={noteId}
            type="text"
            className="order-tray__input"
            value={note}
            maxLength={MAX_NOTE_CHARS}
            onChange={(e) => setNote(e.target.value)}
            placeholder={props.placeholder}
            autoFocus
            data-testid="review-subform-input"
          />
        </div>
        <div className="order-tray__subform-submit">
          {props.danger ? (
            <button
              type="submit"
              className="order-tray__refuse-submit"
              disabled={!canSubmit}
              aria-busy={props.submitting || undefined}
              data-testid="review-subform-submit"
            >
              {submitText}
            </button>
          ) : (
            <PrimaryButton
              type="submit"
              disabled={!canSubmit}
              aria-busy={props.submitting || undefined}
              data-testid="review-subform-submit"
            >
              {submitText}
            </PrimaryButton>
          )}
        </div>
      </form>
    </div>
  );
}

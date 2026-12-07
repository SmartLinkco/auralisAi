'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Dialog, Spinner } from '@/components/dialog';
import type { Result } from '@/lib/api';

export type Act = <T>(fn: () => Promise<Result<T>>) => Promise<Result<T>>;
export type ToastFn = (text: string, kind?: 'info' | 'error') => void;

/**
 * Confirmation that records why: every change to members or signals carries a reason into the
 * audit log. Resolves with the reason, or null when cancelled.
 */
export function ReasonDialog({
  open,
  title,
  body,
  confirm,
  danger,
  extra,
  onDone
}: {
  open: boolean;
  title: string;
  body: React.ReactNode;
  confirm: string;
  danger?: boolean;
  /** extra fields above the reason (e.g. number of days) */
  extra?: React.ReactNode;
  onDone: (reason: string | null) => Promise<void> | void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  // several of these live on one screen: every id must be its own
  const uid = useId();
  const formId = `reason-form${uid}`;
  const fieldId = `reason${uid}`;
  const errorId = `reason-error${uid}`;
  const hintId = `reason-hint${uid}`;

  useEffect(() => {
    if (!open) return;
    setReason('');
    setError('');
    setBusy(false);
  }, [open]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 5) {
      setError('Say why in a few words. It goes in the audit log.');
      ref.current?.focus();
      return;
    }
    setBusy(true);
    await onDone(reason.trim());
    setBusy(false);
  };

  return (
    <Dialog
      open={open}
      onClose={() => void onDone(null)}
      title={title}
      actions={
        <>
          <button type="button" className="btn btn-secondary" onClick={() => void onDone(null)}>
            Cancel
          </button>
          <button type="submit" form={formId} className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy}>
            {busy ? <Spinner /> : null} {confirm}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate style={{ display: 'grid', gap: 'var(--s-4)' }}>
        <div className="muted">{body}</div>
        {extra}
        <div className="field">
          <label htmlFor={fieldId}>Reason</label>
          <textarea
            ref={ref}
            id={fieldId}
            data-reason
            className="input"
            rows={2}
            maxLength={300}
            value={reason}
            onChange={e => setReason(e.target.value)}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : hintId}
            style={{ minHeight: 72, paddingTop: 10, resize: 'vertical' }}
          />
          <span id={hintId} className="hint">
            Recorded in the audit log with your name.
          </span>
        </div>
        {error ? (
          <p id={errorId} className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

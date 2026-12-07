'use client';

import { X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';

/**
 * Native <dialog>: the browser traps focus, closes on Escape and restores focus to the
 * button that opened it. Used only where an action needs confirmation (payment, cancel,
 * delete).
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  actions
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = `dialog-title${useId()}`;
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={e => {
        if (e.target === ref.current) onClose(); // click on the backdrop
      }}
    >
      <div className="dialog-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <X size={18} aria-hidden />
        </button>
      </div>
      <div className="dialog-body">{children}</div>
      {actions ? <div className="dialog-actions">{actions}</div> : null}
    </dialog>
  );
}

export function Spinner() {
  return <span className="spin" aria-hidden />;
}

export function PaymentMethod({
  name,
  billing,
  value,
  onChange
}: {
  name: string;
  billing: 'monthly' | 'annual';
  value: 'mobile_money' | 'card';
  onChange: (v: 'mobile_money' | 'card') => void;
}) {
  const period = billing === 'annual' ? '365 days' : '30 days';
  return (
    <fieldset className="choices">
      <legend>Pay with</legend>
      <label className="choice">
        <input type="radio" name={name} value="mobile_money" checked={value === 'mobile_money'} onChange={() => onChange('mobile_money')} />
        <span>
          <strong>Mobile money</strong>
          <span>One payment for {period}. Doesn&rsquo;t renew; pay again to extend.</span>
        </span>
      </label>
      <label className="choice">
        <input type="radio" name={name} value="card" checked={value === 'card'} onChange={() => onChange('card')} />
        <span>
          <strong>Card</strong>
          <span>Renews automatically. Cancel anytime in your dashboard.</span>
        </span>
      </label>
    </fieldset>
  );
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  headers?: Record<string, string>;
  replyTo?: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
  /** Up to 100 emails in one request. Throws if the batch was not accepted. */
  sendBatch(mails: Mail[]): Promise<void>;
}

const toResend = (from: string, m: Mail) => ({
  from,
  to: [m.to],
  subject: m.subject,
  text: m.text,
  ...(m.html ? { html: m.html } : {}),
  ...(m.headers ? { headers: m.headers } : {}),
  ...(m.replyTo ? { reply_to: m.replyTo } : {})
});

/** Sends through the Resend REST API. `from` must be on a domain verified in Resend. */
export function resendMailer(apiKey: string, from: string): Mailer {
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`https://api.resend.com${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Resend ${path} failed: ${res.status} ${text.slice(0, 200)}`);
    }
  };
  return {
    send: mail => post('/emails', toResend(from, mail)),
    async sendBatch(mails) {
      if (mails.length === 0) return;
      if (mails.length > 100) throw new Error('Resend batch limit is 100');
      await post('/emails/batch', mails.map(m => toResend(from, m)));
    }
  };
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** Sends through the Resend REST API. `from` must be on a domain verified in Resend. */
export function resendMailer(apiKey: string, from: string): Mailer {
  return {
    async send(mail) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, text: mail.text })
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Resend send failed: ${res.status} ${body.slice(0, 200)}`);
      }
    }
  };
}

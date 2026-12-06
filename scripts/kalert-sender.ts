/**
 * Kalert sender ID: SMS only goes out from an approved sender ID (max 11 characters).
 *
 *   npx tsx --env-file=.env.local scripts/kalert-sender.ts status            # KALERT_SENDER_ID's status
 *   npx tsx --env-file=.env.local scripts/kalert-sender.ts request "Forex signal alerts to subscribers"
 *
 * `request` asks Kalert to approve KALERT_SENDER_ID; approval is done by Kalert.
 */
import { KALERT_URL } from '../src/services/sms.js';

const key = process.env.KALERT_API_KEY;
const sender = process.env.KALERT_SENDER_ID;
if (!key || !sender) throw new Error('Set KALERT_API_KEY and KALERT_SENDER_ID');
if (sender.length > 11) throw new Error('KALERT_SENDER_ID must be at most 11 characters');

const [cmd = 'status', purpose = 'Forex trading signal alerts to subscribers'] = process.argv.slice(2);
const res =
  cmd === 'request'
    ? await fetch(`${KALERT_URL}/api/senders/request`, {
        method: 'POST',
        headers: { 'X-API-Key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ senderName: sender, purpose })
      })
    : await fetch(`${KALERT_URL}/api/senders/${encodeURIComponent(sender)}/status`, { headers: { 'X-API-Key': key } });
console.log(`${cmd} ${sender}: HTTP ${res.status}\n${(await res.text()).slice(0, 500)}`);

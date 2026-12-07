// "Was your request resolved?" reply capture. The email relay (n8n / Make / any inbound-mail webhook) POSTs the donor's
// reply to /api/csat as { from, subject, text } (ticket_id optional; read from the subject "... DC-1234567 ...").
// YES -> recorded. NO -> recorded, ticket reopened (medium, fresh SLA) and the DCM is alerted. Unclear -> not recorded.
// Only the donor's own email address can answer for a ticket, and only once.
import { loadTickets, updateTicket, slaDue, notifyDCM } from './tickets.js';
import { redact } from './engine.js';

export function parseAnswer(text = '') {
  // First real line of the reply, ignoring quoted history ("> ..." and "On ... wrote:").
  const line = String(text).split(/\r?\n/).map(l => l.trim()).find(l => l && !l.startsWith('>')) || '';
  if (/^(on .+ wrote:)/i.test(line)) return 'unclear';
  if (/^(yes|y|yeah|yep|yup|resolved|it was|it is|all good|sorted)\b/i.test(line) || /^نعم/.test(line)) return 'yes';
  if (/^(no|n|nope|not (yet|really|resolved)|still)\b/i.test(line) || /^لا/.test(line)) return 'no';
  return 'unclear';
}
export const emailOf = s => (String(s).match(/<([^>]+)>/)?.[1] || String(s)).trim().toLowerCase();

export async function recordCsat({ ticket_id, from, subject = '', text = '' }, clients, now = new Date()) {
  const id = ticket_id || String(subject).match(/DC-\d+/)?.[0];
  if (!id) return { code: 400, error: 'ticket_id_missing' };
  const snap = loadTickets().find(t => t.id === id);
  if (!snap) return { code: 404, error: 'not_found' };
  if (!from || emailOf(from) !== String(snap.email).toLowerCase()) return { code: 403, error: 'sender_mismatch' };
  if (snap.csat) return { code: 200, ok: true, duplicate: true, resolved: snap.csat.resolved };
  if (snap.status !== 'closed') return { code: 409, error: 'ticket_not_closed' };
  const ans = parseAnswer(text);
  if (ans === 'unclear') return { code: 422, error: 'unclear_answer' };
  const c = clients[snap.client_id];
  const resolved = ans === 'yes';
  const t = updateTicket(id, x => {
    if (x.csat) return false;
    x.csat = { resolved, at: now.toISOString(), reply: redact(String(text).split(/\r?\n/)[0]).slice(0, 200) };
    x.notes = [...(x.notes || []), { by: 'donor', system: true, at: now.toISOString(), text: resolved ? 'Donor replied YES: resolved' : 'Donor replied NO: not resolved. Ticket reopened.' }];
    if (!resolved) {
      x.status = 'open'; x.reopened_at = now.toISOString(); x.priority = x.priority === 'urgent' ? 'urgent' : 'medium';
      x.due_at = (c ? slaDue(x.priority, c, now) : now).toISOString(); x.reminded = false; x.breached = false;
    }
  });
  if (!resolved && c) await notifyDCM(t, c, 'reopen');
  return { code: 200, ok: true, resolved, reopened: !resolved, client_id: t.client_id, id };
}

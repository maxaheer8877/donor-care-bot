// Ticketing, SLA, and notifications (Slack webhook + email outbox).
import { appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt } from 'node:crypto';
import { redact } from './engine.js';
import { repEmails } from './dashboard.js';
import { readAll, insertOne, updateOne } from './store.js';

const DATA = process.env.DATA_DIR || join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
mkdirSync(DATA, { recursive: true });
const OUTBOX = () => join(DATA, 'outbox.jsonl');

export const SLA_HOURS = { urgent: 0, high: 'next_business_day', medium: 2 }; // medium = 2 business days

function localParts(date, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: 'numeric', hour12: false });
  const p = Object.fromEntries(f.formatToParts(date).map(x => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { dow, hour: Number(p.hour) % 24, minute: Number(p.minute) };
}

// Returns due Date: end of business on the Nth business day after now (urgent = now).
export function slaDue(priority, client, now = new Date()) {
  if (priority === 'urgent') return now;
  const days = priority === 'medium' ? 2 : 1;
  const { days: open, end } = client.business_hours;
  let d = new Date(now), count = 0;
  while (count < days) {
    d = new Date(d.getTime() + 24 * 3600e3);
    if (open.includes(localParts(d, client.timezone).dow)) count++;
  }
  const { hour, minute } = localParts(d, client.timezone);
  const due = new Date(d.getTime() + ((end - hour) * 60 - minute) * 60e3);
  due.setUTCSeconds(0, 0); // due exactly at closing time (bug fix: minutes used to carry over)
  return due;
}

export function promiseText(priority, client, now = new Date()) {
  if (priority === 'urgent') return 'right away';
  const due = slaDue(priority, client, now);
  const s = due.toLocaleDateString('en-US', { timeZone: client.timezone, weekday: 'long', month: 'short', day: 'numeric' });
  return `by end of day ${s}`;
}

export function loadTickets() { return readAll(DATA); }
export const updateTicket = (id, fn) => updateOne(DATA, id, fn); // per-ticket write (safe across instances)

export function findOpenDuplicate(email, client_id, category) {
  return loadTickets().find(t => t.status !== 'closed' && t.client_id === client_id && t.email?.toLowerCase() === email?.toLowerCase() && t.category === category);
}

// Ticket IDs: DC- + 7 random digits (first digit 1-9). Safe when several bot instances share one store:
// no shared counter, ~9M space, and an in-store clash is re-rolled. Still matches /DC-\d+/ everywhere.
export function newTicketId(existing = new Set(), rand = randomInt) {
  for (let i = 0; i < 20; i++) { const id = 'DC-' + rand(1_000_000, 10_000_000); if (!existing.has(id)) return id; }
  throw new Error('ticket_id_exhausted');
}

export function summarise(transcript) {
  const donor = transcript.filter(m => ['donor','user','visitor'].includes(m.role)).map(m => m.text);
  return donor.slice(-3).join(' / ').slice(0, 300);
}

export async function createTicket({ client, category, priority, name, email, details = '', transcript = [], now = new Date() }) {
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('valid_email_required');
  const dup = findOpenDuplicate(email, client.client_id, category);
  if (dup) { const t = updateTicket(dup.id, x => { x.transcript.push(...transcript.map(m => ({ ...m, text: redact(m.text) }))); }); return { ticket: t, duplicate: true }; }
  const all = loadTickets();
  const id = newTicketId(new Set(all.map(t => t.id)));
  const ticket = {
    id, client_id: client.client_id, category, priority, status: 'open', identity: 'unverified',
    name: redact(name || ''), email, details: redact(details),
    transcript: transcript.map(m => ({ ...m, text: redact(m.text) })),
    created_at: now.toISOString(), due_at: slaDue(priority, client, now).toISOString(),
    assignee: client.dcm.email, reminded: false, breached: false,
  };
  ticket.summary = summarise(ticket.transcript) || ticket.details;
  insertOne(DATA, ticket);
  await notifyDCM(ticket, client);
  sendEmail({ to: email, from: client.dcm.email, subject: `We've received your request (${id})`,
    body: `Hi ${ticket.name || 'there'},\n\nThank you for contacting ${client.org_name}. Your request ${id} has been passed to our Donor Care team, and you'll hear back ${promiseText(priority, client, now)}.\n\nReply to this email to add anything.\n\n${client.org_name} Donor Care` });
  return { ticket, duplicate: false };
}

export async function notifyDCM(ticket, client, kind = 'new') {
  const prefix = { new: ticket.priority === 'urgent' ? 'URGENT' : 'New ticket', reminder: 'Reminder', breach: 'SLA breached', reopen: 'Reopened (donor says not resolved)' }[kind];
  const line = `${prefix} ${ticket.id} [${ticket.priority}] ${ticket.category} from ${ticket.name || ticket.email} (identity unverified): ${ticket.summary}`;
  const to = kind === 'breach' ? [client.backup.email] : repEmails(client); // reps set in /admin/dashboard, else config DCM
  for (const addr of to) sendEmail({ to: addr, from: 'bot@aeon', subject: line.slice(0, 120),
    body: `${line}\n\nDue: ${ticket.due_at}\nDonor email: ${ticket.email}\nVerify identity via the email on file before acting.\n\nTranscript:\n${ticket.transcript.map(m => `${m.role}: ${m.text}`).join('\n')}` });
  const hook = process.env[client.dcm.slack_webhook_env] || process.env.SLACK_WEBHOOK_URL;
  if (hook) { try { await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: line }) }); } catch {} }
  return line;
}

export function sendEmail(msg) {
  // MVP: outbox file. A Gmail/SMTP sender (or n8n) drains it.
  appendFileSync(OUTBOX(), JSON.stringify({ ...msg, at: new Date().toISOString() }) + '\n');
}

// Hourly watcher: reminder at 75% of window, reassign on breach.
export async function slaSweep(clients, now = new Date()) {
  const actions = [];
  for (const snap of loadTickets()) {
    if (snap.status === 'closed') continue;
    const c = clients[snap.client_id]; if (!c) continue;
    let kind = null;
    // Decide and flag inside the per-ticket transaction, so two instances never both send the same reminder.
    const t = updateTicket(snap.id, x => {
      if (x.status === 'closed') return false;
      const start = Date.parse(x.created_at), due = Date.parse(x.due_at), span = Math.max(due - start, 1);
      if (!x.breached && now.getTime() > due) { x.breached = true; x.assignee = c.backup.email; kind = 'breach'; return; }
      if (!x.breached && !x.reminded && (now.getTime() - start) / span >= 0.75) { x.reminded = true; kind = 'reminder'; return; }
      return false;
    });
    if (kind === 'breach') {
      await notifyDCM(t, c, 'breach');
      sendEmail({ to: t.email, from: c.dcm.email, subject: `Update on ${t.id}`, body: `We're still working on your request ${t.id} and will be in touch shortly. Thank you for your patience.` });
    } else if (kind === 'reminder') await notifyDCM(t, c, 'reminder');
    if (kind) actions.push([kind, t.id]);
  }
  return actions;
}

export function closeTicket(id) {
  const t = updateTicket(id, x => { x.status = 'closed'; x.closed_at = new Date().toISOString(); }); if (!t) return null;
  sendEmail({ to: t.email, from: 'donorcare', subject: `Was your request ${t.id} resolved?`, body: 'Reply YES or NO. Thank you for supporting us.' });
  return t;
}

// Internal DCM notes: stored on the ticket (both stores), never shown to or emailed to the donor.
export function addNote(id, { by = 'dcm', text = '' }, now = new Date()) {
  return updateTicket(id, t => { t.notes = [...(t.notes || []), { by: String(by).slice(0, 80), text: redact(String(text).trim()).slice(0, 1000), at: now.toISOString() }]; });
}

// "Assign to me": records who owns it. Notes the change so the history stays visible.
export function assignTicket(id, who, now = new Date()) {
  return updateTicket(id, t => {
    const prev = t.assignee; t.assignee = String(who).slice(0, 80);
    if (prev === t.assignee) return false;
    t.notes = [...(t.notes || []), { by: t.assignee, text: `Assigned to ${t.assignee} (was ${prev || 'unassigned'})`, at: now.toISOString(), system: true }];
  });
}

import { Router, Request, Response } from 'express';
import { dbOperations, TicketRecord } from '../db/database';
import { escalationService } from '../services/escalation';
import { requireRole } from '../services/auth';

export const ticketsRouter = Router();   // mounted at /api/tickets
export const publicRouter = Router();    // mounted at /api/public

type DisplayStatus = 'NEW' | 'AI_ANSWERED' | 'ESCALATED' | 'RESOLVED';

function displayStatus(t: TicketRecord): DisplayStatus {
  if (t.status === 'new') return 'NEW';
  if (t.status === 'auto_resolved') return 'AI_ANSWERED';
  if (t.status === 'escalated') return 'ESCALATED';
  return 'RESOLVED';
}

const STATUS_TO_DB: Record<string, string> = {
  NEW: 'new',
  AI_ANSWERED: 'auto_resolved',
  ESCALATED: 'escalated',
  RESOLVED: 'human_resolved',
};

/** Customer-safe view: never exposes drafts, summaries, sources or confidence. */
function publicView(t: TicketRecord) {
  const answeredBy = t.answered_by || (t.status === 'auto_resolved' ? 'ai' : t.status === 'human_resolved' ? 'agent' : null);
  let answer: string | null = null;
  if (t.status === 'auto_resolved' || (t.status === 'human_resolved' && answeredBy === 'ai')) answer = t.ai_answer;
  else if (t.status === 'human_resolved') answer = t.human_reply;

  const messages: Array<{ from: string; label: string; text: string; at: string }> = [
    { from: 'customer', label: t.customer_name || 'You', text: t.text, at: t.created_at },
  ];
  if (answer) {
    messages.push({
      from: answeredBy === 'agent' ? 'agent' : 'ai',
      label: answeredBy === 'agent' ? 'Answered by Agent' : 'Answered by AI',
      text: answer,
      at: t.resolved_at || t.created_at,
    });
  }
  return { id: t.id, status: displayStatus(t), created_at: t.created_at, messages };
}

/** Agent view: table row + detail. */
function agentView(t: TicketRecord) {
  const answeredBy = t.answered_by || (t.status === 'auto_resolved' ? 'ai' : t.status === 'human_resolved' ? 'agent' : null);
  return {
    id: t.id,
    customer_name: t.customer_name || '',
    customer_email: t.customer_email,
    text: t.text,
    tag: t.tags?.[0] || 'untagged',
    tags: t.tags || [],
    urgency: t.urgency,
    status: displayStatus(t),
    confidence: t.confidence,
    summary: t.summary,
    documents: t.sources || [],
    ai_draft: t.ai_answer && t.ai_answer !== 'INSUFFICIENT_INFO' ? t.ai_answer : null,
    draft_reply: t.draft_reply || null,
    final_reply: t.status === 'human_resolved' ? (answeredBy === 'ai' ? t.ai_answer : t.human_reply) : null,
    answered_by: answeredBy,
    created_at: t.created_at,
    resolved_at: t.resolved_at,
  };
}

const parseId = (req: Request): number => parseInt(req.params.id, 10);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ─────────────── Public (customer) ───────────────

/** POST /api/public/tickets — save the ticket, return immediately, AI works in the background */
publicRouter.post('/tickets', (req: Request, res: Response) => {
  const name = str(req.body.name, 120);
  const email = str(req.body.email, 200);
  const message = str(req.body.message, 5000);
  if (!name || !email || !message) {
    res.status(400).json({ error: 'name, email and message are required' });
    return;
  }
  if (!EMAIL_RE.test(email)) {
    res.status(400).json({ error: 'Please enter a valid email address' });
    return;
  }
  const id = dbOperations.createInitialTicket(email, message, name);
  void escalationService.runPipeline(id, message).catch((e) => console.error('[pipeline]', e));
  res.status(201).json(publicView(dbOperations.getTicketById(id)!));
});

/** GET /api/public/track?q=<email or ticket id> */
publicRouter.get('/track', (req: Request, res: Response) => {
  const q = str(req.query.q, 200);
  if (!q) {
    res.status(400).json({ error: 'Enter your email or ticket ID' });
    return;
  }
  let tickets: TicketRecord[] = [];
  if (/^#?\d+$/.test(q)) {
    const t = dbOperations.getTicketById(parseInt(q.replace('#', ''), 10));
    if (t) tickets = [t];
  } else if (EMAIL_RE.test(q)) {
    tickets = dbOperations.findTicketsByEmail(q);
  } else {
    res.status(400).json({ error: 'Enter a valid email or numeric ticket ID' });
    return;
  }
  res.json(tickets.map(publicView));
});

// ─────────────── Agent (login required) ───────────────

ticketsRouter.use(requireRole('agent'));

ticketsRouter.get('/', (req: Request, res: Response) => {
  const status = typeof req.query.status === 'string' ? STATUS_TO_DB[req.query.status] : undefined;
  res.json(dbOperations.listTickets({ status }).map(agentView));
});

ticketsRouter.get('/:id', (req: Request, res: Response) => {
  const t = dbOperations.getTicketById(parseId(req));
  if (!t) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }
  res.json(agentView(t));
});

/** Edit draft: saves without sending to the customer */
ticketsRouter.put('/:id/draft', (req: Request, res: Response) => {
  const draft = str(req.body.draft, 10000);
  const t = dbOperations.saveDraft(parseId(req), draft);
  if (!t) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }
  res.json(agentView(t));
});

/** Send reply: resolves ticket, answer shows as "Answered by Agent" */
ticketsRouter.post('/:id/reply', (req: Request, res: Response) => {
  const reply = str(req.body.reply, 10000);
  if (!reply) {
    res.status(400).json({ error: 'reply is required' });
    return;
  }
  const t = dbOperations.resolveTicketWithHumanReply(parseId(req), reply);
  if (!t) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }
  res.json(agentView(t));
});

/** Approve AI answer: resolves ticket, answer shows as "Answered by AI" */
ticketsRouter.post('/:id/approve', (req: Request, res: Response) => {
  const existing = dbOperations.getTicketById(parseId(req));
  if (!existing) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }
  const t = dbOperations.approveAiAnswer(existing.id);
  if (!t) {
    res.status(400).json({ error: 'This ticket has no AI answer to approve' });
    return;
  }
  res.json(agentView(t));
});

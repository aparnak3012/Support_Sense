import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import dotenv from 'dotenv';

// Load environment variables from parent root or current folder
const projectRoot = path.resolve(__dirname, '../../../');
const envPath = fs.existsSync(path.join(projectRoot, '.env'))
  ? path.join(projectRoot, '.env')
  : path.resolve(__dirname, '../../.env');
dotenv.config({ path: envPath });

// Database path resolution - anchored to projectRoot so all processes access the exact same DB
const dbPathSetting = process.env.DATABASE_PATH || './data/support_sense.db';
const resolvedDbPath = path.isAbsolute(dbPathSetting)
  ? dbPathSetting
  : path.resolve(projectRoot, dbPathSetting);

// Ensure target directory exists
const dbDir = path.dirname(resolvedDbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

// Initialize SQLite connection
export const db = new Database(resolvedDbPath);
db.pragma('journal_mode = WAL');

// Execute initial schema
const schemaCandidates = [
  path.resolve(__dirname, 'schema.sql'),
  path.resolve(__dirname, '../../src/db/schema.sql'),
  path.resolve(process.cwd(), 'src/db/schema.sql'),
  path.resolve(process.cwd(), 'backend/src/db/schema.sql'),
];

let schemaSql = '';
for (const candidate of schemaCandidates) {
  if (fs.existsSync(candidate)) {
    schemaSql = fs.readFileSync(candidate, 'utf-8');
    break;
  }
}

if (!schemaSql) {
  // Built-in fallback schema to guarantee tables exist
  schemaSql = `
    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      customer_email TEXT NOT NULL,
      text TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('new', 'auto_resolved', 'escalated', 'human_resolved')),
      ai_answer TEXT,
      confidence REAL,
      sources_json TEXT DEFAULT '[]',
      summary TEXT,
      tags_json TEXT DEFAULT '[]',
      urgency TEXT DEFAULT 'medium' CHECK(urgency IN ('low', 'medium', 'high')),
      human_reply TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      week_start TEXT NOT NULL,
      week_end TEXT NOT NULL,
      report_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS feedback_pairs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL,
      ticket_text TEXT NOT NULL,
      human_reply TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
    CREATE INDEX IF NOT EXISTS idx_tickets_created_at ON tickets(created_at);
  `;
}

db.exec(schemaSql);

// Additive migrations (idempotent) for the customer/agent/lead portals
const ticketCols = (db.prepare('PRAGMA table_info(tickets)').all() as any[]).map((c) => c.name);
const addCol = (name: string, ddl: string) => {
  if (!ticketCols.includes(name)) db.exec(`ALTER TABLE tickets ADD COLUMN ${ddl}`);
};
addCol('customer_name', "customer_name TEXT DEFAULT ''");
addCol('draft_reply', 'draft_reply TEXT');
addCol('answered_by', 'answered_by TEXT'); // 'ai' | 'agent'
addCol('was_escalated', 'was_escalated INTEGER DEFAULT 0');
db.exec(`UPDATE tickets SET was_escalated = 1
         WHERE was_escalated = 0 AND (status = 'escalated' OR (status = 'human_resolved' AND summary IS NOT NULL AND answered_by IS NULL))`);

// Interfaces
export interface TicketRecord {
  id: number;
  customer_email: string;
  text: string;
  status: 'new' | 'auto_resolved' | 'escalated' | 'human_resolved';
  ai_answer: string | null;
  confidence: number | null;
  sources_json: string;
  summary: string | null;
  tags_json: string;
  urgency: 'low' | 'medium' | 'high';
  human_reply: string | null;
  created_at: string;
  resolved_at: string | null;
  customer_name?: string | null;
  draft_reply?: string | null;
  answered_by?: 'ai' | 'agent' | null;
  was_escalated?: number;
  // Parsed convenience fields
  sources?: string[];
  tags?: string[];
}

export interface ReportRecord {
  id: number;
  week_start: string;
  week_end: string;
  report_json: string;
  created_at: string;
}

export interface FeedbackPairRecord {
  id: number;
  ticket_id: number;
  ticket_text: string;
  human_reply: string;
  created_at: string;
}

// Helper to hydrate JSON columns
export function hydrateTicket(row: any): TicketRecord | null {
  if (!row) return null;
  let sources: string[] = [];
  let tags: string[] = [];

  try {
    sources = row.sources_json ? JSON.parse(row.sources_json) : [];
  } catch {
    sources = [];
  }

  try {
    tags = row.tags_json ? JSON.parse(row.tags_json) : [];
  } catch {
    tags = [];
  }

  return {
    ...row,
    sources,
    tags,
  };
}

// Database helper functions
export const dbOperations = {
  createInitialTicket(customer_email: string, text: string, customer_name = ''): number {
    const now = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT INTO tickets (customer_email, customer_name, text, status, sources_json, tags_json, urgency, created_at)
      VALUES (?, ?, ?, 'new', '[]', '[]', 'medium', ?)
    `);
    const info = stmt.run(customer_email, customer_name, text, now);
    return Number(info.lastInsertRowid);
  },

  findTicketsByEmail(email: string): TicketRecord[] {
    const rows = db
      .prepare('SELECT * FROM tickets WHERE lower(customer_email) = lower(?) ORDER BY id DESC LIMIT 50')
      .all(email);
    return rows.map(hydrateTicket).filter((t): t is TicketRecord => t !== null);
  },

  saveDraft(id: number, draft: string): TicketRecord | null {
    db.prepare('UPDATE tickets SET draft_reply = ? WHERE id = ?').run(draft, id);
    return dbOperations.getTicketById(id);
  },

  /** Agent approves the AI's answer as-is: the customer sees it as "Answered by AI". */
  approveAiAnswer(id: number): TicketRecord | null {
    const t = dbOperations.getTicketById(id);
    if (!t || !t.ai_answer || t.ai_answer === 'INSUFFICIENT_INFO') return null;
    db.prepare(`UPDATE tickets SET status = 'human_resolved', answered_by = 'ai', resolved_at = ? WHERE id = ?`)
      .run(new Date().toISOString(), id);
    return dbOperations.getTicketById(id);
  },

  getAnalytics(days = 14) {
    const all = db.prepare(`SELECT * FROM tickets`).all().map(hydrateTicket) as TicketRecord[];
    const processed = all.filter((t) => t.status !== 'new');
    const total = all.length;
    const escalated = processed.filter((t) => t.was_escalated).length;
    const autoResolved = processed.length - escalated;
    const times = all
      .filter((t) => t.resolved_at)
      .map((t) => (new Date(t.resolved_at!).getTime() - new Date(t.created_at).getTime()) / 60000)
      .filter((m) => m >= 0);
    const avgReplyMinutes = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;

    const perTag: Record<string, number> = {};
    for (const t of all) {
      const tag = t.tags?.[0] || 'untagged';
      perTag[tag] = (perTag[tag] || 0) + 1;
    }

    const perDay: Record<string, number> = {};
    for (let i = days - 1; i >= 0; i--) {
      perDay[new Date(Date.now() - i * 86400000).toISOString().slice(0, 10)] = 0;
    }
    for (const t of all) {
      const d = t.created_at.slice(0, 10);
      if (d in perDay) perDay[d]++;
    }

    const unanswered = all
      .filter((t) => t.was_escalated)
      .sort((a, b) => b.id - a.id)
      .slice(0, 25)
      .map((t) => ({
        id: t.id,
        text: t.text,
        tag: t.tags?.[0] || 'untagged',
        confidence: t.confidence,
        status: t.status,
        created_at: t.created_at,
      }));

    return {
      total_tickets: total,
      auto_resolved_pct: processed.length ? Math.round((autoResolved / processed.length) * 1000) / 10 : 0,
      escalated_pct: processed.length ? Math.round((escalated / processed.length) * 1000) / 10 : 0,
      avg_reply_minutes: Math.round(avgReplyMinutes * 10) / 10,
      tickets_per_tag: Object.entries(perTag).map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count),
      tickets_per_day: Object.entries(perDay).map(([date, count]) => ({ date, count })),
      unanswered,
    };
  },

  updateTicketWithAiResult(params: {
    id: number;
    status: 'auto_resolved' | 'escalated';
    ai_answer: string | null;
    confidence: number | null;
    sources: string[];
    summary: string | null;
    tags: string[];
    urgency: 'low' | 'medium' | 'high';
  }): TicketRecord | null {
    const resolvedAt = params.status === 'auto_resolved' ? new Date().toISOString() : null;
    const stmt = db.prepare(`
      UPDATE tickets
      SET status = ?,
          ai_answer = ?,
          confidence = ?,
          sources_json = ?,
          summary = ?,
          tags_json = ?,
          urgency = ?,
          resolved_at = ?,
          was_escalated = ?,
          answered_by = ?
      WHERE id = ?
    `);
    stmt.run(
      params.status,
      params.ai_answer,
      params.confidence,
      JSON.stringify(params.sources),
      params.summary,
      JSON.stringify(params.tags),
      params.urgency,
      resolvedAt,
      params.status === 'escalated' ? 1 : 0,
      params.status === 'auto_resolved' ? 'ai' : null,
      params.id
    );
    return dbOperations.getTicketById(params.id);
  },

  getTicketById(id: number): TicketRecord | null {
    const stmt = db.prepare('SELECT * FROM tickets WHERE id = ?');
    const row = stmt.get(id);
    return hydrateTicket(row);
  },

  listTickets(filter?: { status?: string; tag?: string }): TicketRecord[] {
    let query = 'SELECT * FROM tickets WHERE 1=1';
    const params: any[] = [];

    if (filter?.status && filter.status !== 'all') {
      query += ' AND status = ?';
      params.push(filter.status);
    }

    if (filter?.tag && filter.tag !== 'all') {
      query += ' AND tags_json LIKE ?';
      params.push(`%"${filter.tag}"%`);
    }

    query += ' ORDER BY id DESC';
    const rows = db.prepare(query).all(...params);
    return rows.map(hydrateTicket).filter((t): t is TicketRecord => t !== null);
  },

  resolveTicketWithHumanReply(id: number, human_reply: string): TicketRecord | null {
    const now = new Date().toISOString();
    const ticket = dbOperations.getTicketById(id);
    if (!ticket) return null;

    // Transaction for atomic update of ticket and insertion of feedback pair
    const updateTx = db.transaction(() => {
      db.prepare(`
        UPDATE tickets
        SET status = 'human_resolved',
            answered_by = 'agent',
            human_reply = ?,
            resolved_at = ?
        WHERE id = ?
      `).run(human_reply, now, id);

      db.prepare(`
        INSERT INTO feedback_pairs (ticket_id, ticket_text, human_reply, created_at)
        VALUES (?, ?, ?, ?)
      `).run(id, ticket.text, human_reply, now);
    });

    updateTx();
    return dbOperations.getTicketById(id);
  },

  saveReport(week_start: string, week_end: string, report: any): number {
    const now = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT INTO reports (week_start, week_end, report_json, created_at)
      VALUES (?, ?, ?, ?)
    `);
    const info = stmt.run(week_start, week_end, JSON.stringify(report), now);
    return Number(info.lastInsertRowid);
  },

  getLatestReport(): any | null {
    const stmt = db.prepare('SELECT * FROM reports ORDER BY id DESC LIMIT 1');
    const row: any = stmt.get();
    if (!row) return null;
    try {
      return {
        id: row.id,
        week_start: row.week_start,
        week_end: row.week_end,
        created_at: row.created_at,
        ...JSON.parse(row.report_json)
      };
    } catch {
      return null;
    }
  },

  getTicketsBetween(startDate: string, endDate: string): TicketRecord[] {
    const stmt = db.prepare(`
      SELECT * FROM tickets
      WHERE created_at >= ? AND created_at <= ?
      ORDER BY id ASC
    `);
    const rows = stmt.all(startDate, endDate);
    return rows.map(hydrateTicket).filter((t): t is TicketRecord => t !== null);
  }
};

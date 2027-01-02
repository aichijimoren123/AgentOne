import { mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { Database } from 'bun:sqlite'
import { createProject } from '../projects/project-store.ts'

/**
 * The SQLite files: the desk's (chats, projects, devices, background work) and the hub's. Schema and
 * migrations live here; each feature keeps its own queries next to it (`*-store.ts`).
 */

/**
 * How long a write waits when something outside the desk (the `sqlite3` shell, a backup) holds the
 * lock. Short on purpose: the wait blocks the whole event loop, every chat with it. Two desks on one
 * file are kept apart by the lease (`lease.ts`), not by waiting.
 */
const BUSY_TIMEOUT_MS = 250

/** Paired browsers. Shared by the standalone desk and the hub. */
const DEVICES_DDL = `CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL DEFAULT '',
      pairing_code_hash TEXT,
      pairing_expires_at INTEGER,
      pairing_attempts INTEGER NOT NULL DEFAULT 0,
      token_hash TEXT,
      created_at INTEGER NOT NULL,
      paired_at INTEGER,
      last_seen_at INTEGER
    );`

const SETTINGS_DDL = 'CREATE TABLE IF NOT EXISTS desk_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);'

/**
 * An account's GitHub account (docs/plan/github.md §3), on whichever server keeps accounts: a standalone desk or
 * the hub. Matched by GitHub's numeric id, which a rename does not change. Tokens are sealed (github/secret-box.ts).
 */
const GITHUB_LINKS_DDL = `CREATE TABLE IF NOT EXISTS github_links (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  github_id INTEGER NOT NULL UNIQUE,
  login TEXT NOT NULL,
  avatar_url TEXT,
  client_id TEXT NOT NULL,
  access_token TEXT NOT NULL,
  access_expires_at INTEGER,
  refresh_token TEXT,
  refresh_expires_at INTEGER,
  needs_reconnect INTEGER NOT NULL DEFAULT 0,
  linked_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS github_oauth_states (
  state TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('link', 'login', 'register')),
  user_id TEXT,
  browser_nonce TEXT NOT NULL,
  code_verifier TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  return_to TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);`

const AUTH_DDL = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner')),
    created_at INTEGER NOT NULL,
    display_name TEXT
  );

  CREATE TABLE IF NOT EXISTS auth_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL DEFAULT '',
    user_agent TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_seen_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_auth_sessions_token ON auth_sessions(token_hash);
  CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);

  CREATE TABLE IF NOT EXISTS password_reset_codes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_password_reset_user ON password_reset_codes(user_id);
`

/** Web Push subscriptions, per signed-in session. */
const PUSH_DDL = `CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_sent_at INTEGER,
      failures INTEGER NOT NULL DEFAULT 0,
      events TEXT
    );`

/**
 * The hub's database: accounts, sessions, joined terminals, bind codes, push subscriptions, and
 * settings (VAPID keys). No chats: those stay on the terminals.
 */
export function openHubDatabase(dataDir: string) {
  mkdirSync(dataDir, { recursive: true })
  const db = new Database(join(dataDir, 'agent-desk-hub.sqlite'), { create: true })
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};
    ${DEVICES_DDL}
    ${SETTINGS_DDL}
    ${AUTH_DDL}
    ${GITHUB_LINKS_DDL}
    CREATE INDEX IF NOT EXISTS idx_devices_token ON devices(token_hash);
    CREATE TABLE IF NOT EXISTS terminals (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      platform TEXT NOT NULL DEFAULT '',
      version TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS terminal_bind_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL UNIQUE,
      label TEXT,
      expires_at INTEGER NOT NULL,
      used_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_terminal_bind_codes_user ON terminal_bind_codes(user_id);
  `)
  addColumns(db, 'users', [['display_name', 'TEXT']])
  addColumns(db, 'devices', [['user_id', 'TEXT REFERENCES users(id) ON DELETE CASCADE']])
  addColumns(db, 'terminals', [['user_id', 'TEXT REFERENCES users(id) ON DELETE CASCADE']])
  db.exec(`CREATE INDEX IF NOT EXISTS idx_terminals_user ON terminals(user_id);`)
  migratePushSubscriptions(db)
  return db
}

/** Bump when the chat tables change shape. Older chat data is dropped; paired devices are kept. */
const SCHEMA_VERSION = 2

export function openDatabase(dataDir: string, defaultWorkspace: string) {
  mkdirSync(dataDir, { recursive: true })
  const db = new Database(join(dataDir, 'agent-desk.sqlite'), { create: true })
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};
  `)

  const { user_version: version } = db.query(`PRAGMA user_version`).get() as { user_version: number }
  if (version < SCHEMA_VERSION) {
    // v1 held mock-agent transcripts that a real agent has no context for.
    db.exec(`
      DROP TABLE IF EXISTS messages;
      DROP TABLE IF EXISTS sessions;
      DROP TABLE IF EXISTS projects;
      PRAGMA user_version = ${SCHEMA_VERSION};
    `)
  }

  db.exec(`
    ${DEVICES_DDL}
    ${AUTH_DDL}

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      workspace_path TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      title TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('working', 'settled')),
      pi_session_file TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    -- Separate from messages: side questions never change the transcript, its cursors, or its preview.
    CREATE TABLE IF NOT EXISTS side_chat_turns (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      question TEXT NOT NULL,
      quote TEXT,
      answer TEXT NOT NULL,
      error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_side_chat_session ON side_chat_turns(session_id);

    -- External thread handles are deliberately NOT sessions: never run, delete, or own a worktree.
    CREATE TABLE IF NOT EXISTS native_sessions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      runtime TEXT NOT NULL,
      runtime_ref TEXT NOT NULL,
      scope TEXT NOT NULL,
      hidden INTEGER NOT NULL DEFAULT 0,
      UNIQUE (runtime, scope, runtime_ref)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
      content TEXT NOT NULL DEFAULT '',
      tool_name TEXT,
      tool_input TEXT,
      attachments TEXT,
      tool_status TEXT CHECK (
        tool_status IS NULL OR tool_status IN ('pending', 'running', 'done', 'error', 'denied')
      ),
      status TEXT NOT NULL CHECK (status IN ('complete', 'streaming', 'pending')),
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_devices_token ON devices(token_hash);
    CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_messages_session_tool
      ON messages(session_id, tool_name, tool_status)
      WHERE role = 'tool';
  `)
  // Added after v2 shipped; old databases get the column in place.
  const columns = db.query(`PRAGMA table_info(messages)`).all() as { name: string }[]
  if (!columns.some((column) => column.name === 'attachments')) {
    db.exec(`ALTER TABLE messages ADD COLUMN attachments TEXT`)
  }
  addColumns(db, 'users', [['display_name', 'TEXT']])
  addColumns(db, 'devices', [['user_id', 'TEXT REFERENCES users(id) ON DELETE CASCADE']])
  dropSshHosts(db)
  migrateDisplayProjection(db)
  migrateWake(db)
  migrateTurnRollup(db)
  migrateSessionPullRequests(db)
  db.exec(GITHUB_LINKS_DDL)
  migratePushSubscriptions(db)
  migrateQueue(db)
  migrateWorktrees(db)
  migrateUploads(db)
  migrateMessageBlocked(db)
  migrateRuntimes(db)
  settleInterruptedWork(db)
  const { n } = db.query(`SELECT COUNT(*) AS n FROM projects`).get() as { n: number }
  if (n === 0) createProject(db, basename(defaultWorkspace) || 'Workspace', defaultWorkspace)
  return db
}

/**
 * SSH remote projects were removed: a machine with work on it runs its own terminal instead. A project
 * that was on a host keeps its chats, with a path no folder here has, so nothing runs in a local folder
 * that happens to share the host's path.
 */
function dropSshHosts(db: Database) {
  const columns = db.query(`PRAGMA table_info(projects)`).all() as { name: string }[]
  if (!columns.some((column) => column.name === 'host')) return
  db.exec(`
    UPDATE projects SET workspace_path = 'ssh://' || host || workspace_path WHERE host IS NOT NULL;
    ALTER TABLE projects DROP COLUMN host;
  `)
}

/** A previous server process died mid-turn. Nothing it started is still running. */
function settleInterruptedWork(db: Database) {
  db.exec(`
    UPDATE messages
    SET tool_status = 'error',
        status = 'complete',
        content = CASE WHEN content = '' THEN 'Interrupted: the server stopped before this finished.' ELSE content END
    WHERE role = 'tool' AND tool_status IN ('pending', 'running');
    -- A message queued for a turn that never delivered it: keep the text, say it did not go.
    UPDATE messages SET status = 'complete', queued = 'dropped'
    WHERE queued IN ('steer', 'followUp');
    UPDATE messages SET status = 'complete' WHERE status != 'complete';
    UPDATE sessions SET status = 'settled', run_kind = NULL WHERE status = 'working';
  `)
}

/**
 * A user message sent while the agent was working (docs/plan/lody-m1.md, L1): `steer` goes in as soon
 * as the running tool finishes, `followUp` after the turn. Cleared when delivered; `dropped` means the
 * server stopped before it got there.
 */
function migrateQueue(db: Database) {
  addColumns(db, 'messages', [['queued', 'TEXT']])
}

/** Which agent a chat runs on, and its id there (docs/plan/codex-runtime.md). Every older chat is pi's. */
function migrateRuntimes(db: Database) {
  addColumns(db, 'sessions', [
    ['runtime', "TEXT NOT NULL DEFAULT 'pi'"],
    ['runtime_ref', 'TEXT'],
  ])
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_sessions_runtime_ref ON sessions(runtime, runtime_ref) WHERE runtime_ref IS NOT NULL',
  )
}

function migrateMessageBlocked(db: Database) {
  addColumns(db, 'messages', [['blocked', 'TEXT']])
}

/**
 * Files uploaded for messages (docs/plan/file-attachments.md §3). `sent_at` is NULL while the upload is a
 * draft in the composer. `upload_refs` says which chat and message sent it. It has no foreign keys to chats or
 * messages: a transcript rebuild replaces message rows, and a deleted chat keeps its uploads for the file library.
 */
function migrateUploads(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS uploads (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      sent_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_uploads_sha256 ON uploads(sha256);
    CREATE INDEX IF NOT EXISTS idx_uploads_drafts ON uploads(created_at) WHERE sent_at IS NULL;
    CREATE TABLE IF NOT EXISTS upload_refs (
      upload_id TEXT NOT NULL REFERENCES uploads(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (upload_id, message_id)
    );
    CREATE INDEX IF NOT EXISTS idx_upload_refs_message ON upload_refs(message_id);
    CREATE INDEX IF NOT EXISTS idx_upload_refs_session ON upload_refs(session_id);
  `)
}

/**
 * A chat that works in a git worktree of its own (docs/plan/lody-m2.md §2). `worktree_path` is where
 * the agent works (the project's subfolder inside the worktree when the project is not the repository
 * root), `worktree_root` is what `git worktree remove` takes. All NULL for a chat in the project folder.
 */
function migrateWorktrees(db: Database) {
  addColumns(db, 'sessions', [
    ['worktree_path', 'TEXT'],
    ['worktree_root', 'TEXT'],
    ['branch', 'TEXT'],
    ['base_ref', 'TEXT'],
    ['base_commit', 'TEXT'],
  ])
}

/** Additive migration: never increment the historical destructive v2 migration. */
function migrateDisplayProjection(db: Database) {
  db.transaction(() => {
    const columns = db.query<{ name: string }, []>('PRAGMA table_info(messages)').all()
    const additions = [
      ['display_order', 'INTEGER NOT NULL DEFAULT 0'],
      ['item_order', 'INTEGER NOT NULL DEFAULT 0'],
      ['source_id', 'TEXT'],
      ['source_entry_id', 'TEXT'],
      ['item_key', 'TEXT'],
    ]
    for (const [name, type] of additions) {
      if (!columns.some((column) => column.name === name)) db.exec(`ALTER TABLE messages ADD COLUMN ${name} ${type}`)
    }
    if (!columns.some((column) => column.name === 'display_order')) {
      db.exec('UPDATE messages SET display_order = rowid')
    }
    db.exec(`CREATE TABLE IF NOT EXISTS display_sources (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      entry_id TEXT,
      display_order INTEGER NOT NULL,
      snapshot TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_display_source_item ON messages(source_id, item_key);
    CREATE INDEX IF NOT EXISTS idx_display_sources_session ON display_sources(session_id);
    CREATE INDEX IF NOT EXISTS idx_display_sources_session_order ON display_sources(session_id, display_order);
    CREATE INDEX IF NOT EXISTS idx_messages_session_order ON messages(session_id, display_order, item_order);`)
  })()
}

/** The wake queue. Adding a status means rebuilding it, since SQLite cannot alter a CHECK. */
const WAKE_COLUMNS = [
  'id',
  'session_id',
  'source',
  'dedupe_key',
  'summary',
  'payload',
  'occurred_at',
  'available_at',
  'expires_at',
  'status',
  'attempts',
  'batch_id',
  'hold',
  'reason',
  'error',
  'created_at',
  'finished_at',
]

const wakeTable = (name: string) => `CREATE TABLE ${name} (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  source TEXT NOT NULL CHECK (source IN ('manual', 'schedule', 'webhook', 'task')),
  dedupe_key TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload TEXT,
  occurred_at INTEGER NOT NULL,
  available_at INTEGER NOT NULL,
  expires_at INTEGER,
  status TEXT NOT NULL CHECK (status IN (
    'pending', 'judging', 'speaking', 'silent', 'suppressed', 'notified', 'failed', 'expired', 'cancelled'
  )),
  attempts INTEGER NOT NULL DEFAULT 0,
  batch_id TEXT,
  hold TEXT CHECK (hold IS NULL OR hold IN ('quiet-hours', 'chat-limit', 'daily-limit')),
  reason TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
)`

/**
 * The wake queue, desk settings, and two session columns: the model a chat last used and whether it
 * may speak up on its own. Never drops rows: an older queue is copied into the new shape.
 */
function migrateWake(db: Database) {
  db.transaction(() => {
    const columns = db.query<{ name: string }, []>('PRAGMA table_info(sessions)').all()
    if (!columns.some((column) => column.name === 'last_model'))
      db.exec('ALTER TABLE sessions ADD COLUMN last_model TEXT')
    if (!columns.some((column) => column.name === 'wake_enabled')) {
      db.exec('ALTER TABLE sessions ADD COLUMN wake_enabled INTEGER NOT NULL DEFAULT 1')
    }
    db.exec(SETTINGS_DDL)

    const existing = db
      .query<{ sql: string }, []>(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'wake_events'`)
      .get()
    if (!existing) {
      db.exec(wakeTable('wake_events'))
    } else if (!existing.sql.includes(`'suppressed'`)) {
      const kept = db
        .query<{ name: string }, []>('PRAGMA table_info(wake_events)')
        .all()
        .map((column) => column.name)
      const shared = WAKE_COLUMNS.filter((column) => kept.includes(column)).join(', ')
      db.exec(`DROP TABLE IF EXISTS wake_events_next;
        ${wakeTable('wake_events_next')};
        INSERT INTO wake_events_next (${shared}) SELECT ${shared} FROM wake_events;
        DROP TABLE wake_events;
        ALTER TABLE wake_events_next RENAME TO wake_events;`)
    }
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_wake_dedupe ON wake_events(session_id, dedupe_key);
    CREATE INDEX IF NOT EXISTS idx_wake_status ON wake_events(status, available_at);
    CREATE INDEX IF NOT EXISTS idx_wake_batch ON wake_events(batch_id);
    CREATE TABLE IF NOT EXISTS wake_schedules (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      note TEXT NOT NULL,
      spec TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      next_run_at INTEGER,
      last_run_at INTEGER,
      run_count INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL CHECK (created_by IN ('user', 'model')),
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_schedules_due ON wake_schedules(enabled, next_run_at);
    CREATE INDEX IF NOT EXISTS idx_schedules_session ON wake_schedules(session_id);
    CREATE TABLE IF NOT EXISTS webhooks (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      name TEXT NOT NULL,
      secret TEXT NOT NULL,
      urgent INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      use_count INTEGER NOT NULL DEFAULT 0,
      last_used_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_webhooks_session ON webhooks(session_id);
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      command TEXT NOT NULL,
      note TEXT NOT NULL,
      origin TEXT NOT NULL CHECK (origin IN ('agent', 'schedule')),
      schedule_id TEXT,
      scheduled_for INTEGER,
      status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed', 'timed_out', 'cancelled', 'interrupted')),
      exit_code INTEGER,
      timeout_ms INTEGER NOT NULL,
      urgent INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER,
      output TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      finished_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_run ON tasks(schedule_id, scheduled_for);
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, created_at);`)
    // Columns added after the wake tables first shipped.
    addColumns(db, 'wake_events', [['urgent', 'INTEGER NOT NULL DEFAULT 0']])
    addColumns(db, 'wake_schedules', [
      ['command', 'TEXT'],
      ['timeout_ms', 'INTEGER'],
      ['urgent', 'INTEGER NOT NULL DEFAULT 0'],
    ])
    addColumns(db, 'messages', [['wake', 'TEXT']])
    addColumns(db, 'display_sources', [['wake', 'TEXT']])
    const hadPreview = columns.some((column) => column.name === 'preview')
    addColumns(db, 'sessions', [
      ['approval_mode', "TEXT NOT NULL DEFAULT 'ask'"],
      ['last_wake_at', 'INTEGER'],
      ['run_kind', 'TEXT'],
      ['pi_sync_offset', 'INTEGER NOT NULL DEFAULT 0'],
      ['pi_sync_mtime', 'INTEGER NOT NULL DEFAULT 0'],
      ['pi_leaf_id', 'TEXT'],
      ['preview', 'TEXT'],
      ['pi_index_size', 'INTEGER NOT NULL DEFAULT 0'],
      ['pi_index_mtime', 'INTEGER NOT NULL DEFAULT 0'],
    ])
    if (!hadPreview) {
      db.exec(`
        UPDATE sessions SET preview = (
          SELECT substr(m.content, 1, 240)
          FROM messages m
          WHERE m.session_id = sessions.id AND m.role IN ('user', 'assistant') AND m.content != ''
          ORDER BY m.display_order DESC, m.item_order DESC, m.rowid DESC
          LIMIT 1
        ) WHERE preview IS NULL
      `)
    }
    db.exec(`CREATE INDEX IF NOT EXISTS idx_sessions_pi_file ON sessions(pi_session_file)`)
  })()
}

/** Paths each chat turn wrote, so the transcript card does not ask git when a session opens. */
function migrateTurnRollup(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS turn_changes (
      session_id TEXT NOT NULL,
      turn_id TEXT NOT NULL,
      prompt TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      paths TEXT NOT NULL,
      PRIMARY KEY (session_id, turn_id)
    );
    CREATE INDEX IF NOT EXISTS idx_turn_changes_session ON turn_changes(session_id, created_at);
  `)
  addColumns(db, 'sessions', [['turn_rollup_at', 'INTEGER']])
}

/** Pull requests a chat made or pushed the branch for (github/session-links.ts). */
function migrateSessionPullRequests(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS session_pull_requests (
      session_id TEXT NOT NULL,
      repo TEXT NOT NULL,
      number INTEGER,
      head TEXT,
      source TEXT NOT NULL CHECK (source IN ('created', 'pushed', 'branch', 'manual')),
      message_id TEXT,
      hidden INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_session_pr_number
      ON session_pull_requests(session_id, repo, number) WHERE number IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_session_pr_head
      ON session_pull_requests(session_id, repo, head) WHERE number IS NULL;
  `)
}

function migratePushSubscriptions(db: Database) {
  db.transaction(() => {
    const columns = db.query<{ name: string }, []>('PRAGMA table_info(push_subscriptions)').all()
    if (columns.length === 0) {
      db.exec(PUSH_DDL)
      return
    }
    if (!columns.some((column) => column.name === 'session_id')) {
      // Pre-account browser pairing cookies are retired on upgrade, so old device-keyed subscriptions
      // are replaced cleanly when the user signs in with an account session.
      db.exec(`DROP TABLE push_subscriptions; ${PUSH_DDL}`)
      return
    }
    // Which kinds this device wants (docs/plan/lody-m1.md, L2). NULL means every kind.
    if (!columns.some((column) => column.name === 'events')) {
      db.exec('ALTER TABLE push_subscriptions ADD COLUMN events TEXT')
    }
  })()
}

function addColumns(db: Database, table: string, columns: [string, string][]) {
  const existing = db
    .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
    .all()
    .map((column) => column.name)
  for (const [name, type] of columns) {
    if (!existing.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`)
  }
}

export function getSetting(db: Database, key: string) {
  const row = db.query<{ value: string }, [string]>('SELECT value FROM desk_settings WHERE key = ?').get(key)
  return row?.value ?? null
}

export function setSetting(db: Database, key: string, value: string) {
  db.query(
    'INSERT INTO desk_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value)
}

export function deleteSetting(db: Database, key: string) {
  db.query('DELETE FROM desk_settings WHERE key = ?').run(key)
}

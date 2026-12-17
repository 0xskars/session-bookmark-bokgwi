// Scenarios for `orca plugin check` and `orca plugin shot --scenario`, with sample sessions instead
// of the agents' real files, so README screenshots never show anyone's own work.
import { defineCheck } from 'orca/testing'
import { labelsOf, type LabelEntry } from '../model'
import type { SessionFolder, SessionRow, SessionsView } from '../protocol'

const NOW = Date.now()
const HOUR = 3_600_000
const DAY = 24 * HOUR
const API = '/work/acme-api'
const WEB = '/work/acme-web'
const RECON = '/work/payments-reconciliation-service'
const BILLING: SessionFolder = { id: `${API}::billing`, projectPath: API, name: 'Billing', color: 'blue' }
const SECURITY: SessionFolder = { id: `${API}::security`, projectPath: API, name: 'Security' }
const LANDING: SessionFolder = { id: `${WEB}::landing`, projectPath: WEB, name: 'Landing', color: 'green' }
/** The same name in another project is another folder, with its own colour. */
const WEB_BILLING: SessionFolder = { id: `${WEB}::billing`, projectPath: WEB, name: 'Billing', color: 'orange' }
/** A folder an earlier version left with no session in it. */
const DRAFTS: SessionFolder = { id: `${API}::drafts`, projectPath: API, name: 'Drafts' }
/** Labels made on their own; `docs` has no session yet. Who carries a label is each row's tags. */
const LABELS: LabelEntry[] = [
  { name: 'release', color: 'red' },
  { name: 'ui', color: 'purple' },
  { name: 'docs', color: 'yellow' }
]
const INCIDENTS: SessionFolder = { id: `${RECON}::incidents`, projectPath: RECON, name: 'Incident follow-ups and postmortems' }

const NAMES: Record<string, string> = { [API]: 'acme-api', [WEB]: 'acme-web', [RECON]: 'payments-reconciliation-service' }

function session(key: string, title: string, over: Partial<SessionRow>): SessionRow {
  const [agent = 'omp', sessionId = key] = key.split(':')
  const project = over.projectPath === undefined ? API : over.projectPath
  return {
    key,
    agent,
    sessionId,
    title,
    firstPrompt: title,
    lastReply: null,
    cwd: project ?? '/home/dev',
    cwdExists: true,
    projectPath: project,
    projectName: project ? NAMES[project] ?? null : null,
    branch: 'main',
    filePath: `/home/dev/.${agent}/sessions/${sessionId}.jsonl`,
    health: 'ok',
    interrupted: false,
    createdAt: NOW - 30 * HOUR,
    updatedAt: NOW - HOUR,
    messageCount: 40,
    sizeBytes: 90_000,
    touched: [],
    touchedCount: 0,
    running: false,
    terminalId: null,
    workspaceId: null,
    workspaceName: null,
    folderId: null,
    folderName: null,
    pinned: false,
    tags: [],
    score: 0,
    opens: 0,
    ...over
  }
}

const inFolder = (folder: SessionFolder) => ({ projectPath: folder.projectPath, folderId: folder.id, folderName: folder.name })

const ROWS: SessionRow[] = [
  session('omp:dark', 'Ship dark mode', {
    projectPath: WEB,
    pinned: true,
    updatedAt: NOW - 60_000,
    messageCount: 212,
    running: true,
    terminalId: 'term_1',
    tags: ['release', 'ui']
  }),
  session('claude:rate', 'Rate-limit public endpoints', { pinned: true, updatedAt: NOW - 2 * HOUR, messageCount: 88, tags: ['release'] }),
  session('claude:checkout', 'Fix flaky checkout test', {
    ...inFolder(BILLING),
    updatedAt: NOW - 3 * HOUR,
    messageCount: 41,
    tags: ['ci'],
    touched: ['test/checkout.spec.ts', 'src/billing/checkout.ts'],
    touchedCount: 4
  }),
  session('omp:webhooks', 'Retry webhooks with backoff', { ...inFolder(BILLING), updatedAt: NOW - 26 * HOUR, messageCount: 63, tags: ['release'] }),
  session('codex:tokens', 'Audit token refresh', { ...inFolder(SECURITY), updatedAt: NOW - 50 * HOUR, messageCount: 27 }),
  session('omp:tour', 'Remake the product tour video', { ...inFolder(LANDING), updatedAt: NOW - 5 * HOUR, messageCount: 120, tags: ['ui'] }),
  session('omp:invoice', 'Fix invoice rounding', { ...inFolder(WEB_BILLING), updatedAt: NOW - 8 * HOUR, messageCount: 52 }),
  session('claude:guide', 'Write the getting-started guide', { ...inFolder(LANDING), updatedAt: NOW - 70 * HOUR, messageCount: 35 }),
  session('omp:pg17', 'Migrate to Postgres 17', { updatedAt: NOW - 6 * HOUR, opens: 3, score: 2.6 }),
  session('claude:pr412', 'Review PR #412', { projectPath: WEB, updatedAt: NOW - 20 * HOUR, opens: 1, score: 0.9 }),
  session('omp:cache', 'Explain the build cache', { projectPath: null, cwd: '/home/dev', updatedAt: NOW - HOUR / 2 })
]

const LONG: SessionRow[] = [
  session(
    'omp:refunds',
    'Investigate why the nightly reconciliation job double-counts refunds issued across midnight in UTC+7 and UTC−5',
    { ...inFolder(INCIDENTS), pinned: true, updatedAt: NOW - 4 * HOUR, messageCount: 1874, touchedCount: 31, touched: ['src/jobs/reconcile/nightly-refund-window.ts'] }
  ),
  session('claude:ledger', 'Backfill the ledger snapshots for every merchant that migrated during the Q3 cut-over window', {
    ...inFolder(INCIDENTS),
    updatedAt: NOW - 30 * HOUR,
    messageCount: 642
  }),
  ...ROWS
]

const PROBLEMS: SessionRow[] = [
  session('claude:moved', 'Refactor the session store', { ...inFolder(SECURITY), cwd: '/work/old-checkout', cwdExists: false, health: 'cwd-gone', updatedAt: NOW - 9 * HOUR }),
  session('omp:halted', 'Split the billing worker', { ...inFolder(BILLING), interrupted: true, updatedAt: NOW - 2 * HOUR, messageCount: 318 }),
  session('codex:wiped', 'Prototype the export CLI', { pinned: true, filePath: null, health: 'transcript-missing', updatedAt: NOW - 3 * DAY }),
  session('omp:journal', 'Draft the release notes', { ...inFolder(LANDING), filePath: null, health: 'journal-only', updatedAt: NOW - DAY }),
  ...ROWS
]

/** Titles that read the same for their first 28 characters, the most a 300 px row shows. */
const SIMILAR: SessionRow[] = [
  session('omp:checkout-page', 'Fix flaky checkout test on the payment page', { ...inFolder(BILLING), updatedAt: NOW - 3 * HOUR, messageCount: 41 }),
  session('claude:checkout-form', 'Fix flaky checkout test on the payment form', { ...inFolder(BILLING), updatedAt: NOW - 26 * HOUR, messageCount: 63 }),
  session('omp:refund-utc7', 'Investigate why the nightly reconciliation job double-counts refunds in UTC+7', {
    ...inFolder(INCIDENTS),
    pinned: true,
    updatedAt: NOW - 4 * HOUR,
    messageCount: 1874
  }),
  session('codex:refund-utc5', 'Investigate why the nightly reconciliation job double-counts refunds in UTC−5', {
    ...inFolder(INCIDENTS),
    pinned: true,
    updatedAt: NOW - 30 * HOUR,
    messageCount: 642
  }),
  ...ROWS.filter((row) => row.key !== 'claude:checkout')
]

const view = (rows: SessionRow[], folders: SessionFolder[] = [BILLING, SECURITY, LANDING, WEB_BILLING]): SessionsView => ({
  rows,
  scannedAt: NOW,
  error: null,
  range: '3d',
  folders,
  labels: labelsOf(LABELS, rows)
})

const SAMPLE = { requests: { 'sessions.list': view(ROWS) } }
const OLD = ROWS.map((row) => ({ ...row, pinned: false, updatedAt: row.updatedAt - 9 * DAY }))

export default defineCheck({
  bookmarks: { ...SAMPLE, theme: 'dark' },
  'bookmarks-light': { ...SAMPLE, theme: 'light' },
  session: { ...SAMPLE, theme: 'dark', persisted: { plugin: { selected: 's:claude:checkout' } } },
  'session-light': { ...SAMPLE, theme: 'light', persisted: { plugin: { selected: 's:claude:checkout' } } },
  running: { ...SAMPLE, theme: 'dark', persisted: { plugin: { selected: 's:omp:dark' } } },
  cards: { ...SAMPLE, theme: 'dark', persisted: { plugin: { layout: 'cards' } } },
  'cards-selected': { ...SAMPLE, theme: 'dark', persisted: { plugin: { layout: 'cards', selected: 's:claude:checkout' } } },
  label: { ...SAMPLE, theme: 'dark', persisted: { plugin: { label: 'release' } } },
  'label-cards': { ...SAMPLE, theme: 'dark', persisted: { plugin: { label: 'release', layout: 'cards' } } },
  'label-empty': { ...SAMPLE, theme: 'dark', persisted: { plugin: { label: 'docs' } } },
  folder: { ...SAMPLE, theme: 'dark', persisted: { plugin: { selected: `folder:${BILLING.id}` } } },
  'folder-empty': {
    requests: { 'sessions.list': view(ROWS, [BILLING, SECURITY, LANDING, WEB_BILLING, DRAFTS]) },
    theme: 'dark',
    persisted: { plugin: { selected: `folder:${DRAFTS.id}` } }
  },
  'old-state': {
    ...SAMPLE,
    theme: 'dark',
    persisted: { plugin: { selected: `folder:${LANDING.id}`, collapsed: ['unfiled:/work/acme-api', 'project:/work/acme-web'], tab: 'bookmarks' } }
  },
  similar: {
    requests: { 'sessions.list': view(SIMILAR, [BILLING, SECURITY, LANDING, INCIDENTS]) },
    theme: 'dark',
    persisted: { plugin: { selected: 's:omp:checkout-page' } }
  },
  all: { ...SAMPLE, theme: 'dark', persisted: { plugin: { tab: 'all' } } },
  frequent: { ...SAMPLE, theme: 'light', persisted: { plugin: { tab: 'frequent' } } },
  empty: { requests: { 'sessions.list': view(ROWS.map((row) => ({ ...row, pinned: false, folderId: null, folderName: null }))) }, theme: 'light' },
  'range-empty': { requests: { 'sessions.list': view(OLD, []) }, theme: 'dark', persisted: { plugin: { tab: 'all' } } },
  long: {
    requests: { 'sessions.list': view(LONG, [BILLING, SECURITY, LANDING, INCIDENTS]) },
    theme: 'dark',
    persisted: { plugin: { selected: 's:omp:refunds' } }
  },
  problems: { requests: { 'sessions.list': view(PROBLEMS) }, theme: 'dark', persisted: { plugin: { selected: 's:claude:moved' } } },
  'problems-handoff': { requests: { 'sessions.list': view(PROBLEMS) }, theme: 'light', persisted: { plugin: { selected: 's:codex:wiped' } } },
  'stale-selection': { ...SAMPLE, theme: 'dark', persisted: { plugin: { selected: 's:omp:deleted-long-ago' } } }
})

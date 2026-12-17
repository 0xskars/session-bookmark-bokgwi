// Pure rules: preferences, project attribution, grouping and the resume commands. The worker reads
// the disk; this file decides what a row means.
import type { AccentColor, SessionFolder, SessionLabel, SessionRow, SessionsView, TimeRange } from './protocol'

export const PINS_KEY = 'pins.v1'
export const TAGS_KEY = 'tags.v1'
export const USAGE_KEY = 'usage.v1'
export const OVERRIDES_KEY = 'overrides.v1'
export const FOLDERS_KEY = 'folders.v1'
export const FOLDER_ASSIGNMENTS_KEY = 'folder-assignments.v1'
export const RANGE_KEY = 'range.v1'
/** Labels created on their own, and every label's colour. Who carries a label stays in `tags.v1`. */
export const LABELS_KEY = 'labels.v1'
export const DEFAULT_RANGE: TimeRange = '3d'
export const TAGS_MAX = 8
export const TAG_LENGTH = 24

export type Usage = Record<string, { opens: number; lastOpenedAt: number }>
export type Tags = Record<string, string[]>
export type ProjectOverride = { path: string; name: string }
export type Overrides = Record<string, ProjectOverride>
export type FolderAssignments = Record<string, string>
export type LabelEntry = { name: string; color?: AccentColor }

export type Prefs = {
  pins: readonly string[]
  tags: Tags
  usage: Usage
  overrides: Overrides
  folders: SessionFolder[]
  folderAssignments: FolderAssignments
  now: number
}

export const ACCENT_COLORS: readonly AccentColor[] = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'brown']

export function isAccentColor(value: unknown): value is AccentColor {
  return typeof value === 'string' && (ACCENT_COLORS as readonly string[]).includes(value)
}

/** A colour from input: a palette name, or null (and anything else) for the default. */
export function accentOf(value: unknown): AccentColor | null {
  return isAccentColor(value) ? value : null
}

export type Workspace = {
  id: string
  name: string
  path: string
  branch: string | null
  hostId: string | null
  project: string | null
}

export type OrcaSession = {
  sessionId: string
  agent: string
  title: string
  workspaceId: string | null
  branch: string | null
  createdAt: number | null
  updatedAt: number
  messageCount: number
  running: boolean
}

export type LiveAgent = {
  sessionId: string
  terminalId: string
  workspaceId: string
  agent: string
  title: string | null
  running: boolean
}

export type Touch = { path: string; weight: number }
export type RootOf = (path: string) => string | null
export type IgnorePath = (path: string) => boolean

export function keyOf(agent: string, sessionId: string): string {
  return `${agent}:${sessionId}`
}

export function projectLabel(path: string | null): string | null {
  if (!path) return null
  const clean = path.replace(/[\\/]+$/, '')
  const name = clean.slice(Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\')) + 1)
  return name || clean
}

function strings(value: unknown, limit = 1000): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string' && v.length > 0).slice(0, limit)
}



export function parsePins(value: unknown): string[] {
  return strings(value)
}

export function parseTags(value: unknown): Tags {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const out: Tags = {}
  for (const [key, tags] of Object.entries(value)) {
    const clean = strings(tags, TAGS_MAX)
    if (key && clean.length > 0) out[key] = clean
  }
  return out
}

export function parseUsage(value: unknown): Usage {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const out: Usage = {}
  for (const [key, row] of Object.entries(value)) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue
    const opens = Number('opens' in row ? row.opens : NaN)
    const at = Number('lastOpenedAt' in row ? row.lastOpenedAt : 0)
    if (!key || !Number.isFinite(opens) || opens < 0) continue
    out[key] = { opens: Math.floor(opens), lastOpenedAt: Number.isFinite(at) ? at : 0 }
  }
  return out
}

export function parseOverrides(value: unknown): Overrides {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const out: Overrides = {}
  for (const [key, row] of Object.entries(value)) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue
    const path = 'path' in row ? row.path : undefined
    const name = 'name' in row ? row.name : undefined
    if (typeof path === 'string' && path && typeof name === 'string' && name) out[key] = { path, name }
  }
  return out
}

export function folderIdFor(projectPath: string, name: string): string {
  return `${projectPath}::${name.toLowerCase()}`
}

export function normalizeFolderName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, ' ').slice(0, 40)
  return name || null
}

export function parseFolders(value: unknown): SessionFolder[] {
  if (!Array.isArray(value)) return []
  const out: SessionFolder[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue
    const projectPath = 'projectPath' in item ? item.projectPath : undefined
    const name = 'name' in item ? item.name : undefined
    if (typeof projectPath !== 'string' || !projectPath || typeof name !== 'string') continue
    const clean = normalizeFolderName(name)
    if (!clean) continue
    const id = folderIdFor(projectPath, clean)
    if (seen.has(id)) continue
    seen.add(id)
    const color = 'color' in item ? accentOf(item.color) : null
    out.push(color ? { id, projectPath, name: clean, color } : { id, projectPath, name: clean })
  }
  return out
}

/** Label entries by normalised name, first one winning; older data has none. */
export function parseLabels(value: unknown): LabelEntry[] {
  if (!Array.isArray(value)) return []
  const out: LabelEntry[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue
    const name = 'name' in item && typeof item.name === 'string' ? normalizeTag(item.name) : null
    if (!name || out.some((entry) => entry.name === name)) continue
    const color = 'color' in item ? accentOf(item.color) : null
    out.push(color ? { name, color } : { name })
  }
  return out
}

/** Every label once, by name: the entries and every tag the rows carry, with how many carry it. */
export function labelsOf(entries: readonly LabelEntry[], rows: readonly Pick<SessionRow, 'tags'>[]): SessionLabel[] {
  const counts = new Map<string, number>()
  for (const entry of entries) counts.set(entry.name, 0)
  for (const row of rows) for (const tag of row.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  return [...counts]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, count]) => {
      const color = entries.find((entry) => entry.name === name)?.color
      return color ? { name, color, count } : { name, count }
    })
}

/** Tags with `from` replaced by `to`, or removed when `to` is null; a session keeps each tag once. */
export function retag(tags: Tags, from: string, to: string | null): { tags: Tags; touched: number } {
  const out: Tags = {}
  let touched = 0
  for (const [key, list] of Object.entries(tags)) {
    const clean = list.map(normalizeTag).filter((tag): tag is string => tag !== null)
    if (!clean.includes(from)) {
      out[key] = list
      continue
    }
    touched++
    const next = [...new Set(clean.flatMap((tag) => (tag === from ? (to ? [to] : []) : [tag])))]
    if (next.length > 0) out[key] = next
  }
  return { tags: out, touched }
}

export function parseFolderAssignments(value: unknown): FolderAssignments {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const out: FolderAssignments = {}
  for (const [key, id] of Object.entries(value)) {
    if (key && typeof id === 'string' && id) out[key] = id
  }
  return out
}

export function folderFor(folders: readonly SessionFolder[], projectPath: string, rawName: string): SessionFolder | null {
  const name = normalizeFolderName(rawName)
  if (!name) return null
  const id = folderIdFor(projectPath, name)
  return folders.find((folder) => folder.id === id) ?? null
}

/** The first touched file is the cheapest useful folder suggestion; the user still confirms it. */
export function suggestFolder(row: Pick<SessionRow, 'touched'>): string | null {
  const first = row.touched[0]
  if (!first) return null
  const base = first.slice(Math.max(first.lastIndexOf('/'), first.lastIndexOf('\\')) + 1)
  const name = base.replace(/\.(?:[cm]?[jt]sx?|json|md|mdx|css|scss|html|ya?ml|toml|py|go|rs|java|kt|swift|sql)$/i, '')
  return normalizeFolderName(name)
}

export function normalizeTag(raw: string): string | null {
  const tag = raw
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, TAG_LENGTH)
  return tag || null
}

export function toggleTag(tags: readonly string[], raw: string): string[] {
  const tag = normalizeTag(raw)
  if (!tag) return [...tags]
  const set = new Set(tags)
  if (set.has(tag)) set.delete(tag)
  else if (set.size < TAGS_MAX) set.add(tag)
  return [...set]
}

/** Opens decay with a two-week half-life; a running session gets a small nudge, pins are grouped apart. */
export function scoreOf(usage: Usage, key: string, now: number, running: boolean): number {
  const row = usage[key]
  if (!row) return running ? 1 : 0
  const days = Math.max(0, (now - row.lastOpenedAt) / 86_400_000)
  return row.opens * Math.exp(-days / 14) + (running ? 1 : 0)
}

export function decorate(row: SessionRow, prefs: Prefs): SessionRow {
  const override = prefs.overrides[row.key]
  // Older tags read the way labels are written: lower case, dashes, each once.
  const tags = [...new Set((prefs.tags[row.key] ?? []).map(normalizeTag).filter((tag): tag is string => tag !== null))]
  const projectPath = override?.path ?? row.projectPath
  const assignment = prefs.folderAssignments[row.key]
  const folder = assignment
    ? prefs.folders.find((candidate) => candidate.id === assignment && candidate.projectPath === projectPath) ?? null
    : null
  return {
    ...row,
    projectPath,
    projectName: override?.name ?? row.projectName,
    folderId: folder?.id ?? null,
    folderName: folder?.name ?? null,
    pinned: prefs.pins.includes(row.key),
    tags: [...tags],
    score: scoreOf(prefs.usage, row.key, prefs.now, row.running),
    opens: prefs.usage[row.key]?.opens ?? 0
  }
}

export function decorateAll(rows: readonly SessionRow[], prefs: Prefs): SessionRow[] {
  return rows.map((row) => decorate(row, prefs))
}

export function viewOf(
  rows: SessionRow[],
  scannedAt: number,
  error: string | null = null,
  range: TimeRange = 'all',
  folders: SessionFolder[] = [],
  labels: SessionLabel[] = []
): SessionsView {
  return { rows, scannedAt, error, range, folders, labels }
}

export function matchesQuery(row: SessionRow, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const hay = [
    row.title,
    row.firstPrompt ?? '',
    row.projectName ?? '',
    row.agent,
    row.branch ?? '',
    row.cwd ?? '',
    ...row.tags,
    ...row.touched,
    row.folderName ?? ''
  ]
    .join('\n')
    .toLowerCase()
  return q.split(/\s+/).every((part) => hay.includes(part))
}

export type ListMode = 'bookmarks' | 'frequent' | 'all'

const RANGE_MS: Record<Exclude<TimeRange, 'all'>, number> = {
  '24h': 86_400_000,
  '3d': 3 * 86_400_000,
  '5d': 5 * 86_400_000
}

export function isTimeRange(value: unknown): value is TimeRange {
  return value === '24h' || value === '3d' || value === '5d' || value === 'all'
}

export function parseRange(value: unknown): TimeRange {
  return isTimeRange(value) ? value : DEFAULT_RANGE
}

/** Pinned rows ignore the clock; everything else is measured from its last activity. */
export function withinRange(row: Pick<SessionRow, 'pinned' | 'updatedAt'>, range: TimeRange, now: number): boolean {
  if (range === 'all' || row.pinned) return true
  return now - row.updatedAt <= RANGE_MS[range]
}

export function isBookmarked(row: Pick<SessionRow, 'pinned' | 'folderId'>): boolean {
  return row.pinned || Boolean(row.folderId)
}

/** Folders that still hold a session. An empty folder has nothing to show, so it is not kept. */
export function usedFolders(folders: readonly SessionFolder[], assignments: FolderAssignments): SessionFolder[] {
  const used = new Set(Object.values(assignments))
  return folders.filter((folder) => used.has(folder.id))
}

const FREQUENT_LIMIT = 20

/**
 * The rows one tab shows. A search stays inside its tab: Bookmarks searches bookmarks, Frequent
 * the frequent rows, and All every session regardless of the time range.
 */
export function tabRows(
  rows: readonly SessionRow[],
  mode: ListMode,
  query: string,
  range: TimeRange,
  now: number,
  label: string | null = null
): SessionRow[] {
  const q = query.trim()
  // A label shows everyone who carries it, bookmarked or not, from any project.
  if (mode === 'bookmarks' && label) return rows.filter((row) => row.tags.includes(label) && matchesQuery(row, q))
  if (mode === 'bookmarks') return rows.filter((row) => isBookmarked(row) && matchesQuery(row, q))
  if (mode === 'frequent') {
    return rows
      .filter((row) => !isBookmarked(row) && row.opens > 0 && withinRange(row, range, now) && matchesQuery(row, q))
      .sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt)
      .slice(0, FREQUENT_LIMIT)
  }
  return rows.filter((row) => (q ? matchesQuery(row, q) : withinRange(row, range, now)))
}

export type RowGroup = {
  id: string
  title: string
  kind: 'pinned' | 'frequent' | 'project' | 'unsorted' | 'folder' | 'unfiled'
  rows: SessionRow[]
  children?: RowGroup[]
}

const byImportance = (a: SessionRow, b: SessionRow): number =>
  Number(b.pinned) - Number(a.pinned) || b.score - a.score || b.updatedAt - a.updatedAt

/** A row appears once: pinned first, then project folders, then unfiled project rows. */
function projectGroups(rest: readonly SessionRow[]): RowGroup[] {
  const projects = new Map<string, { name: string; rows: SessionRow[] }>()
  const unsorted: SessionRow[] = []
  for (const row of rest) {
    if (!row.projectName) {
      unsorted.push(row)
      continue
    }
    const key = row.projectPath ?? row.projectName
    const bucket = projects.get(key) ?? { name: row.projectName, rows: [] }
    bucket.rows.push(row)
    projects.set(key, bucket)
  }
  const groups: RowGroup[] = []
  for (const [key, bucket] of [...projects].sort(
    (a, b) => b[1].rows.length - a[1].rows.length || a[1].name.localeCompare(b[1].name)
  )) {
    const rows = bucket.rows.sort(byImportance)
    const folders = new Map<string, { name: string; rows: SessionRow[]; at: number }>()
    const unfiled: SessionRow[] = []
    for (const row of rows) {
      if (row.folderId && row.folderName) {
        const folder = folders.get(row.folderId) ?? { name: row.folderName, rows: [], at: 0 }
        folder.rows.push(row)
        folder.at = Math.max(folder.at, row.updatedAt)
        folders.set(row.folderId, folder)
      } else {
        unfiled.push(row)
      }
    }
    const children: RowGroup[] = []
    if (folders.size > 0) {
      for (const [id, folder] of [...folders].sort(
        (a, b) => b[1].at - a[1].at || a[1].name.localeCompare(b[1].name)
      )) {
        children.push({ id: `folder:${id}`, title: folder.name, kind: 'folder', rows: folder.rows.sort(byImportance) })
      }
      if (unfiled.length > 0) {
        children.push({ id: `unfiled:${key}`, title: 'Unfiled', kind: 'unfiled', rows: unfiled.sort(byImportance) })
      }
    }
    groups.push({
      id: `project:${key}`,
      title: bucket.name,
      kind: 'project',
      rows,
      ...(children.length > 0 ? { children } : {})
    })
  }
  if (unsorted.length > 0) groups.push({ id: 'unsorted', title: 'Unsorted', kind: 'unsorted', rows: unsorted.sort(byImportance) })
  return groups
}

function withPinned(rows: readonly SessionRow[]): RowGroup[] {
  const pinned = rows.filter((row) => row.pinned).sort(byImportance)
  if (pinned.length === 0) return []
  return [{ id: 'pinned', title: 'Pinned', kind: 'pinned', rows: pinned }]
}

/** Pinned first, then Project → Folder → Session. Frequent is one flat group; a row appears once. */
export function groupRows(
  rows: readonly SessionRow[],
  mode: ListMode = 'bookmarks',
  query = '',
  range: TimeRange = '3d',
  now = Date.now(),
  label: string | null = null
): RowGroup[] {
  const shown = tabRows(rows, mode, query, range, now, label)
  if (mode === 'frequent') {
    return shown.length > 0 ? [{ id: 'frequent', title: 'Frequently opened', kind: 'frequent', rows: shown }] : []
  }
  return [...withPinned(shown), ...projectGroups(shown.filter((row) => !row.pinned))]
}

export function relativeAge(now: number, at: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 60) return 'now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 14) return `${days}d`
  const weeks = Math.floor(days / 7)
  if (weeks < 8) return `${weeks}w`
  const months = Math.floor(days / 30)
  return months < 12 ? `${months}mo` : `${Math.floor(days / 365)}y`
}

export function quoteShell(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/** The command that starts this session's CLI in a terminal, or null when only a handoff can work. */
export function cliResume(row: SessionRow, fallbackDir: string | null): string | null {
  if (!row.filePath) return null
  const cwd = row.cwdExists && row.cwd ? row.cwd : null
  const project = row.projectPath && row.projectPath.length > 0 ? row.projectPath : fallbackDir
  switch (row.agent) {
    case 'omp': {
      const dir = cwd ?? project
      return `omp --resume ${quoteShell(row.filePath)}${dir ? ` --cwd ${quoteShell(dir)}` : ''}`
    }
    case 'claude':
      return cwd ? `cd ${quoteShell(cwd)} && claude --resume ${quoteShell(row.sessionId)}` : null
    case 'codex':
      return cwd ? `cd ${quoteShell(cwd)} && codex resume ${quoteShell(row.sessionId)}` : null
    default:
      return null
  }
}

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)

export function handoffPrompt(row: SessionRow): string {
  const lines = [
    'Continue the work from an earlier agent session that cannot be resumed here.',
    '',
    `Title: ${row.title}`,
    `Agent: ${row.agent}`,
    `Project: ${row.projectName ?? 'unknown'}`,
    `Original cwd: ${row.cwd ?? 'unknown'}${row.cwd && !row.cwdExists ? ' (gone)' : ''}`
  ]
  if (row.branch) lines.push(`Branch: ${row.branch}`)
  if (row.firstPrompt) lines.push('', `First request:`, clip(row.firstPrompt, 1200))
  if (row.lastReply) lines.push('', `Last answer:`, clip(row.lastReply, 1200))
  if (row.touched.length > 0) lines.push('', `Files it touched:`, ...row.touched.slice(0, 8).map((file) => `- ${file}`))
  lines.push('', 'Start by reading the project and the files above, then ask me what to do next.')
  return clip(lines.join('\n'), 4000)
}

/** The deepest workspace whose path holds `path`; ties go to the longer path. */
export function workspaceForPath(path: string | null, workspaces: readonly Workspace[]): Workspace | null {
  if (!path) return null
  const clean = path.replace(/[\\/]+$/, '')
  let best: Workspace | null = null
  for (const workspace of workspaces) {
    const root = workspace.path.replace(/[\\/]+$/, '')
    if (!root) continue
    if (clean === root || clean.startsWith(`${root}/`) || clean.startsWith(`${root}\\`)) {
      if (!best || root.length > best.path.length) best = workspace
    }
  }
  return best
}

export function workspaceFor(row: SessionRow, workspaces: readonly Workspace[]): Workspace | null {
  const byId = workspaces.find((w) => w.id === row.workspaceId)
  if (byId) return byId
  return workspaceForPath(row.projectPath ?? row.cwd, workspaces)
}

export type Attribution = {
  path: string | null
  name: string | null
  files: string[]
  touchedCount: number
  corrected: boolean
}

/** Project from the files a session touched, falling back to the cwd's git root. */
export function attribute(cwd: string | null, touches: readonly Touch[], rootOf: RootOf, ignore: IgnorePath): Attribution {
  const cwdRoot = cwd ? rootOf(cwd) : null
  const weights = new Map<string, number>()
  const files = new Map<string, Map<string, number>>()
  let total = 0
  let count = 0
  for (const touch of touches) {
    if (!touch.path || ignore(touch.path)) continue
    const root = rootOf(touch.path)
    if (!root) continue
    const weight = Math.max(0, touch.weight)
    if (weight === 0) continue
    weights.set(root, (weights.get(root) ?? 0) + weight)
    total += weight
    count++
    const relative = touch.path.startsWith(`${root}/`) ? touch.path.slice(root.length + 1) : touch.path
    const list = files.get(root) ?? new Map<string, number>()
    list.set(relative, (list.get(relative) ?? 0) + weight)
    files.set(root, list)
  }
  const top = [...weights].sort((a, b) => b[1] - a[1])[0] ?? null
  const strong = top !== null && total > 0 && top[1] >= 2 && top[1] / total >= 0.6
  const chosen = cwdRoot && !(strong && top[0] !== cwdRoot) ? cwdRoot : top?.[0] ?? cwdRoot
  const relative = chosen ? files.get(chosen) : undefined
  const topFiles = relative
    ? [...relative]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([path]) => path)
    : []
  return {
    path: chosen,
    name: projectLabel(chosen),
    files: topFiles,
    touchedCount: count,
    corrected: Boolean(chosen && cwdRoot && chosen !== cwdRoot)
  }
}

/** A row from Agent Session History that has no transcript on this disk. */
function journalRow(session: OrcaSession, workspaces: readonly Workspace[]): SessionRow {
  const workspace = workspaces.find((w) => w.id === session.workspaceId) ?? null
  return {
    key: keyOf(session.agent, session.sessionId),
    agent: session.agent,
    sessionId: session.sessionId,
    title: session.title || session.sessionId,
    firstPrompt: null,
    lastReply: null,
    cwd: workspace?.path ?? null,
    cwdExists: Boolean(workspace?.path),
    projectPath: workspace?.path ?? null,
    projectName: workspace?.project ?? workspace?.name ?? projectLabel(workspace?.path ?? null),
    branch: session.branch ?? workspace?.branch ?? null,
    filePath: null,
    health: 'journal-only',
    interrupted: false,
    createdAt: session.createdAt ?? session.updatedAt,
    updatedAt: session.updatedAt,
    messageCount: session.messageCount,
    sizeBytes: 0,
    touched: [],
    touchedCount: 0,
    running: session.running,
    terminalId: null,
    workspaceId: session.workspaceId,
    workspaceName: workspace?.name ?? null,
    folderId: null,
    folderName: null,
    pinned: false,
    tags: [],
    score: 0,
    opens: 0
  }
}

/** Adds Orca's own history and live terminals to the rows read from disk. */
export function mergeOrca(
  rows: readonly SessionRow[],
  sessions: readonly OrcaSession[],
  workspaces: readonly Workspace[],
  live: readonly LiveAgent[]
): SessionRow[] {
  const byKey = new Map(rows.map((row) => [row.key, { ...row }]))
  const liveBySession = new Map(live.map((agent) => [agent.sessionId, agent]))
  for (const session of sessions) {
    const key = keyOf(session.agent, session.sessionId)
    const found = byKey.get(key)
    const workspace = workspaces.find((w) => w.id === session.workspaceId) ?? null
    const liveAgent = liveBySession.get(session.sessionId)
    if (!found) {
      const row = journalRow(session, workspaces)
      row.running = session.running || Boolean(liveAgent)
      row.terminalId = liveAgent?.terminalId ?? null
      byKey.set(key, row)
      continue
    }
    found.running = session.running || Boolean(liveAgent)
    found.terminalId = liveAgent?.terminalId ?? null
    found.workspaceId = session.workspaceId ?? found.workspaceId
    found.workspaceName = workspace?.name ?? found.workspaceName
    found.branch = session.branch ?? found.branch
    found.messageCount = Math.max(found.messageCount, session.messageCount)
    if (!found.title || found.title === found.sessionId) found.title = session.title || found.title
  }
  for (const agent of live) {
    const found = [...byKey.values()].find((row) => row.sessionId === agent.sessionId)
    if (found) {
      found.running = agent.running
      found.terminalId = agent.terminalId
      found.workspaceId = agent.workspaceId
      found.workspaceName = workspaces.find((w) => w.id === agent.workspaceId)?.name ?? found.workspaceName
      continue
    }
    const workspace = workspaces.find((w) => w.id === agent.workspaceId) ?? null
    byKey.set(keyOf(agent.agent, agent.sessionId), {
      key: keyOf(agent.agent, agent.sessionId),
      agent: agent.agent,
      sessionId: agent.sessionId,
      title: agent.title || agent.sessionId,
      firstPrompt: null,
      lastReply: null,
      cwd: workspace?.path ?? null,
      cwdExists: Boolean(workspace?.path),
      projectPath: workspace?.path ?? null,
      projectName: workspace?.project ?? workspace?.name ?? null,
      branch: workspace?.branch ?? null,
      filePath: null,
      health: 'journal-only',
      interrupted: false,
      createdAt: 0,
      updatedAt: Date.now(),
      messageCount: 0,
      sizeBytes: 0,
      touched: [],
      touchedCount: 0,
      running: agent.running,
      terminalId: agent.terminalId,
      workspaceId: agent.workspaceId,
      workspaceName: workspace?.name ?? null,
      folderId: null,
      folderName: null,
      pinned: false,
      tags: [],
      score: 0,
    opens: 0
    })
  }
  return [...byKey.values()]
}

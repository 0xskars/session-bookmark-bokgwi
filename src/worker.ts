// The panel's only reader and writer: it scans the agents' session stores, merges Orca's live state,
// keeps pins/tags/usage in the plugin's storage, and runs the resume ladder.
import type { HostParams, JsonValue } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  accentOf,
  FOLDER_ASSIGNMENTS_KEY,
  FOLDERS_KEY,
  LABELS_KEY,
  labelsOf,
  OVERRIDES_KEY,
  PINS_KEY,
  TAGS_KEY,
  USAGE_KEY,
  cliResume,
  decorateAll,
  folderFor,
  folderIdFor,
  handoffPrompt,
  isBookmarked,
  mergeOrca,
  normalizeFolderName,
  normalizeTag,
  parseFolderAssignments,
  parseFolders,
  parseLabels,
  parseOverrides,
  parsePins,
  parseTags,
  parseUsage,
  toggleTag,
  usedFolders,
  isTimeRange,
  parseRange,
  RANGE_KEY,
  retag,
  TAGS_MAX,
  type LabelEntry,
  viewOf,
  workspaceFor,
  type FolderAssignments,
  type LiveAgent,
  type OrcaSession,
  type Prefs,
  type Workspace
} from './model'
import type { AccentColor, ResumeMode, SessionFolder, SessionLabel, SessionRow, SessionsView } from './protocol'
import { scanSessions } from './scan'

const VIEW_KEY = 'view.v2'
const STATUS_ITEM = 'session-count'
const RESUMABLE: Readonly<Record<string, true>> = {
  claude: true, codebuddy: true, codex: true, qoder: true, 'qoder-cn': true, 'qwen-code': true, antigravity: true, opencode: true,
  opencode2: true, pi: true, 'mimo-code': true, droid: true, grok: true, devin: true, omp: true, 'prime-agent': true, copilot: true,
  cursor: true, kimi: true, muse: true, zcode: true, dsh: true, jcode: true, kiro: true, hermes: true, gemini: true
}
const MODES: readonly ResumeMode[] = ['auto', 'orca', 'cli', 'handoff']
const SUPPORTED: Readonly<Record<string, true>> = { omp: true, claude: true, codex: true }

function enabledAgent(agent: string, enabled: { omp: boolean; claude: boolean; codex: boolean }): boolean {
  return SUPPORTED[agent] === true && enabled[agent as 'omp' | 'claude' | 'codex']
}
const invalid = (message: string): Error => Object.assign(new Error(message), { code: 'invalid_params' })

type Settings = {
  omp: boolean
  claude: boolean
  codex: boolean
  mode: ResumeMode
  cacheSeconds: number
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function inputOf(input: unknown): Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
}

function keyOfInput(input: unknown): string {
  const key = text(inputOf(input).key)
  if (!key) throw invalid('key must be a session key from sessions.list')
  return key
}

function modeOf(input: unknown, fallback: ResumeMode): ResumeMode {
  const mode = inputOf(input).mode
  if (mode === undefined) return fallback
  if (typeof mode !== 'string' || !MODES.includes(mode as ResumeMode)) throw invalid(`mode must be one of ${MODES.join(', ')}`)
  return mode as ResumeMode
}

function settingsOf(raw: Record<string, JsonValue>): Settings {
  const bool = (key: string, fallback: boolean): boolean => (typeof raw[key] === 'boolean' ? raw[key] : fallback)
  const value = raw['resume.mode']
  const mode = typeof value === 'string' && MODES.includes(value as ResumeMode) ? (value as ResumeMode) : 'auto'
  const seconds = Number(raw['cache.seconds'])
  return {
    omp: bool('scan.omp', true),
    claude: bool('scan.claude', true),
    codex: bool('scan.codex', true),
    mode,
    cacheSeconds: Number.isFinite(seconds) ? Math.min(600, Math.max(5, seconds)) : 30
  }
}

function isRow(value: unknown): value is SessionRow {
  return (
    typeof value === 'object' &&
    value !== null &&
    'key' in value &&
    typeof value.key === 'string' &&
    'sessionId' in value &&
    typeof value.sessionId === 'string' &&
    'agent' in value &&
    typeof value.agent === 'string' &&
    'title' in value &&
    typeof value.title === 'string'
  )
}

/** A view is kept in chunks: one plugin storage value may not exceed 256 KiB. */
const VIEW_CHUNK = 50

function viewMeta(value: unknown): { at: number; chunks: number } | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const at = 'at' in value ? value.at : undefined
  const chunks = 'chunks' in value ? value.chunks : undefined
  if (typeof at !== 'number' || typeof chunks !== 'number' || !Number.isInteger(chunks) || chunks < 0) return null
  return { at, chunks }
}

async function loadView(orca: OrcaWorkerApi): Promise<{ at: number; rows: SessionRow[] } | null> {
  const raw = await orca.storage.get(VIEW_KEY)
  const meta = viewMeta(raw)
  if (!meta) return null
  const parts = await Promise.all(Array.from({ length: meta.chunks }, (_, index) => orca.storage.get(`${VIEW_KEY}:${index}`)))
  const rows = parts.flatMap((part) => (Array.isArray(part) ? part.filter(isRow) : []))
  return { at: meta.at, rows }
}

async function saveView(orca: OrcaWorkerApi, at: number, rows: readonly SessionRow[]): Promise<void> {
  const chunks = Math.ceil(rows.length / VIEW_CHUNK)
  for (let index = 0; index < chunks; index++) {
    await orca.storage.set(`${VIEW_KEY}:${index}`, rows.slice(index * VIEW_CHUNK, (index + 1) * VIEW_CHUNK))
  }
  await orca.storage.set(VIEW_KEY, { at, chunks })
  const keys = await orca.storage.keys()
  for (const key of keys) {
    if (!key.startsWith(`${VIEW_KEY}:`)) continue
    const index = Number(key.slice(VIEW_KEY.length + 1))
    if (!Number.isInteger(index) || index >= chunks) await orca.storage.delete(key)
  }
}

async function readWorkspaces(orca: OrcaWorkerApi): Promise<Workspace[]> {
  try {
    const { workspaces } = await orca.host.call('workspace.list')
    return workspaces.map((workspace) => ({
      id: workspace.id,
      name: workspace.name,
      path: workspace.path,
      branch: workspace.branch,
      hostId: workspace.hostId,
      project: workspace.project ?? null
    }))
  } catch (error) {
    orca.log(`workspace.list failed: ${errorText(error)}`)
    return []
  }
}

async function readHistory(orca: OrcaWorkerApi, enabled: { omp: boolean; claude: boolean; codex: boolean }): Promise<OrcaSession[]> {
  if (!orca.host.has('agent.listSessions')) return []
  try {
    const { sessions } = await orca.host.call('agent.listSessions', { limit: 200 })
    return sessions.filter((session) => enabledAgent(session.agent, enabled)).map((session) => ({
      sessionId: session.sessionId,
      agent: session.agent,
      title: session.title,
      workspaceId: session.workspaceId,
      branch: session.branch,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      messageCount: session.messageCount,
      running: session.running
    }))
  } catch (error) {
    orca.log(`Session history is unavailable: ${error instanceof Error ? error.message : String(error)}`)
    return []
  }
}

/** Terminal ids of the agents Orca can focus, by live workspace. */
async function readLive(orca: OrcaWorkerApi, workspaces: readonly Workspace[], enabled: { omp: boolean; claude: boolean; codex: boolean }): Promise<LiveAgent[]> {
  if (!orca.host.has('agents.list')) return []
  const local = workspaces.filter((workspace) => workspace.hostId === null || workspace.hostId === 'local')
  const found = await Promise.all(
    local.map(async (workspace) => {
      try {
        const { agents } = await orca.host.call('agents.list', { workspaceId: workspace.id })
        return agents.flatMap((agent): LiveAgent[] => {
          if (!agent.sessionId || !agent.agent || !enabledAgent(agent.agent, enabled)) return []
          return [
            {
              sessionId: agent.sessionId,
              terminalId: agent.terminalId ?? '',
              workspaceId: workspace.id,
              agent: agent.agent ?? '',
              title: agent.title,
              running: agent.state === 'working' || agent.state === 'blocked' || agent.state === 'waiting'
            }
          ]
        })
      } catch {
        return []
      }
    })
  )
  return found.flat()
}

async function readPrefs(orca: OrcaWorkerApi, now: number): Promise<Prefs> {
  const [pins, tags, usage, overrides, folders, folderAssignments] = await Promise.all([
    orca.storage.get(PINS_KEY),
    orca.storage.get(TAGS_KEY),
    orca.storage.get(USAGE_KEY),
    orca.storage.get(OVERRIDES_KEY),
    orca.storage.get(FOLDERS_KEY),
    orca.storage.get(FOLDER_ASSIGNMENTS_KEY)
  ])
  return {
    pins: parsePins(pins),
    tags: parseTags(tags),
    usage: parseUsage(usage),
    overrides: parseOverrides(overrides),
    folders: parseFolders(folders),
    folderAssignments: parseFolderAssignments(folderAssignments),
    now
  }
}

async function recordUse(orca: OrcaWorkerApi, key: string): Promise<void> {
  const usage = parseUsage(await orca.storage.get(USAGE_KEY))
  const before = usage[key]
  usage[key] = { opens: (before?.opens ?? 0) + 1, lastOpenedAt: Date.now() }
  await orca.storage.set(USAGE_KEY, usage)
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default function activate(orca: OrcaWorkerApi): void {
  /** Raw merged rows, before pins and tags; storage is the durable copy. */
  let memory: { at: number; rows: SessionRow[] } | null = null
  let lastError: string | null = null
  /** One scan at a time: the status bar and a newly opened panel often ask together. */
  let scanning: Promise<SessionRow[]> | null = null

  async function rawRows(force = false): Promise<SessionRow[]> {
    const now = Date.now()
    const settings = settingsOf(await orca.settings.get())
    if (!force && memory && now - memory.at < settings.cacheSeconds * 1000) return memory.rows
    if (!force) {
      const stored = await loadView(orca)
      if (stored && now - stored.at < settings.cacheSeconds * 1000) {
        memory = stored
        return stored.rows
      }
    }
    if (scanning) {
      const current = scanning
      if (!force) return current
      await current.catch(() => undefined)
    }
    const run = (async (): Promise<SessionRow[]> => {
      const scanned = await scanSessions({
        agents: { omp: settings.omp, claude: settings.claude, codex: settings.codex }
      })
      lastError = scanned.errors.length > 0 ? `${scanned.errors.length} session file(s) could not be read` : null
      for (const error of scanned.errors.slice(0, 5)) orca.log(`Scan skipped ${error}`)
      const workspaces = await readWorkspaces(orca)
      const [history, live] = await Promise.all([readHistory(orca, settings), readLive(orca, workspaces, settings)])
      const rows = mergeOrca(scanned.rows, history, workspaces, live)
      memory = { at: Date.now(), rows }
      await saveView(orca, memory.at, rows).catch((error: unknown) => orca.log(`Could not keep the session index: ${errorText(error)}`))
      updateStatus(rows).catch(() => undefined)
      return rows
    })()
    scanning = run
    try {
      return await run
    } finally {
      if (scanning === run) scanning = null
    }
  }

  async function updateStatus(rows: readonly SessionRow[]): Promise<void> {
    const marked = decorateAll(rows, await readPrefs(orca, Date.now())).filter(isBookmarked)
    const pinned = marked.filter((row) => row.pinned).length
    await orca.host.call('statusBar.update', {
      id: STATUS_ITEM,
      text: String(marked.length),
      tooltip: `${marked.length} bookmarked session${marked.length === 1 ? '' : 's'} · ${pinned} pinned`,
      visible: true
    })
  }

  function refreshStatus(): void {
    rawRows()
      .then(updateStatus)
      .catch(() => undefined)
  }

  /**
   * Saves the folder assignments and drops folders no session uses any more, except `keep`: a
   * folder the person just renamed stays even when it holds nothing yet.
   */
  async function saveAssignments(assignments: FolderAssignments, folders?: SessionFolder[], keep?: string): Promise<SessionFolder[]> {
    const all = folders ?? parseFolders(await orca.storage.get(FOLDERS_KEY))
    const used = usedFolders(all, assignments)
    const kept = keep && !used.some((folder) => folder.id === keep) ? all.filter((folder) => folder.id === keep || used.includes(folder)) : used
    await orca.storage.set(FOLDER_ASSIGNMENTS_KEY, assignments)
    await orca.storage.set(FOLDERS_KEY, kept)
    refreshStatus()
    return kept
  }

  async function currentView(force = false): Promise<SessionsView> {
    const rows = await rawRows(force)
    const prefs = await readPrefs(orca, Date.now())
    const range = parseRange(await orca.storage.get(RANGE_KEY))
    const decorated = decorateAll(rows, prefs)
    const labels = labelsOf(parseLabels(await orca.storage.get(LABELS_KEY)), decorated)
    return viewOf(decorated, Date.now(), lastError, range, prefs.folders, labels)
  }

  function rowOf(rows: readonly SessionRow[], key: string): SessionRow {
    const row = rows.find((candidate) => candidate.key === key)
    if (!row) throw invalid(`no session with key ${key}; pick one from sessions.list`)
    return row
  }

  orca.panels.handle('sessions.list', async (input) => currentView(inputOf(input).force === true))

  orca.panels.handle('sessions.refresh', async () => currentView(true))

  orca.panels.handle('sessions.range', async (input) => {
    const range = inputOf(input).range
    if (!isTimeRange(range)) throw invalid('range must be 24h, 3d, 5d or all')
    await orca.storage.set(RANGE_KEY, range)
    return { range }
  })

  /** Keeps a label's entry, so it stays listed with no sessions and keeps its colour. */
  async function registerLabel(name: string, color?: AccentColor | null): Promise<LabelEntry> {
    const entries = parseLabels(await orca.storage.get(LABELS_KEY))
    let entry = entries.find((item) => item.name === name)
    if (!entry) {
      entry = { name }
      entries.push(entry)
    }
    if (color !== undefined) {
      if (color) entry.color = color
      else delete entry.color
    }
    await orca.storage.set(LABELS_KEY, entries)
    return entry
  }

  async function labelView(name: string): Promise<SessionLabel> {
    const current = await currentView()
    return current.labels.find((label) => label.name === name) ?? { name, count: 0 }
  }

  function labelName(value: unknown): string {
    const name = typeof value === 'string' ? normalizeTag(value) : null
    if (!name) throw invalid('a label needs a letter or a number, such as release or ui')
    return name
  }

  orca.panels.handle('labels.create', async (input) => {
    const name = labelName(inputOf(input).name)
    const color = inputOf(input).color
    await registerLabel(name, color === undefined ? undefined : accentOf(color))
    return { label: await labelView(name) }
  })

  orca.panels.handle('labels.update', async (input) => {
    const name = labelName(inputOf(input).name)
    const rawTo = inputOf(input).to
    const to = rawTo === undefined ? name : labelName(rawTo)
    const rawColor = inputOf(input).color
    const entries = parseLabels(await orca.storage.get(LABELS_KEY))
    const source = entries.find((entry) => entry.name === name)
    const target = entries.find((entry) => entry.name === to)
    if (to !== name) {
      const tags = parseTags(await orca.storage.get(TAGS_KEY))
      await orca.storage.set(TAGS_KEY, retag(tags, name, to).tags)
      // A name in use merges the two; the label it merges into keeps its own colour.
      const kept = entries.filter((entry) => entry.name !== name)
      if (!target) kept.push(source?.color ? { name: to, color: source.color } : { name: to })
      await orca.storage.set(LABELS_KEY, kept)
    }
    if (rawColor !== undefined) await registerLabel(to, accentOf(rawColor))
    else if (to === name) await registerLabel(to)
    return { label: await labelView(to) }
  })

  orca.panels.handle('labels.delete', async (input) => {
    const name = labelName(inputOf(input).name)
    const tags = parseTags(await orca.storage.get(TAGS_KEY))
    const result = retag(tags, name, null)
    await orca.storage.set(TAGS_KEY, result.tags)
    await orca.storage.set(
      LABELS_KEY,
      parseLabels(await orca.storage.get(LABELS_KEY)).filter((entry) => entry.name !== name)
    )
    return { removed: result.touched }
  })

  orca.panels.handle('labels.set', async (input) => {
    const key = keyOfInput(input)
    rowOf(await rawRows(), key)
    const name = labelName(inputOf(input).name)
    const member = inputOf(input).member === true
    const tags = parseTags(await orca.storage.get(TAGS_KEY))
    const own = [...new Set((tags[key] ?? []).map(normalizeTag).filter((tag): tag is string => tag !== null))]
    const next = member ? (own.includes(name) ? own : [...own, name]) : own.filter((tag) => tag !== name)
    if (next.length > TAGS_MAX) throw invalid(`a session carries at most ${TAGS_MAX} labels`)
    if (next.length > 0) tags[key] = next
    else delete tags[key]
    await orca.storage.set(TAGS_KEY, tags)
    await registerLabel(name)
    return { labels: next }
  })

  orca.panels.handle('sessions.folder.color', async (input) => {
    const id = text(inputOf(input).id)
    if (!id) throw invalid('id must be a folder id from sessions.list')
    const folders = parseFolders(await orca.storage.get(FOLDERS_KEY))
    const folder = folders.find((item) => item.id === id)
    if (!folder) throw invalid('no folder with that id; refresh and try again')
    const color = accentOf(inputOf(input).color)
    if (color) folder.color = color
    else delete folder.color
    await orca.storage.set(FOLDERS_KEY, folders)
    return { folder }
  })

  orca.panels.handle('sessions.folder.set', async (input) => {
    const key = keyOfInput(input)
    const row = rowOf(await rawRows(), key)
    const overrides = parseOverrides(await orca.storage.get(OVERRIDES_KEY))
    const projectPath = overrides[key]?.path ?? row.projectPath
    if (!projectPath) throw invalid('this session has no project yet; move it to a project first')
    const assignments = parseFolderAssignments(await orca.storage.get(FOLDER_ASSIGNMENTS_KEY))
    const rawName = inputOf(input).name
    const name = typeof rawName === 'string' ? normalizeFolderName(rawName) : null
    if (!name) {
      delete assignments[key]
      await saveAssignments(assignments)
      return { folder: null }
    }
    const folders = parseFolders(await orca.storage.get(FOLDERS_KEY))
    let folder = folderFor(folders, projectPath, name)
    if (!folder) {
      const color = accentOf(inputOf(input).color)
      folder = color ? { id: folderIdFor(projectPath, name), projectPath, name, color } : { id: folderIdFor(projectPath, name), projectPath, name }
      folders.push(folder)
    }
    assignments[key] = folder.id
    await saveAssignments(assignments, folders)
    return { folder }
  })

  orca.panels.handle('sessions.folder.rename', async (input) => {
    const id = text(inputOf(input).id)
    const rawName = text(inputOf(input).name)
    const name = rawName ? normalizeFolderName(rawName) : null
    if (!id) throw invalid('id must be a folder id from sessions.list')
    if (!name) throw invalid('folder name must not be empty')
    const folders = parseFolders(await orca.storage.get(FOLDERS_KEY))
    const index = folders.findIndex((folder) => folder.id === id)
    const target = folders[index]
    if (!target) throw invalid('no folder with that id; refresh and try again')
    const nextId = folderIdFor(target.projectPath, name)
    const collision = folders.find((folder, at) => at !== index && folder.id === nextId)
    const assignments = parseFolderAssignments(await orca.storage.get(FOLDER_ASSIGNMENTS_KEY))
    const assignTo = collision?.id ?? nextId
    for (const [key, folderId] of Object.entries(assignments)) {
      if (folderId === id) assignments[key] = assignTo
    }
    if (collision) {
      // The folder it merges into keeps its colour, or takes this one's when it has none.
      if (!collision.color && target.color) collision.color = target.color
      folders.splice(index, 1)
    } else {
      target.id = nextId
      target.name = name
    }
    return { folders: await saveAssignments(assignments, folders, assignTo) }
  })

  orca.panels.handle('sessions.folder.delete', async (input) => {
    const id = text(inputOf(input).id)
    if (!id) throw invalid('id must be a folder id from sessions.list')
    const folders = parseFolders(await orca.storage.get(FOLDERS_KEY))
    if (!folders.some((folder) => folder.id === id)) throw invalid('no folder with that id; refresh and try again')
    const assignments = parseFolderAssignments(await orca.storage.get(FOLDER_ASSIGNMENTS_KEY))
    for (const [key, folderId] of Object.entries(assignments)) {
      if (folderId === id) delete assignments[key]
    }
    await saveAssignments(assignments, folders)
    return { deleted: true }
  })

  orca.panels.handle('sessions.pin', async (input) => {
    const key = keyOfInput(input)
    rowOf(await rawRows(), key)
    const pins = parsePins(await orca.storage.get(PINS_KEY))
    const set = new Set(pins)
    const pinned = inputOf(input).pinned === true
    if (pinned) set.add(key)
    else set.delete(key)
    await orca.storage.set(PINS_KEY, [...set])
    refreshStatus()
    return { pinned }
  })

  orca.panels.handle('sessions.tag', async (input) => {
    const key = keyOfInput(input)
    rowOf(await rawRows(), key)
    const raw = text(inputOf(input).tag)
    if (!raw || !normalizeTag(raw)) throw invalid('tag must be a word, such as backend or crash')
    const tags = parseTags(await orca.storage.get(TAGS_KEY))
    const next = toggleTag(tags[key] ?? [], raw)
    if (next.length > 0) tags[key] = next
    else delete tags[key]
    await orca.storage.set(TAGS_KEY, tags)
    // A tag is a label: it stays listed after its last session drops it.
    const name = normalizeTag(raw)
    if (name) await registerLabel(name)
    return { tags: next }
  })

  orca.panels.handle('sessions.move', async (input) => {
    const key = keyOfInput(input)
    const row = rowOf(await rawRows(), key)
    const project = inputOf(input).project
    const overrides = parseOverrides(await orca.storage.get(OVERRIDES_KEY))
    if (project !== null && project !== undefined && (typeof project !== 'object' || Array.isArray(project))) {
      throw invalid('project must be a project from sessions.list, or null')
    }
    const path = project && typeof project === 'object' && 'path' in project ? project.path : undefined
    const name = project && typeof project === 'object' && 'name' in project ? project.name : undefined
    if (project !== null && project !== undefined && (typeof path !== 'string' || !path || typeof name !== 'string' || !name)) {
      throw invalid('project must name a path and a name')
    }
    const assignments = parseFolderAssignments(await orca.storage.get(FOLDER_ASSIGNMENTS_KEY))
    if (assignments[key]) {
      delete assignments[key]
      await saveAssignments(assignments)
    }
    if (project === null || project === undefined) {
      delete overrides[key]
      await orca.storage.set(OVERRIDES_KEY, overrides)
      return { projectPath: row.projectPath, projectName: row.projectName }
    }
    overrides[key] = { path: path as string, name: name as string }
    await orca.storage.set(OVERRIDES_KEY, overrides)
    return { projectPath: path as string, projectName: name as string }
  })

  orca.panels.handle('sessions.resume', async (input) => {
    const key = keyOfInput(input)
    const settings = settingsOf(await orca.settings.get())
    const mode = modeOf(input, settings.mode)
    const rows = await rawRows()
    const row = rowOf(rows, key)
    const opened = (how: 'focused' | 'resumed' | 'cli' | 'handoff', terminalId: string, message: string) => {
      row.terminalId = terminalId
      row.running = true
      return { how, terminalId, message }
    }
    if (row.terminalId) {
      const focused = await orca.host.call('terminal.focus', { terminalId: row.terminalId }).catch(() => null)
      if (focused?.focused) {
        await recordUse(orca, key)
        return opened('focused', row.terminalId, 'Focused the running session.')
      }
    }
    const workspaces = await readWorkspaces(orca)
    const workspace = workspaceFor(row, workspaces)
    if (!workspace) {
      throw invalid('No Orca workspace contains this session. Open its project in Orca first, then try again.')
    }
    const failures: string[] = []
    if (mode === 'auto' || mode === 'orca') {
      if (!orca.host.has('agent.resume')) {
        failures.push('this Orca has no agent.resume')
      } else if (RESUMABLE[row.agent] !== true) {
        failures.push(`Orca cannot resume ${row.agent} sessions`)
      } else {
        try {
          const resumed = await orca.host.call('agent.resume', {
            workspaceId: workspace.id,
            agent: row.agent as HostParams<'agent.resume'>['agent'],
            sessionId: row.sessionId
          })
          await recordUse(orca, key)
          return opened('resumed', resumed.terminalId, 'Resumed in a new terminal.')
        } catch (error) {
          failures.push(`Orca resume: ${errorText(error)}`)
          orca.log(`agent.resume failed for ${key}: ${errorText(error)}`)
        }
      }
      if (mode === 'orca') throw new Error(`Could not resume this session: ${failures.join('; ')}`)
    }
    if (mode === 'auto' || mode === 'cli') {
      const command = cliResume(row, workspace.path)
      if (!command) {
        failures.push(
          row.filePath
            ? `${row.agent} needs its original cwd (${row.cwd ?? 'unknown'}), which is gone`
            : 'there is no transcript to run'
        )
      } else {
        try {
          const created = await orca.host.call('terminal.create', {
            workspaceId: workspace.id,
            title: row.title.slice(0, 80),
            command
          })
          await recordUse(orca, key)
          return opened('cli', created.terminalId, 'Started the agent CLI in a new terminal.')
        } catch (error) {
          failures.push(`terminal: ${errorText(error)}`)
          orca.log(`CLI resume failed for ${key}: ${errorText(error)}`)
        }
      }
      if (mode === 'cli') throw new Error(`Could not start the CLI: ${failures.join('; ')}`)
    }
    try {
      const launched = await orca.host.call('agent.launch', { workspaceId: workspace.id, agent: row.agent, prompt: handoffPrompt(row) })
      await recordUse(orca, key)
      return opened('handoff', launched.terminalId, 'Started a new session with a handoff.')
    } catch (error) {
      throw new Error(`Could not resume or hand off this session: ${[...failures, `handoff: ${errorText(error)}`].join('; ')}`)
    }
  })

  orca.panels.handle('sessions.reveal', async (input) => {
    const key = keyOfInput(input)
    const row = rowOf(await rawRows(), key)
    if (row.terminalId) {
      const focused = await orca.host.call('terminal.focus', { terminalId: row.terminalId }).catch(() => null)
      if (focused?.focused) return { opened: true }
    }
    if (!row.workspaceId) throw invalid('This session has no Orca workspace to show.')
    await orca.host.call('workspace.open', { workspaceId: row.workspaceId })
    return { opened: true }
  })

  orca.commands.register('bookmark.refresh', async () => {
    const view = await currentView(true)
    return `Session Bookmark: ${view.rows.length} sessions`
  })

  orca.events.on('agent.status.changed', (event) => {
    if (!memory || !event.sessionId) return
    const row = memory.rows.find((candidate) => candidate.sessionId === event.sessionId)
    if (!row) return
    row.running = event.state !== 'done'
    row.terminalId = event.terminalId ?? row.terminalId
    row.workspaceId = event.workspaceListId ?? row.workspaceId
    row.updatedAt = Math.max(row.updatedAt, event.receivedAt)
  })

  // Keep the status bar useful while the panel is closed; a stored view makes this cheap.
  currentView()
    .then((view) => updateStatus(view.rows))
    .catch((error: unknown) => orca.log(`Initial scan failed: ${errorText(error)}`))
}

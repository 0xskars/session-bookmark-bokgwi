// Read-only scan of the agents' own session stores. No file here is ever written.
import { existsSync, readFileSync } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import type { Dirent } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { attribute, keyOf, projectLabel, type RootOf, type Touch } from './model'
import type { SessionRow } from './protocol'

const HEAD_BYTES = 256 * 1024
const TAIL_BYTES = 128 * 1024
const TOUCH_LIMIT = 400
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

export type AgentFlags = { omp: boolean; claude: boolean; codex: boolean }

export type CachedSession = { mtimeMs: number; size: number; row: SessionRow }
export type ScanCache = Record<string, CachedSession>

export type ScanOptions = {
  cache?: ScanCache
  agents?: AgentFlags
  home?: string
  env?: Record<string, string | undefined>
}

export type ScanResult = {
  rows: SessionRow[]
  cache: ScanCache
  errors: string[]
}

type Parsed = {
  agent: string
  sessionId: string
  title: string
  firstPrompt: string | null
  lastReply: string | null
  cwd: string | null
  createdAt: number
  messageCount: number
  interrupted: boolean
  touches: Touch[]
}

const prop = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null && key in value ? Reflect.get(value, key) : undefined

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)

const pathIn = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.startsWith('/')) return null
  return value.replace(/:\d+(?:-\d+)?$/, '')
}

function messageText(content: unknown): string {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => (prop(part, 'type') === 'text' && typeof prop(part, 'text') === 'string' ? String(prop(part, 'text')) : ''))
    .filter(Boolean)
    .join('\n')
    .trim()
}

function promptText(content: unknown): string {
  const text = messageText(content)
  if (!text || text.startsWith('<system-reminder>') || text.startsWith('[Some lines truncated')) return ''
  return clip(text, 240)
}

function touch(touches: Touch[], path: string | null, weight: number): void {
  if (!path || touches.length >= TOUCH_LIMIT || weight === 0) return
  touches.push({ path, weight })
}

function jsonLines(text: string): unknown[] {
  const out: unknown[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    try {
      out.push(JSON.parse(trimmed))
    } catch {
      // A partial line at a window edge is skipped, not guessed.
    }
  }
  return out
}

function parseOmp(head: string, tail: string, filePath: string): Parsed {
  const lines = [...jsonLines(head), ...jsonLines(tail)]
  const parsed: Parsed = {
    agent: 'omp',
    sessionId: '',
    title: '',
    firstPrompt: null,
    lastReply: null,
    cwd: null,
    createdAt: 0,
    messageCount: 0,
    interrupted: false,
    touches: []
  }
  let lastToolCall = false
  let sawMessage = false
  for (const line of lines) {
    const type = prop(line, 'type')
    if (type === 'session') {
      if (!parsed.sessionId && typeof prop(line, 'id') === 'string') parsed.sessionId = String(prop(line, 'id'))
      if (!parsed.cwd && typeof prop(line, 'cwd') === 'string') parsed.cwd = String(prop(line, 'cwd'))
      if (!parsed.title && typeof prop(line, 'title') === 'string') parsed.title = String(prop(line, 'title'))
      const at = prop(line, 'timestamp')
      if (!parsed.createdAt && typeof at === 'string') parsed.createdAt = Date.parse(at) || 0
      continue
    }
    if ((type === 'title' || type === 'title_change') && typeof prop(line, 'title') === 'string') {
      parsed.title = String(prop(line, 'title'))
      continue
    }
    if (type !== 'message') continue
    sawMessage = true
    const message = prop(line, 'message')
    const role = prop(message, 'role')
    const content = prop(message, 'content')
    if (role === 'user') {
      lastToolCall = false
      if (!parsed.firstPrompt) {
        const text = promptText(content)
        if (text) parsed.firstPrompt = text
      }
      continue
    }
    if (role !== 'assistant') continue
    const parts = Array.isArray(content) ? content : []
    const text = messageText(content)
    if (text) parsed.lastReply = clip(text, 400)
    const calls = parts.filter((part) => prop(part, 'type') === 'toolCall')
    lastToolCall = calls.length > 0 && !text
    for (const call of calls) {
      const name = String(prop(call, 'name') ?? '')
      const args = prop(call, 'arguments')
      const weight = /^(edit|write)$/i.test(name) ? 5 : /^(read|grep|glob|list|find)$/i.test(name) ? 1 : 0
      touch(parsed.touches, pathIn(prop(args, 'path')) ?? pathIn(prop(args, 'file_path')), weight)
    }
  }
  if (sawMessage) parsed.interrupted = lastToolCall
  if (!parsed.sessionId) parsed.sessionId = UUID.exec(basename(filePath))?.[0] ?? basename(filePath, '.jsonl')
  return parsed
}

function claudeWeight(name: string): number {
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/i.test(name)) return 5
  if (/^(Read|Grep|Glob|LS)$/i.test(name)) return 1
  return 0
}

function parseClaude(head: string, tail: string, filePath: string): Parsed {
  const lines = [...jsonLines(head), ...jsonLines(tail)]
  const parsed: Parsed = {
    agent: 'claude',
    sessionId: basename(filePath, '.jsonl'),
    title: '',
    firstPrompt: null,
    lastReply: null,
    cwd: null,
    createdAt: 0,
    messageCount: 0,
    interrupted: false,
    touches: []
  }
  let summary = ''
  let lastToolCall = false
  for (const line of lines) {
    const type = prop(line, 'type')
    if (!parsed.cwd && typeof prop(line, 'cwd') === 'string') parsed.cwd = String(prop(line, 'cwd'))
    if (type === 'ai-title' && typeof prop(line, 'aiTitle') === 'string') parsed.title = String(prop(line, 'aiTitle'))
    if (type === 'summary' && typeof prop(line, 'summary') === 'string') summary = String(prop(line, 'summary'))
    if (type !== 'user' && type !== 'assistant') continue
    const at = prop(line, 'timestamp')
    if (!parsed.createdAt && typeof at === 'string') parsed.createdAt = Date.parse(at) || 0
    if (prop(line, 'isSidechain') === true) continue
    const message = prop(line, 'message')
    const content = prop(message, 'content')
    if (type === 'user') {
      lastToolCall = false
      if (!parsed.firstPrompt) {
        const text = promptText(content)
        if (text) parsed.firstPrompt = text
      }
      continue
    }
    const parts = Array.isArray(content) ? content : []
    const text = messageText(content)
    if (text) parsed.lastReply = clip(text, 400)
    const calls = parts.filter((part) => prop(part, 'type') === 'tool_use')
    lastToolCall = calls.length > 0 && !text
    for (const call of calls) {
      const name = String(prop(call, 'name') ?? '')
      touch(parsed.touches, pathIn(prop(prop(call, 'input'), 'file_path')) ?? pathIn(prop(prop(call, 'input'), 'path')), claudeWeight(name))
    }
  }
  parsed.interrupted = lastToolCall
  if (!parsed.title) parsed.title = summary
  return parsed
}

function parseCodex(head: string, filePath: string): Parsed {
  const parsed: Parsed = {
    agent: 'codex',
    sessionId: UUID.exec(basename(filePath))?.[0] ?? basename(filePath, '.jsonl'),
    title: '',
    firstPrompt: null,
    lastReply: null,
    cwd: null,
    createdAt: 0,
    messageCount: 0,
    interrupted: false,
    touches: []
  }
  for (const line of jsonLines(head)) {
    const type = prop(line, 'type')
    const payload = prop(line, 'payload')
    if (type === 'session_meta') {
      if (typeof prop(payload, 'id') === 'string') parsed.sessionId = String(prop(payload, 'id'))
      if (typeof prop(payload, 'cwd') === 'string') parsed.cwd = String(prop(payload, 'cwd'))
      const at = prop(payload, 'timestamp')
      if (typeof at === 'string') parsed.createdAt = Date.parse(at) || 0
      continue
    }
    if (type !== 'response_item') continue
    const kind = prop(payload, 'type')
    if (kind === 'message' && prop(payload, 'role') === 'user' && !parsed.firstPrompt) {
      const text = promptText(prop(payload, 'content'))
      if (text) parsed.firstPrompt = text
    }
    if (kind !== 'function_call') continue
    const name = String(prop(payload, 'name') ?? '')
    const args = prop(payload, 'arguments')
    let parsedArgs: unknown = null
    if (typeof args === 'string') {
      try {
        parsedArgs = JSON.parse(args)
      } catch {
        parsedArgs = null
      }
    } else parsedArgs = args
    touch(parsed.touches, pathIn(prop(parsedArgs, 'file_path')) ?? pathIn(prop(parsedArgs, 'path')), /patch|edit|write/i.test(name) ? 5 : 1)
    if (typeof args === 'string') {
      for (const match of args.matchAll(/\*\*\* (?:Add|Update|Delete) File: (.+)/g)) {
        touch(parsed.touches, pathIn(match[1]?.trim()), 5)
      }
    }
  }
  if (!parsed.title) parsed.title = parsed.firstPrompt ?? ''
  return parsed
}

function readBranch(root: string): string | null {
  try {
    const dot = join(root, '.git')
    let head = join(dot, 'HEAD')
    if (!existsSync(head)) {
      const found = readFileSync(dot, 'utf8').match(/gitdir:\s*(.+)/)
      if (!found || !found[1]) return null
      head = join(found[1].trim(), 'HEAD')
    }
    const value = readFileSync(head, 'utf8').trim()
    return value.startsWith('ref: refs/heads/') ? value.slice('ref: refs/heads/'.length) : value.slice(0, 7)
  } catch {
    return null
  }
}

function rootFinder(): RootOf {
  const cache = new Map<string, string | null>()
  const find = (path: string): string | null => {
    const seen = cache.get(path)
    if (seen !== undefined) return seen
    let current = path
    const visited: string[] = []
    let found: string | null = null
    while (current && current !== '/') {
      visited.push(current)
      if (existsSync(join(current, '.git'))) {
        found = current
        break
      }
      const parent = dirname(current)
      if (parent === current) break
      current = parent
    }
    for (const dir of visited) cache.set(dir, found)
    cache.set(path, found)
    return found
  }
  return find
}

function ignorePath(home: string): (path: string) => boolean {
  const roots = [join(home, '.omp'), join(home, '.claude'), join(home, '.codex')]
  return (path) =>
    roots.some((root) => path === root || path.startsWith(`${root}/`)) ||
    path.includes('/node_modules/') ||
    path.includes('/.git/') ||
    path.includes('/Library/Application Support/orca/')
}

async function exists(path: string | null): Promise<boolean> {
  if (!path) return false
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

function finish(
  parsed: Parsed,
  filePath: string,
  size: number,
  mtimeMs: number,
  birthtimeMs: number,
  rootOf: RootOf,
  ignore: (path: string) => boolean,
  branchOf: (root: string) => string | null
): SessionRow {
  const cwdExists = parsed.cwd ? existsSync(parsed.cwd) : false
  const project = attribute(parsed.cwd, parsed.touches, rootOf, ignore)
  return {
    key: keyOf(parsed.agent, parsed.sessionId),
    agent: parsed.agent,
    sessionId: parsed.sessionId,
    title: parsed.title.trim() || parsed.firstPrompt || basename(filePath, '.jsonl'),
    firstPrompt: parsed.firstPrompt,
    lastReply: parsed.lastReply,
    cwd: parsed.cwd,
    cwdExists,
    projectPath: project.path,
    projectName: project.name ?? projectLabel(project.path),
    branch: project.path ? branchOf(project.path) : null,
    filePath,
    health: parsed.cwd && !cwdExists ? 'cwd-gone' : 'ok',
    interrupted: parsed.interrupted,
    createdAt: parsed.createdAt || birthtimeMs || mtimeMs,
    updatedAt: mtimeMs,
    messageCount: parsed.messageCount,
    sizeBytes: size,
    touched: project.files,
    touchedCount: project.touchedCount,
    running: false,
    terminalId: null,
    workspaceId: null,
    workspaceName: null,
    folderId: null,
    folderName: null,
    pinned: false,
    tags: [],
    score: 0,
    opens: 0
  }
}

async function readWindows(file: string, size: number): Promise<{ head: string; tail: string }> {
  const handle = await open(file, 'r')
  try {
    const headSize = Math.min(size, HEAD_BYTES)
    const headBuffer = Buffer.alloc(headSize)
    await handle.read(headBuffer, 0, headSize, 0)
    const head = headBuffer.toString('utf8')
    if (size <= headSize) return { head, tail: '' }
    const tailSize = Math.min(size - headSize, TAIL_BYTES)
    const tailBuffer = Buffer.alloc(tailSize)
    await handle.read(tailBuffer, 0, tailSize, size - tailSize)
    return { head, tail: tailBuffer.toString('utf8') }
  } finally {
    await handle.close()
  }
}

async function listSlugFiles(root: string): Promise<string[]> {
  const out: string[] = []
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return out
  }
  for (const slug of entries) {
    if (!slug.isDirectory() || slug.name.startsWith('.')) continue
    let files
    try {
      files = await readdir(join(root, slug.name))
    } catch {
      continue
    }
    for (const name of files) {
      if (!name.endsWith('.jsonl') || name.startsWith('.')) continue
      out.push(join(root, slug.name, name))
    }
  }
  return out
}

async function listCodexFiles(root: string, depth = 0): Promise<string[]> {
  if (depth > 4) return []
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  const out: string[] = []
  for (const entry of entries) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) out.push(...(await listCodexFiles(path, depth + 1)))
    else if (entry.name.startsWith('rollout-') && entry.name.endsWith('.jsonl') && !entry.name.startsWith('.')) out.push(path)
  }
  return out
}

async function rootsFor(flags: AgentFlags, home: string, env: Record<string, string | undefined>): Promise<{ agent: string; files: string[] }[]> {
  const roots: { agent: string; files: string[] }[] = []
  if (flags.omp) {
    const dirs = new Set<string>([join(home, '.omp', 'agent', 'sessions')])
    const configured = env.PI_CODING_AGENT_DIR
    if (configured) dirs.add(join(configured, 'sessions'))
    let profiles: Dirent[] = []
    try {
      profiles = await readdir(join(home, '.omp', 'profiles'), { withFileTypes: true })
    } catch {
      // No profiles.
    }
    for (const profile of profiles) {
      if (profile.isDirectory()) dirs.add(join(home, '.omp', 'profiles', profile.name, 'agent', 'sessions'))
    }
    const files = (await Promise.all([...dirs].map(listSlugFiles))).flat()
    roots.push({ agent: 'omp', files })
  }
  if (flags.claude) {
    const dirs = new Set<string>([join(home, '.claude', 'projects')])
    if (env.CLAUDE_CONFIG_DIR) dirs.add(join(env.CLAUDE_CONFIG_DIR, 'projects'))
    const files = (await Promise.all([...dirs].map(listSlugFiles))).flat()
    roots.push({ agent: 'claude', files })
  }
  if (flags.codex) {
    const dirs = [join(home, '.codex', 'sessions'), join(home, '.codex', 'archived_sessions')]
    const files = (await Promise.all(dirs.map((dir) => listCodexFiles(dir)))).flat()
    roots.push({ agent: 'codex', files })
  }
  return roots
}

export async function scanSessions(options: ScanOptions = {}): Promise<ScanResult> {
  const home = options.home ?? homedir()
  const env = options.env ?? process.env
  const cache = options.cache ?? {}
  const flags = options.agents ?? { omp: true, claude: true, codex: true }
  const rootOf = rootFinder()
  const ignore = ignorePath(home)
  const branches = new Map<string, string | null>()
  const branchOf = (root: string): string | null => {
    if (!branches.has(root)) branches.set(root, readBranch(root))
    return branches.get(root) ?? null
  }
  const rows: SessionRow[] = []
  const next: ScanCache = {}
  const errors: string[] = []
  const seen = new Set<string>()
  for (const root of await rootsFor(flags, home, env)) {
    for (const file of root.files) {
      if (seen.has(file)) continue
      seen.add(file)
      try {
        const info = await stat(file)
        const hit = cache[file]
        if (hit && hit.mtimeMs === info.mtimeMs && hit.size === info.size) {
          const row = { ...hit.row, updatedAt: info.mtimeMs }
          const cwdExists = row.cwd ? existsSync(row.cwd) : false
          row.cwdExists = cwdExists
          row.health = row.cwd && !cwdExists ? 'cwd-gone' : row.health === 'cwd-gone' ? 'ok' : row.health
          next[file] = { mtimeMs: info.mtimeMs, size: info.size, row }
          rows.push(row)
          continue
        }
        const { head, tail } = await readWindows(file, info.size)
        const parsed = root.agent === 'omp' ? parseOmp(head, tail, file) : root.agent === 'claude' ? parseClaude(head, tail, file) : parseCodex(head, file)
        const row = finish(parsed, file, info.size, info.mtimeMs, info.birthtimeMs, rootOf, ignore, branchOf)
        next[file] = { mtimeMs: info.mtimeMs, size: info.size, row }
        rows.push(row)
      } catch (error) {
        errors.push(`${file}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  rows.sort((a, b) => b.updatedAt - a.updatedAt)
  return { rows, cache: next, errors }
}

export { parseClaude, parseCodex, parseOmp }

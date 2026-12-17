// Grouped rows as Orca Tree items. Pure, so the panel and its tests share one shape.
// Orca's Tree draws a row's label and description on one line and shrinks both together, so a
// row carries at most one short token besides its title: a state worth knowing, or the age and
// agent when titles start the same. Frequent, which has no project groups, names the project.
import type { IconName, Tone, TreeItem } from 'orca'
import { projectLabel, relativeAge, type RowGroup } from '../model'
import type { SessionFolder, SessionRow } from '../protocol'
import { dotted } from './accent'

/** A session's tree key; group keys come from `groupRows` (`pinned`, `project:…`, `folder:…`). */
export function sessionItemKey(key: string): string {
  return `s:${key}`
}

export function folderItemKey(id: string): string {
  return `folder:${id}`
}

export function agentName(agent: string): string {
  if (agent === 'omp') return 'OMP'
  if (agent === 'claude') return 'Claude'
  if (agent === 'codex') return 'Codex'
  return agent ? agent[0].toUpperCase() + agent.slice(1) : 'Agent'
}

/**
 * What a session's state means for getting back to it. `word` labels the row; `note` explains it
 * next to Resume. A cwd that is gone only matters when the agent needs it: OMP reopens the
 * transcript in the project folder.
 */
export type Signal = { icon: IconName; word: string | null; note: string | null; tone: Tone }

export function signalOf(row: SessionRow): Signal {
  if (row.terminalId) {
    return { icon: 'terminal', word: row.running ? 'running' : 'open', note: null, tone: 'neutral' }
  }
  if (row.health === 'transcript-missing') {
    return { icon: 'warning', word: 'no transcript', note: 'No transcript left. Resume starts a handoff.', tone: 'danger' }
  }
  if (row.health === 'journal-only') {
    return { icon: 'warning', word: 'journal only', note: 'Only Orca’s journal is left. A handoff can continue it.', tone: 'warning' }
  }
  if (row.health === 'cwd-gone' && row.agent !== 'omp') {
    return {
      icon: 'warning',
      word: 'folder gone',
      note: `Its folder is gone. ${agentName(row.agent)} may need a handoff to continue.`,
      tone: 'warning'
    }
  }
  if (row.interrupted) {
    return { icon: 'pause', word: 'stopped', note: 'Stopped in the middle of a turn.', tone: 'neutral' }
  }
  return { icon: 'agent', word: null, note: null, tone: 'neutral' }
}

/** Characters a 300 px row shows of a title; titles that agree this far look the same. */
const TELL_APART = 28

function lookAlike(rows: readonly SessionRow[]): Set<string> {
  const byStart = new Map<string, string[]>()
  for (const row of rows) {
    const start = row.title.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, TELL_APART)
    byStart.set(start, [...(byStart.get(start) ?? []), row.key])
  }
  return new Set([...byStart.values()].filter((keys) => keys.length > 1).flat())
}

function sessionItem(row: SessionRow, now: number, frequent: boolean, similar: ReadonlySet<string>): TreeItem {
  const signal = signalOf(row)
  const age = relativeAge(now, row.updatedAt)
  const description = signal.word
    ? signal.word
    : similar.has(row.key)
      ? `${age} · ${agentName(row.agent)}`
      : frequent
        ? `${row.projectName ?? 'no project'} · ${age}`
        : undefined
  return { key: sessionItemKey(row.key), label: row.title, description, icon: signal.icon }
}

const GROUP_ICON: Record<RowGroup['kind'], IconName> = {
  pinned: 'star',
  frequent: 'activity',
  project: 'layers',
  unsorted: 'layers',
  folder: 'folder',
  unfiled: 'folder'
}

type Context = { now: number; similar: ReadonlySet<string>; folders: readonly SessionFolder[] }

function groupItem(group: RowGroup, context: Context): TreeItem {
  const { now, similar } = context
  // A project's sessions without a folder follow its folders, as files follow folders.
  const children = group.children
    ? group.children.flatMap((child) =>
        child.kind === 'unfiled' ? child.rows.map((row) => sessionItem(row, now, false, similar)) : [groupItem(child, context)]
      )
    : group.rows.map((row) => sessionItem(row, now, false, similar))
  const color = group.kind === 'folder' ? context.folders.find((folder) => folderItemKey(folder.id) === group.id)?.color : undefined
  return {
    key: group.id,
    label: group.kind === 'unsorted' ? 'No project' : dotted(group.title, color),
    description: String(group.rows.length),
    icon: GROUP_ICON[group.kind],
    children
  }
}

function emptyFolderItem(folder: SessionFolder): TreeItem {
  return { key: folderItemKey(folder.id), label: dotted(folder.name, folder.color), description: 'empty', icon: 'folder' }
}

/**
 * Folders no session is in (an earlier version could leave them) still show under their project,
 * after its folders, so they can be renamed or deleted. A project with only such folders gets a
 * group of its own, before **No project**.
 */
function withEmptyFolders(items: TreeItem[], empty: readonly SessionFolder[]): TreeItem[] {
  if (empty.length === 0) return items
  const out = items.map((item) => ({ ...item }))
  for (const folder of empty) {
    const key = `project:${folder.projectPath}`
    const project = out.find((item) => item.key === key)
    if (project) {
      const children = [...(project.children ?? [])]
      const after = children.reduce((at, child, index) => (child.key.startsWith('folder:') ? index + 1 : at), 0)
      children.splice(after, 0, emptyFolderItem(folder))
      project.children = children
      continue
    }
    const before = out.findIndex((item) => item.key === 'unsorted')
    const group: TreeItem = {
      key,
      label: projectLabel(folder.projectPath) ?? folder.projectPath,
      description: '0',
      icon: 'layers',
      children: [emptyFolderItem(folder)]
    }
    out.splice(before === -1 ? out.length : before, 0, group)
  }
  return out
}

/**
 * Frequent is a flat list; every other tab nests Pinned and Project → Folder → Session, plus the
 * `empty` folders that tab should offer. `folders` gives each folder its colour.
 */
export function treeItems(
  groups: readonly RowGroup[],
  now: number,
  folders: readonly SessionFolder[] = [],
  empty: readonly SessionFolder[] = []
): TreeItem[] {
  const similar = lookAlike(groups.flatMap((group) => group.rows))
  const only = groups.length === 1 ? groups[0] : undefined
  if (only?.kind === 'frequent') return only.rows.map((row) => sessionItem(row, now, true, similar))
  return withEmptyFolders(
    groups.map((group) => groupItem(group, { now, similar, folders })),
    empty
  )
}

/** Every item that has children, depth first. */
export function groupKeys(items: readonly TreeItem[]): string[] {
  return items.flatMap((item) => (item.children ? [item.key, ...groupKeys(item.children)] : []))
}

/** Folders that hold no session at all, matching `query` by name when there is one. */
export function emptyFolders(folders: readonly SessionFolder[], rows: readonly SessionRow[], query: string): SessionFolder[] {
  const used = new Set(rows.map((row) => row.folderId).filter(Boolean))
  const q = query.trim().toLowerCase()
  return folders.filter((folder) => !used.has(folder.id) && (!q || folder.name.toLowerCase().includes(q)))
}

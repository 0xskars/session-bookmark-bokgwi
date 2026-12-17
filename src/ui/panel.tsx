// The sidebar panel, drawn by Orca from its own components. Search and tabs on top, then the
// sessions and an inspector for what is selected: under them in a narrow sidebar, beside them in a
// wide one. Bookmarks shows its sessions as Folders (one Pinned → Project → Folder → Session tree,
// with Orca's own keys: arrows move, Space or a click selects, Enter or a double click resumes) or
// as Cards (one card per session, Resume on the card). A label narrows Bookmarks to the sessions
// that carry it, from any project. Nothing replaces the list, so there is no page to go back from.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Checkbox,
  Code,
  Collapsible,
  EmptyState,
  Field,
  IconButton,
  Input,
  KeyValue,
  on,
  plugin,
  RadioGroup,
  read,
  RelativeTime,
  Row,
  Select,
  Separator,
  set,
  Skeleton,
  Spinner,
  Stack,
  storage,
  Tab,
  Tabs,
  Text,
  Toolbar,
  Tree,
  update,
  type KeyValueItem,
  type PanelContext,
  type Tone
} from 'orca'
import {
  accentOf,
  FOLDER_ASSIGNMENTS_KEY,
  FOLDERS_KEY,
  groupRows,
  isBookmarked,
  isTimeRange,
  LABELS_KEY,
  normalizeTag,
  OVERRIDES_KEY,
  PINS_KEY,
  projectLabel,
  RANGE_KEY,
  suggestFolder,
  tabRows,
  TAGS_KEY,
  USAGE_KEY,
  type ListMode
} from '../model'
import type { AccentColor, ResumeMode, SessionFolder, SessionLabel, SessionRow, SessionsView, TimeRange } from '../protocol'
import { COLOR_OPTIONS, colorName, DEFAULT_COLOR, dotted, labelText } from './accent'
import { agentName, emptyFolders, folderItemKey, groupKeys, sessionItemKey, signalOf, treeItems } from './tree'

type Outcome = { target: string; tone: Tone; text: string }
type Layout = 'folders' | 'cards'

/** Storage keys whose change alters what the panel shows; the worker's scan cache is not one. */
const VIEW_INPUTS: Record<string, true> = {
  [PINS_KEY]: true,
  [TAGS_KEY]: true,
  [USAGE_KEY]: true,
  [OVERRIDES_KEY]: true,
  [FOLDERS_KEY]: true,
  [FOLDER_ASSIGNMENTS_KEY]: true,
  [RANGE_KEY]: true,
  [LABELS_KEY]: true
}

const view = atom<SessionsView | null>(null)
const loadError = atom<string | null>(null)
const refreshing = atom(false)
const tab = atom<ListMode>('tab', 'bookmarks', { persist: 'plugin' })
const query = atom('')
/** The tree key of what the inspector shows: `s:<session key>`, or a folder's `folder:<id>`. */
const selected = atom<string | null>('selected', null, { persist: 'plugin' })
/** Groups the person closed; everything else opens, so a new folder shows up expanded. */
const collapsed = atom<string[]>('collapsed', [], { persist: 'plugin' })
/** How Bookmarks shows its sessions. */
const layout = atom<Layout>('layout', 'folders', { persist: 'plugin' })
/** The label Bookmarks is narrowed to, or null for every bookmark. */
const activeLabel = atom<string | null>('label', null, { persist: 'plugin' })
/** The last action's answer, shown where it happened until the next one. */
const outcome = atom<Outcome | null>(null)
/** The session whose New folder field is open. */
const newFolderFor = atom<string | null>(null)
const draft = atom('')
const colorDraft = atom<string>(DEFAULT_COLOR)
/** What the folder or label being edited will become; null while nothing is edited. */
const editing = atom<string | null>(null)
const creatingLabel = atom(false)
const labelDraft = atom('')
/** The folder id or `label:<name>` whose delete waits for a second press. */
const confirmingDelete = atom<string | null>(null)

const PANEL = 'panel'
const LABELS = 'labels'
const NO_FOLDER = '__unfiled'
const NEW_FOLDER = '__new'
const ALL_BOOKMARKS = '__all'
const NEW_LABEL = '__new'
const DETECTED = '__detected'
/** The inspector stops growing past this, so a very wide sidebar keeps short lines and close controls. */
const INSPECTOR_WIDTH = 560
/** A card title stops near two lines in a narrow sidebar; the inspector shows the rest. */
const CARD_TITLE = 90
/**
 * A card's starting width. Cards wrap and grow to share a line, so a narrow sidebar holds one
 * per line and a wide one more, and a line is never left with an empty column. Orca's Grid
 * reserves its auto-fill tracks even when they stay empty.
 */
const CARD_WIDTH = 256
const RANGE_TEXT: Record<TimeRange, string> = {
  '24h': 'last 24 hours',
  '3d': 'last 3 days',
  '5d': 'last 5 days',
  all: 'all time'
}
const RANGES = (Object.keys(RANGE_TEXT) as TimeRange[]).map((value) => ({
  value,
  label: RANGE_TEXT[value][0].toUpperCase() + RANGE_TEXT[value].slice(1)
}))
const LAYOUTS = [
  { value: 'folders', label: 'Folders' },
  { value: 'cards', label: 'Cards' }
]

function describe(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'The request failed.'
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

function colorOf(value: string): AccentColor | null {
  return accentOf(value)
}

/** A selection whose session or folder is gone (deleted, or filtered out by a rescan) is dropped. */
function keepSelection(current: SessionsView): void {
  const key = read(selected)
  if (key) {
    const exists = key.startsWith('s:')
      ? current.rows.some((row) => sessionItemKey(row.key) === key)
      : key.startsWith('folder:')
        ? current.folders.some((folder) => key === folderItemKey(folder.id))
        : true
    if (!exists) set(selected, null)
  }
  const label = read(activeLabel)
  if (label && !current.labels.some((item) => item.name === label)) set(activeLabel, null)
}

function show(next: SessionsView): void {
  set(view, next)
  set(loadError, null)
  keepSelection(next)
}

async function load(): Promise<void> {
  try {
    show(await plugin.request('sessions.list', { force: false }))
  } catch (error) {
    set(loadError, describe(error))
  }
}

let reloading: Promise<void> | null = null
let stale = false

/** One reload at a time; a burst of writes (an agent filing 25 sessions) ends in one more. */
function reloadSoon(): void {
  if (reloading) {
    stale = true
    return
  }
  reloading = (async () => {
    do {
      stale = false
      await load()
    } while (stale)
  })().finally(() => {
    reloading = null
  })
}

async function rescan(): Promise<void> {
  set(refreshing, true)
  try {
    show(await plugin.request('sessions.refresh'))
  } catch (error) {
    set(loadError, describe(error))
  } finally {
    set(refreshing, false)
  }
}

/** Runs one action, reloads the list, and shows its answer at `target`. */
async function act(target: string, run: () => Promise<string>): Promise<void> {
  try {
    const text = await run()
    await load()
    set(outcome, { target, tone: 'success', text })
  } catch (error) {
    set(outcome, { target, tone: 'danger', text: describe(error) })
  }
}

function resetForms(): void {
  set(outcome, null)
  set(newFolderFor, null)
  set(editing, null)
  set(confirmingDelete, null)
  set(draft, '')
  set(colorDraft, DEFAULT_COLOR)
}

function choose(key: string | null): void {
  set(selected, key)
  resetForms()
}

function switchTab(next: string): void {
  if (next === read(tab) || (next !== 'bookmarks' && next !== 'frequent' && next !== 'all')) return
  set(tab, next)
  choose(null)
}

async function chooseRange(next: TimeRange): Promise<void> {
  const current = read(view)
  if (!current || current.range === next) return
  set(view, { ...current, range: next })
  try {
    await plugin.request('sessions.range', { range: next })
  } catch (error) {
    const now = read(view)
    if (now) set(view, { ...now, range: current.range })
    set(outcome, { target: PANEL, tone: 'danger', text: describe(error) })
  }
}

function resume(row: SessionRow, mode?: ResumeMode): Promise<void> {
  return act(sessionItemKey(row.key), async () => {
    const result = await plugin.request('sessions.resume', mode ? { key: row.key, mode } : { key: row.key })
    return result.message
  })
}

function pin(row: SessionRow): Promise<void> {
  return act(sessionItemKey(row.key), async () => {
    await plugin.request('sessions.pin', { key: row.key, pinned: !row.pinned })
    if (!row.pinned) return 'Pinned to the top of Bookmarks.'
    return row.folderName ? `Unpinned. Still in ${row.folderName}.` : 'Unpinned. Its labels stay.'
  })
}

function fileTo(row: SessionRow, name: string | null, color: AccentColor | null = null): Promise<void> {
  return act(sessionItemKey(row.key), async () => {
    const result = await plugin.request('sessions.folder.set', { key: row.key, name, color })
    set(newFolderFor, null)
    if (result.folder) return `Filed in ${result.folder.name}.`
    return row.pinned ? 'Unfiled.' : 'Unfiled. Pin it to keep it in Bookmarks.'
  })
}

function move(row: SessionRow, value: string, projects: readonly { path: string; name: string }[]): Promise<void> {
  const project = value === DETECTED ? null : projects.find((item) => item.path === value) ?? null
  return act(sessionItemKey(row.key), async () => {
    const result = await plugin.request('sessions.move', { key: row.key, project })
    return `Moved to ${result.projectName ?? 'no project'}.`
  })
}

function reveal(row: SessionRow): Promise<void> {
  return act(sessionItemKey(row.key), async () => {
    await plugin.request('sessions.reveal', { key: row.key })
    return 'Shown in Orca.'
  })
}

/** Adds or takes off one label; `target` is where the answer shows. */
function setMember(row: SessionRow, name: string, member: boolean, target: string): Promise<void> {
  return act(target, async () => {
    await plugin.request('labels.set', { name, key: row.key, member })
    return member ? `Added #${name} to ${row.title}.` : `Took #${name} off ${row.title}.`
  })
}

/** Creates a label, or finds the one with that name; `row` also gets it. */
function createLabel(raw: string, color: AccentColor | null, row: SessionRow | null): Promise<void> {
  const name = normalizeTag(raw)
  const target = row ? sessionItemKey(row.key) : LABELS
  if (!name) {
    set(outcome, { target, tone: 'warning', text: 'A label needs a letter or a number.' })
    return Promise.resolve()
  }
  return act(target, async () => {
    const result = await plugin.request('labels.create', { name, color })
    set(creatingLabel, false)
    set(labelDraft, '')
    set(colorDraft, DEFAULT_COLOR)
    if (row) {
      await plugin.request('labels.set', { name: result.label.name, key: row.key, member: true })
      return `Added #${result.label.name}.`
    }
    set(activeLabel, result.label.name)
    return `Created #${result.label.name}.`
  })
}

/** Saves a label's new name and colour; a name in use merges the two. */
function saveLabel(label: SessionLabel, raw: string, color: AccentColor | null): Promise<void> {
  const to = normalizeTag(raw)
  if (!to) {
    set(outcome, { target: LABELS, tone: 'warning', text: 'A label needs a letter or a number.' })
    return Promise.resolve()
  }
  return act(LABELS, async () => {
    const result = await plugin.request('labels.update', { name: label.name, to, color })
    set(editing, null)
    set(activeLabel, result.label.name)
    if (result.label.name === label.name) return `Saved #${label.name}.`
    return label.count > 0 && result.label.count > label.count ? `Merged into #${result.label.name}.` : `Renamed to #${result.label.name}.`
  })
}

function deleteLabel(label: SessionLabel): Promise<void> {
  return act(PANEL, async () => {
    const result = await plugin.request('labels.delete', { name: label.name })
    set(activeLabel, null)
    resetForms()
    return result.removed === 0 ? `Deleted #${label.name}.` : `Deleted #${label.name} from ${plural(result.removed, 'session')}. They stay.`
  })
}

/** Saves a folder's new name and colour. A rename changes its id, so the selection follows it. */
async function saveFolder(folder: SessionFolder, raw: string, color: AccentColor | null): Promise<void> {
  const name = raw.trim()
  const target = folderItemKey(folder.id)
  if (!name) {
    set(outcome, { target, tone: 'warning', text: 'A folder needs a name.' })
    return
  }
  try {
    let id = folder.id
    let text = 'Saved.'
    if (name !== folder.name) {
      const result = await plugin.request('sessions.folder.rename', { id: folder.id, name })
      const renamed = result.folders.find(
        (item) => item.projectPath === folder.projectPath && item.name.toLowerCase() === name.toLowerCase()
      )
      id = renamed?.id ?? id
      text = renamed && renamed.name !== name ? `Merged into ${renamed.name}.` : `Renamed to ${name}.`
    }
    if (color !== (folder.color ?? null)) {
      await plugin.request('sessions.folder.color', { id, color })
      if (name === folder.name) text = `Color set to ${colorName(color ?? undefined)}.`
    }
    await load()
    choose(folderItemKey(id))
    set(outcome, { target: folderItemKey(id), tone: 'success', text })
  } catch (error) {
    set(outcome, { target, tone: 'danger', text: describe(error) })
  }
}

function deleteFolder(folder: SessionFolder, count: number): Promise<void> {
  return act(PANEL, async () => {
    await plugin.request('sessions.folder.delete', { id: folder.id })
    choose(null)
    if (count === 0) return `Deleted ${folder.name}.`
    return `Deleted ${folder.name}. ${count === 1 ? 'Its session is' : `Its ${count} sessions are`} unfiled.`
  })
}

/** The answer to the last action, as one quiet line; only a failure takes a colour. */
function Note({ target }: { target: string }) {
  const result = read(outcome)
  if (result?.target !== target) return null
  return result.tone === 'success' ? (
    <Text muted size="xs">
      {result.text}
    </Text>
  ) : (
    <Text tone={result.tone} size="xs">
      {result.text}
    </Text>
  )
}

function folderOf(row: SessionRow, folders: readonly SessionFolder[]): SessionFolder | undefined {
  return row.folderId ? folders.find((folder) => folder.id === row.folderId) : undefined
}

function placeOf(row: SessionRow, folders: readonly SessionFolder[]): string {
  const folder = folderOf(row, folders)
  return [row.projectName ?? 'No project', folder ? dotted(folder.name, folder.color) : null].filter(Boolean).join(' / ')
}

function labelOf(labels: readonly SessionLabel[], name: string): SessionLabel {
  return labels.find((label) => label.name === name) ?? { name, count: 0 }
}

/** A session's labels as chips, each with its colour and name. */
function LabelChips({ row, current }: { row: SessionRow; current: SessionsView }) {
  const folder = folderOf(row, current.folders)
  if (row.tags.length === 0 && !folder) return null
  return (
    <Row gap="xs" wrap>
      {folder ? <Badge>{dotted(folder.name, folder.color)}</Badge> : null}
      {row.tags.map((name) => {
        const label = labelOf(current.labels, name)
        return <Badge key={name}>{labelText(name, label.color)}</Badge>
      })}
    </Row>
  )
}

/** A name and a colour, saved together or put back with Cancel. */
function NameAndColor({
  label,
  placeholder,
  action,
  onSave,
  onCancel
}: {
  label: string
  placeholder: string
  action: string
  onSave: (name: string, color: AccentColor | null) => void
  onCancel: () => void
}) {
  return (
    <Stack gap="xs">
      <Input
        label={label}
        labelHidden
        placeholder={placeholder}
        defaultValue={read(draft)}
        maxLength={40}
        onChange={(value) => set(draft, value)}
        onSubmit={(value) => onSave(value, colorOf(read(colorDraft)))}
      />
      <Row gap="xs" align="end" wrap>
        <Box grow minWidth={130}>
          <Select label="Color" labelHidden value={read(colorDraft)} options={COLOR_OPTIONS} onChange={(value) => set(colorDraft, value)} />
        </Box>
        <Button variant="solid" onPress={() => onSave(read(draft), colorOf(read(colorDraft)))}>
          {action}
        </Button>
        <Button variant="ghost" onPress={onCancel}>
          Cancel
        </Button>
      </Row>
    </Stack>
  )
}

function FolderField({ row, folders }: { row: SessionRow; folders: readonly SessionFolder[] }) {
  if (!row.projectPath) {
    return (
      <Text muted size="xs">
        Pick its project under Details to file it in a folder.
      </Text>
    )
  }
  const own = folders
    .filter((folder) => folder.projectPath === row.projectPath)
    .sort((a, b) => a.name.localeCompare(b.name))
  return (
    <Stack gap="xs">
      <Select
        label="Folder"
        value={row.folderId ?? NO_FOLDER}
        options={[
          { value: NO_FOLDER, label: 'Unfiled' },
          ...own.map((folder) => ({ value: folder.id, label: dotted(folder.name, folder.color) })),
          { value: NEW_FOLDER, label: 'New folder…' }
        ]}
        onChange={(value) => {
          if (value === NEW_FOLDER) {
            set(newFolderFor, row.key)
            set(draft, suggestFolder(row) ?? '')
            set(colorDraft, DEFAULT_COLOR)
            return
          }
          if (value === (row.folderId ?? NO_FOLDER)) return
          void fileTo(row, value === NO_FOLDER ? null : own.find((folder) => folder.id === value)?.name ?? null)
        }}
      />
      {read(newFolderFor) === row.key ? (
        <NameAndColor
          label="New folder name"
          placeholder="e.g. Security UI"
          action="Create"
          onSave={(name, color) => void (name.trim() ? fileTo(row, name, color) : undefined)}
          onCancel={() => set(newFolderFor, null)}
        />
      ) : null}
    </Stack>
  )
}

/** Tick any labels for this session, or make a new one for it. */
function LabelsField({ row, current }: { row: SessionRow; current: SessionsView }) {
  const target = sessionItemKey(row.key)
  return (
    <Collapsible
      title="Labels"
      description={row.tags.length > 0 ? row.tags.map((name) => `#${name}`).join(', ') : 'None'}
    >
      <Stack gap="xs">
        {current.labels.length > 0 ? (
          <Stack gap="xs">
            {current.labels.map((label) => (
              <Checkbox
                key={label.name}
                label={labelText(label.name, label.color)}
                checked={row.tags.includes(label.name)}
                onChange={(checked) => void setMember(row, label.name, checked, target)}
              />
            ))}
          </Stack>
        ) : null}
        <Row gap="xs" align="end">
          <Box grow>
            <Input
              label="New label"
              labelHidden
              placeholder="New label, e.g. release"
              value={read(labelDraft)}
              maxLength={24}
              onChange={(value) => set(labelDraft, value)}
              onSubmit={(value) => void createLabel(value, null, row)}
            />
          </Box>
          <Button variant="outline" icon="add" onPress={() => void createLabel(read(labelDraft), null, row)}>
            Add
          </Button>
        </Row>
      </Stack>
    </Collapsible>
  )
}

function SessionDetails({ row, current }: { row: SessionRow; current: SessionsView }) {
  const projects = new Map<string, string>()
  for (const item of current.rows) if (item.projectPath && item.projectName) projects.set(item.projectPath, item.projectName)
  const choices = [...projects].map(([path, name]) => ({ path, name })).sort((a, b) => a.name.localeCompare(b.name))
  const facts: KeyValueItem[] = [
    { label: 'Messages', value: row.messageCount },
    ...(row.touchedCount > 0 ? [{ label: 'Files touched', value: row.touchedCount }] : []),
    ...(row.branch ? [{ label: 'Branch', value: row.branch, code: true }] : []),
    { label: 'cwd', value: row.cwd ? `${row.cwd}${row.cwdExists ? '' : ' (gone)'}` : 'unknown', code: true },
    { label: 'Transcript', value: row.filePath ?? 'none on disk', code: true }
  ]
  return (
    <Collapsible title="Details">
      <Stack gap="sm">
        <KeyValue items={facts} />
        <Row gap="xs" wrap>
          <Button size="sm" variant="outline" icon="agent" onPress={() => void resume(row, 'handoff')}>
            Handoff
          </Button>
          <Button size="sm" variant="ghost" icon="open-external" onPress={() => void reveal(row)}>
            Show in Orca
          </Button>
        </Row>
        <Select
          label="Project"
          value={row.projectPath && projects.has(row.projectPath) ? row.projectPath : DETECTED}
          options={[
            { value: DETECTED, label: 'Detected project' },
            ...choices.map((project) => ({ value: project.path, label: project.name }))
          ]}
          onChange={(value) => void move(row, value, choices)}
        />
        {row.touched.length > 0 ? (
          <Field label="Files it touched" description="Why it sits in this project.">
            <Stack gap="xs">
              {row.touched.slice(0, 6).map((file) => (
                <Text key={file} size="xs" truncate>
                  <Code>{file}</Code>
                </Text>
              ))}
            </Stack>
          </Field>
        ) : null}
      </Stack>
    </Collapsible>
  )
}

function SessionInspector({ row, current }: { row: SessionRow; current: SessionsView }) {
  const signal = signalOf(row)
  return (
    <Stack gap="sm">
      <Stack gap="xs">
        <Text weight="semibold">{row.title}</Text>
        <Text muted size="xs">
          {`${placeOf(row, current.folders)} · ${agentName(row.agent)} · `}
          {row.running ? 'running' : <RelativeTime at={row.updatedAt} format="short" muted />}
        </Text>
        {signal.note ? (
          signal.tone === 'neutral' ? (
            <Text muted size="xs">
              {signal.note}
            </Text>
          ) : (
            <Text tone={signal.tone} size="xs">
              {signal.note}
            </Text>
          )
        ) : null}
        <LabelChips row={row} current={current} />
      </Stack>
      <Toolbar label="Session actions" gap="xs">
        <Button variant="solid" tone="accent" icon={row.terminalId ? 'terminal' : 'play'} onPress={() => void resume(row)}>
          {row.terminalId ? 'Focus' : 'Resume'}
        </Button>
        <Button variant="outline" icon="star" onPress={() => void pin(row)}>
          {row.pinned ? 'Unpin' : 'Pin'}
        </Button>
      </Toolbar>
      <SessionMore row={row} current={current} />
    </Stack>
  )
}

/** Under a session's actions, in the inspector or an open card: the last result, folder, labels, details. */
function SessionMore({ row, current }: { row: SessionRow; current: SessionsView }) {
  return (
    <Stack gap="sm">
      <Note target={sessionItemKey(row.key)} />
      {/* Keyed: Orca keys unkeyed nodes by position, so the note appearing above would remount them and close an open section. */}
      <FolderField key="folder" row={row} folders={current.folders} />
      <LabelsField key="labels" row={row} current={current} />
      <SessionDetails key="details" row={row} current={current} />
    </Stack>
  )
}

function FolderInspector({ folder, current }: { folder: SessionFolder; current: SessionsView }) {
  const inside = current.rows.filter((row) => row.folderId === folder.id)
  // An empty folder takes its project's name from any other session there.
  const project =
    current.rows.find((row) => row.projectPath === folder.projectPath && row.projectName)?.projectName ??
    projectLabel(folder.projectPath) ??
    folder.projectPath
  const target = folderItemKey(folder.id)
  const moving = inside.length === 1 ? 'Its session moves' : `Its ${inside.length} sessions move`
  const isEditing = read(editing) === target
  return (
    <Stack gap="sm">
      <Stack gap="xs">
        <Text weight="semibold">{dotted(folder.name, folder.color)}</Text>
        <Text muted size="xs">
          {`${project} · ${inside.length === 0 ? 'empty' : plural(inside.length, 'session')} · ${colorName(folder.color)}`}
        </Text>
      </Stack>
      {isEditing ? (
        <NameAndColor
          label="Folder name"
          placeholder="Folder name"
          action="Save"
          onSave={(name, color) => void saveFolder(folder, name, color)}
          onCancel={() => set(editing, null)}
        />
      ) : (
        <Row gap="xs" wrap>
          <Button
            size="sm"
            variant="outline"
            icon="edit"
            onPress={() => {
              set(editing, target)
              set(draft, folder.name)
              set(colorDraft, folder.color ?? DEFAULT_COLOR)
              set(confirmingDelete, null)
            }}
          >
            Rename or recolor
          </Button>
          {read(confirmingDelete) === folder.id ? null : (
            <Button size="sm" variant="ghost" icon="delete" onPress={() => set(confirmingDelete, folder.id)}>
              Delete folder
            </Button>
          )}
        </Row>
      )}
      <Note target={target} />
      {read(confirmingDelete) === folder.id ? (
        <Stack gap="xs">
          <Text tone="danger" size="xs">
            {inside.length === 0 ? 'Nothing is in it. Nothing on disk changes.' : `${moving} to Unfiled. Nothing on disk changes.`}
          </Text>
          <Row gap="xs" wrap>
            <Button size="sm" variant="solid" tone="danger" icon="delete" onPress={() => void deleteFolder(folder, inside.length)}>
              Delete folder
            </Button>
            <Button size="sm" variant="ghost" onPress={() => set(confirmingDelete, null)}>
              Keep it
            </Button>
          </Row>
        </Stack>
      ) : null}
    </Stack>
  )
}

/**
 * Each column's share of a wide sidebar. Two columns need 2 × COLUMN_MIN plus the gap; below that
 * the inspector wraps under the list. There are never more than two, and with nothing selected the
 * list takes the whole width.
 */
const COLUMN = '45%'
const COLUMN_MIN = 240

/** The selection beside or under the list; a session shown as a card opens inside its card instead. */
function Inspector({ current, cards }: { current: SessionsView; cards: readonly SessionRow[] }) {
  const key = read(selected)
  if (!key) return null
  const row = current.rows.find((item) => sessionItemKey(item.key) === key)
  const folder = row ? undefined : current.folders.find((item) => key === folderItemKey(item.id))
  if (!row && !folder) return null
  if (row && cards.some((item) => item.key === row.key)) return null
  return (
    <Box grow width={COLUMN} minWidth={COLUMN_MIN}>
      <Stack gap="sm">
        <Separator />
        <Box maxWidth={INSPECTOR_WIDTH}>
          {row ? <SessionInspector row={row} current={current} /> : folder ? <FolderInspector folder={folder} current={current} /> : null}
        </Box>
      </Stack>
    </Box>
  )
}

/** The active label: its count, the way back, pinned sessions to add, and rename or delete. */
function LabelHeader({ label, current }: { label: SessionLabel; current: SessionsView }) {
  const pinned = current.rows.filter((row) => row.pinned)
  const target = `label:${label.name}`
  const isEditing = read(editing) === target
  return (
    <Stack gap="xs">
      <Row gap="xs" align="center" justify="between">
        <Text weight="semibold">{labelText(label.name, label.color)}</Text>
        <Button size="sm" variant="ghost" icon="close" onPress={() => set(activeLabel, null)}>
          All bookmarks
        </Button>
      </Row>
      <Text muted size="xs">{`${plural(label.count, 'session')} · ${colorName(label.color)}`}</Text>
      <Note target={LABELS} />
      <Collapsible key={`add:${label.name}`} title="Add pinned sessions" description={plural(pinned.length, 'pinned session')} defaultOpen={label.count === 0}>
        {pinned.length > 0 ? (
          <Stack gap="xs">
            {pinned.map((row) => (
              <Checkbox
                key={row.key}
                label={row.title}
                description={placeOf(row, current.folders)}
                checked={row.tags.includes(label.name)}
                onChange={(checked) => void setMember(row, label.name, checked, LABELS)}
              />
            ))}
          </Stack>
        ) : (
          <Text muted size="xs">
            Pin a session and it shows here. Any session can also take the label from its Labels.
          </Text>
        )}
      </Collapsible>
      {isEditing ? (
        <NameAndColor
          label="Label name"
          placeholder="Label name"
          action="Save"
          onSave={(name, color) => void saveLabel(label, name, color)}
          onCancel={() => set(editing, null)}
        />
      ) : read(confirmingDelete) === target ? (
        <Stack gap="xs">
          <Text tone="danger" size="xs">
            {label.count === 0
              ? 'No session carries it. Sessions, pins and folders stay.'
              : `It comes off ${plural(label.count, 'session')}. Sessions, pins, folders and other labels stay.`}
          </Text>
          <Row gap="xs" wrap>
            <Button size="sm" variant="solid" tone="danger" icon="delete" onPress={() => void deleteLabel(label)}>
              Delete label
            </Button>
            <Button size="sm" variant="ghost" onPress={() => set(confirmingDelete, null)}>
              Keep it
            </Button>
          </Row>
        </Stack>
      ) : (
        <Row gap="xs" wrap>
          <Button
            size="sm"
            variant="outline"
            icon="edit"
            onPress={() => {
              set(editing, target)
              set(draft, label.name)
              set(colorDraft, label.color ?? DEFAULT_COLOR)
            }}
          >
            Rename or recolor
          </Button>
          <Button size="sm" variant="ghost" icon="delete" onPress={() => set(confirmingDelete, target)}>
            Delete label
          </Button>
        </Row>
      )}
    </Stack>
  )
}

/** Labels and the Folders / Cards switch, above Bookmarks. */
function BookmarksBar({ current }: { current: SessionsView }) {
  const active = read(activeLabel)
  const label = active ? current.labels.find((item) => item.name === active) : undefined
  return (
    <Stack gap="sm">
      <Row gap="sm" align="center" wrap>
        <Box grow minWidth={150}>
          <Select
            label="Label"
            labelHidden
            value={label ? label.name : ALL_BOOKMARKS}
            options={[
              { value: ALL_BOOKMARKS, label: 'All bookmarks' },
              ...current.labels.map((item) => ({ value: item.name, label: `${labelText(item.name, item.color)} · ${item.count}` })),
              { value: NEW_LABEL, label: 'New label…' }
            ]}
            onChange={(value) => {
              if (value === NEW_LABEL) {
                set(creatingLabel, true)
                set(draft, '')
                set(colorDraft, DEFAULT_COLOR)
                return
              }
              set(creatingLabel, false)
              set(editing, null)
              set(confirmingDelete, null)
              set(activeLabel, value === ALL_BOOKMARKS ? null : value)
            }}
          />
        </Box>
        <RadioGroup
          label="Show bookmarks as"
          labelHidden
          orientation="horizontal"
          value={read(layout)}
          options={LAYOUTS}
          onChange={(value) => set(layout, value === 'cards' ? 'cards' : 'folders')}
        />
      </Row>
      {read(creatingLabel) ? (
        <NameAndColor
          label="New label name"
          placeholder="New label, e.g. release"
          action="Create"
          onSave={(name, color) => void createLabel(name, color, null)}
          onCancel={() => set(creatingLabel, false)}
        />
      ) : null}
      {read(creatingLabel) && !label ? <Note target={LABELS} /> : null}
      {label ? <LabelHeader label={label} current={current} /> : null}
    </Stack>
  )
}

/** One card per session: its title, where it belongs, its labels, its state, then Resume. */
function SessionCard({ row, current }: { row: SessionRow; current: SessionsView }) {
  const key = sessionItemKey(row.key)
  const chosen = read(selected) === key
  const signal = signalOf(row)
  return (
    <Box grow width={CARD_WIDTH} border={chosen ? 'accent' : true} radius="md" padding="sm" background="card">
      <Stack gap="xs">
        <Row gap="xs" align="start">
          <Box grow>
            <Text weight="semibold">{clip(row.title, CARD_TITLE)}</Text>
          </Box>
          <IconButton
            icon="star"
            size="sm"
            variant={row.pinned ? 'solid' : 'ghost'}
            label={row.pinned ? `Unpin ${row.title}` : `Pin ${row.title}`}
            onPress={() => void pin(row)}
          />
        </Row>
        <Text muted size="xs">
          {`${row.projectName ?? 'No project'} · ${agentName(row.agent)} · `}
          {row.running ? 'running' : <RelativeTime at={row.updatedAt} format="short" muted />}
        </Text>
        <LabelChips row={row} current={current} />
        {signal.note ? (
          signal.tone === 'neutral' ? (
            <Text muted size="xs">
              {signal.note}
            </Text>
          ) : (
            <Text tone={signal.tone} size="xs">
              {signal.note}
            </Text>
          )
        ) : null}
        <Row gap="xs" wrap>
          <Button size="sm" variant="solid" tone="accent" icon={row.terminalId ? 'terminal' : 'play'} onPress={() => void resume(row)}>
            {row.terminalId ? 'Focus' : 'Resume'}
          </Button>
          <Button size="sm" variant="ghost" onPress={() => choose(chosen ? null : key)}>
            {chosen ? 'Hide details' : 'Details'}
          </Button>
        </Row>
        {/* Details open in the card, next to what was pressed, at any sidebar width. */}
        {chosen ? <SessionMore key="more" row={row} current={current} /> : <Note key="note" target={key} />}
      </Stack>
    </Box>
  )
}

/** Bookmarks as cards: Pinned first, then the rest, newest first; each session once. */
function Cards({ rows, current }: { rows: readonly SessionRow[]; current: SessionsView }) {
  const pinned = rows.filter((row) => row.pinned)
  const rest = rows.filter((row) => !row.pinned).sort((a, b) => b.updatedAt - a.updatedAt)
  const parts = [
    { title: 'Pinned', rows: pinned },
    { title: 'Others', rows: rest }
  ].filter((part) => part.rows.length > 0)
  return (
    <Stack gap="md">
      {parts.map((part) => (
        <Stack key={part.title} gap="xs">
          <Text muted size="xs" weight="medium">{`${part.title} · ${part.rows.length}`}</Text>
          {/* Start-aligned: an open card grows on its own instead of stretching its neighbours. */}
          <Box direction="row" wrap gap="sm" align="start">
            {part.rows.map((row) => (
              <SessionCard key={row.key} row={row} current={current} />
            ))}
          </Box>
        </Stack>
      ))}
    </Stack>
  )
}

function Empty({ mode, current, label }: { mode: ListMode; current: SessionsView; label: SessionLabel | null }) {
  const searching = read(query).trim().length > 0
  const searchAll = (
    <Button variant="outline" icon="search" onPress={() => switchTab('all')}>
      Search all sessions
    </Button>
  )
  if (mode === 'bookmarks' && label) {
    return searching ? (
      <EmptyState icon="search" title={`Nothing labeled #${label.name} matches`} />
    ) : (
      <EmptyState icon="flag" title={`Nothing labeled #${label.name} yet`} description="Add pinned sessions above, or tick the label in any session’s Labels." />
    )
  }
  if (mode === 'bookmarks') {
    return searching ? (
      <EmptyState icon="search" title="No bookmarks match">
        {searchAll}
      </EmptyState>
    ) : (
      <EmptyState icon="star" title="No bookmarks yet" description="Pin a session or file it in a folder to keep it here.">
        <Button variant="solid" tone="accent" onPress={() => switchTab('all')}>
          Browse all sessions
        </Button>
      </EmptyState>
    )
  }
  if (mode === 'frequent') {
    return searching ? (
      <EmptyState icon="search" title="Nothing frequent matches">
        {searchAll}
      </EmptyState>
    ) : (
      <EmptyState icon="activity" title="Nothing frequent yet" description="Sessions you resume often, and have not bookmarked, land here." />
    )
  }
  if (searching) {
    return <EmptyState icon="search" title="No sessions match" description="Search covers titles, first requests, projects, folders, labels and files." />
  }
  if (current.range === 'all') {
    return <EmptyState icon="layers" title="No sessions found" description="OMP, Claude Code and Codex sessions show up here." />
  }
  return (
    <EmptyState icon="calendar" title={`Nothing in the ${RANGE_TEXT[current.range]}`}>
      <Button variant="outline" onPress={() => void chooseRange('all')}>
        Show all time
      </Button>
    </EmptyState>
  )
}

/** One muted line above the list: how much matches, and in All and Frequent, the time range. */
function ListBar({ mode, shown, current, label }: { mode: ListMode; shown: number; current: SessionsView; label: SessionLabel | null }) {
  const searching = read(query).trim().length > 0
  if (mode === 'bookmarks') {
    if (!searching) return null
    const total = label ? label.count : current.rows.filter(isBookmarked).length
    return (
      <Text muted size="xs">
        {label ? `${shown} of ${plural(total, 'session')} labeled #${label.name}` : `${shown} of ${plural(total, 'bookmark')}`}
      </Text>
    )
  }
  // All searches every session, so its range does not apply while searching.
  const ranged = !(searching && mode === 'all')
  if (!ranged && shown === 0) return null
  const count = searching ? `${shown} match${shown === 1 ? '' : 'es'}` : plural(shown, 'session')
  return (
    <Row gap="sm" align="center" justify="between">
      {/* With nothing shown, the empty state below already says so. */}
      {shown > 0 ? (
        <Text muted size="xs" truncate>
          {ranged ? count : `${count} · all time`}
        </Text>
      ) : (
        <Box grow />
      )}
      {ranged ? (
        <Box width={140} shrink={false}>
          <Select
            label="Time range"
            labelHidden
            value={current.range}
            options={RANGES}
            onChange={(value) => void (isTimeRange(value) ? chooseRange(value) : undefined)}
          />
        </Box>
      ) : null}
    </Row>
  )
}

const TREE_LABEL: Record<ListMode, string> = {
  bookmarks: 'Bookmarked sessions',
  frequent: 'Frequently opened sessions',
  all: 'All sessions'
}

function TabBody({ mode }: { mode: ListMode }) {
  const current = read(view)
  if (!current) return null
  const now = Date.now()
  const text = read(query)
  const active = mode === 'bookmarks' ? read(activeLabel) : null
  const label = active ? current.labels.find((item) => item.name === active) ?? null : null
  const groups = groupRows(current.rows, mode, text, current.range, now, label?.name ?? null)
  const shown = groups.reduce((count, group) => count + group.rows.length, 0)
  const cards = mode === 'bookmarks' && read(layout) === 'cards'
  // A label narrows to its sessions; empty folders only show beside all bookmarks or in All.
  const empty = mode === 'frequent' || label ? [] : emptyFolders(current.folders, current.rows, text)
  const items = cards ? [] : treeItems(groups, now, current.folders, empty)
  const cardRows = cards ? tabRows(current.rows, mode, text, current.range, now, label?.name ?? null) : []
  const closed = read(collapsed)
  return (
    <Box direction="row" wrap gap="md" align="start">
      <Box grow width={COLUMN} minWidth={COLUMN_MIN}>
        <Stack gap="sm">
          {mode === 'bookmarks' ? <BookmarksBar current={current} /> : null}
          <ListBar mode={mode} shown={shown} current={current} label={label} />
          <Note target={PANEL} />
          {cards && shown > 0 ? (
            <Cards key="cards" rows={cardRows} current={current} />
          ) : !cards && items.length > 0 ? (
            // Keyed so a note or count appearing above never remounts it and drops focus.
            <Tree
              key="tree"
              label={label ? `Sessions labeled ${label.name}` : TREE_LABEL[mode]}
              items={items}
              expanded={groupKeys(items).filter((key) => !closed.includes(key))}
              selected={read(selected) ?? undefined}
              maxHeight="lg"
              onSelect={({ key }) => {
                if (key !== read(selected)) choose(key)
              }}
              onToggle={({ key, expanded }) =>
                update(collapsed, (keys) => (expanded ? keys.filter((item) => item !== key) : [...keys.filter((item) => item !== key), key]))
              }
              onAction={({ key }) => {
                // Enter or a double click; a click or Space only selects.
                const row = current.rows.find((item) => sessionItemKey(item.key) === key)
                if (row) void resume(row)
              }}
            />
          ) : (
            <Empty mode={mode} current={current} label={label} />
          )}
        </Stack>
      </Box>
      <Inspector current={current} cards={cardRows} />
    </Box>
  )
}

export function setup(ctx: PanelContext): void {
  void load()
  // Pins, labels and folders written by the worker for someone else (another panel, an agent) show at once.
  ctx.subscriptions.push(
    storage.onDidChange(({ key }) => {
      if (VIEW_INPUTS[key]) reloadSoon()
    })
  )
  // Live state changes Focus versus Resume; it never reorders rows the person is looking at.
  ctx.subscriptions.push(
    on('agent.status.changed', (event) => {
      const current = read(view)
      if (!current || !event.sessionId) return
      set(view, {
        ...current,
        rows: current.rows.map((row) =>
          row.sessionId === event.sessionId
            ? { ...row, running: event.state !== 'done', terminalId: event.terminalId ?? row.terminalId }
            : row
        )
      })
    })
  )
}

export default function Panel() {
  const current = read(view)
  const error = read(loadError)
  const text = read(query)
  return (
    <Stack gap="sm">
      <Row gap="xs" align="center">
        <Box grow>
          <Input
            label="Search sessions"
            labelHidden
            type="search"
            placeholder="Search title, project, file or label"
            value={text}
            onChange={(value) => set(query, value)}
          />
        </Box>
        {text ? <IconButton icon="close" label="Clear search" variant="ghost" onPress={() => set(query, '')} /> : null}
        {read(refreshing) ? (
          <Spinner label="Scanning sessions" labelHidden />
        ) : (
          <IconButton icon="refresh" label="Scan sessions now" variant="ghost" onPress={() => void rescan()} />
        )}
      </Row>
      {error ? (
        <Callout tone="danger" title="Could not read sessions">
          <Stack gap="xs">
            <Text size="sm">{error}</Text>
            <Row>
              <Button size="sm" variant="outline" icon="refresh" onPress={() => void rescan()}>
                Try again
              </Button>
            </Row>
          </Stack>
        </Callout>
      ) : null}
      {current === null ? (
        error ? null : <Skeleton lines={6} label="Reading session files" />
      ) : (
        // Keyed by the tab, so the tab strip and the tab's list always change together.
        <Tabs key={read(tab)} label="Sessions" value={read(tab)} onChange={switchTab}>
          <Tab value="bookmarks" label="Bookmarks" icon="star">
            <TabBody mode="bookmarks" />
          </Tab>
          <Tab value="frequent" label="Frequent" icon="activity">
            <TabBody mode="frequent" />
          </Tab>
          <Tab value="all" label="All" icon="layers">
            <TabBody mode="all" />
          </Tab>
        </Tabs>
      )}
    </Stack>
  )
}

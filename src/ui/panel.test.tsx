import { assert, mockHost, mount, test, type MockHost, type TestPanel } from 'orca/testing'
import { storage, type TreeItem } from 'orca'
import { labelsOf, PINS_KEY, type LabelEntry } from '../model'
import type { SessionFolder, SessionRow, SessionsView } from '../protocol'
import * as panel from './panel'

const NOW = Date.now()
const DAY = 86_400_000
const BILLING: SessionFolder = { id: '/repo/api::billing', projectPath: '/repo/api', name: 'Billing', color: 'blue' }

const row = (over: Partial<SessionRow>): SessionRow => ({
  key: 'omp:s',
  agent: 'omp',
  sessionId: 's',
  title: 'Session',
  firstPrompt: null,
  lastReply: null,
  cwd: '/repo/api',
  cwdExists: true,
  projectPath: '/repo/api',
  projectName: 'acme-api',
  branch: 'main',
  filePath: '/tmp/s.jsonl',
  health: 'ok',
  interrupted: false,
  createdAt: NOW - 3 * DAY,
  updatedAt: NOW - 2 * DAY,
  messageCount: 12,
  sizeBytes: 1024,
  touched: [],
  touchedCount: 0,
  running: false,
  terminalId: null,
  workspaceId: 'w',
  workspaceName: 'acme-api',
  folderId: null,
  folderName: null,
  pinned: false,
  tags: [],
  score: 0,
  opens: 0,
  ...over
})

const pinned = row({ key: 'omp:p', sessionId: 'p', title: 'Ship dark mode', pinned: true, projectPath: '/repo/web', projectName: 'acme-web', tags: ['release'] })
const filed = row({ key: 'claude:f', sessionId: 'f', agent: 'claude', title: 'Fix queue ack', folderId: BILLING.id, folderName: 'Billing' })
const loose = row({ key: 'omp:l', sessionId: 'l', title: 'Write release notes', updatedAt: NOW - 3_600_000 })

function viewOf(rows: SessionRow[], folders: SessionFolder[] = [], entries: LabelEntry[] = []): SessionsView {
  return { rows, scannedAt: NOW, error: null, range: '3d', folders, labels: labelsOf(entries, rows) }
}

const sample = (): SessionsView => viewOf([pinned, filed, loose], [BILLING], [{ name: 'release', color: 'red' }])

function hostFor(view: SessionsView, requests: Record<string, unknown> = {}): MockHost {
  return mockHost({ requests: { 'sessions.list': view, ...requests } })
}

function requestsOf(host: MockHost, name: string): unknown[] {
  return host
    .callsOf('plugin.request')
    .map((call) => call as { name: string; input?: unknown })
    .filter((call) => call.name === name)
    .map((call) => call.input)
}

function itemsOf(view: TestPanel): TreeItem[] {
  return (view.find({ type: 'Tree' })?.props.items ?? []) as TreeItem[]
}

/** Every key in the tree, depth first, in the order Orca draws them. */
function keysOf(items: readonly TreeItem[]): string[] {
  return items.flatMap((item) => [item.key, ...keysOf(item.children ?? [])])
}

function itemOf(view: TestPanel, key: string): TreeItem | undefined {
  const walk = (items: readonly TreeItem[]): TreeItem | undefined => {
    for (const item of items) {
      if (item.key === key) return item
      const found = walk(item.children ?? [])
      if (found) return found
    }
    return undefined
  }
  return walk(itemsOf(view))
}

/** The inspector's actions; absent when nothing is selected. */
const ACTIONS = { label: 'Session actions' }
const TREE = { type: 'Tree' }

/** A stand-in worker for labels: keeps tags and entries, and answers every label request. */
function labelWorker(start: SessionsView, startEntries: LabelEntry[]) {
  let rows = start.rows
  let entries = [...startEntries]
  const current = (): SessionsView => viewOf(rows, start.folders, entries)
  const requests = {
    'sessions.list': () => current(),
    'labels.set': ({ name, key, member }: { name: string; key: string; member: boolean }) => {
      rows = rows.map((item) =>
        item.key === key ? { ...item, tags: member ? [...new Set([...item.tags, name])] : item.tags.filter((tag) => tag !== name) } : item
      )
      if (!entries.some((entry) => entry.name === name)) entries.push({ name })
      return { labels: rows.find((item) => item.key === key)?.tags ?? [] }
    },
    'labels.create': ({ name, color }: { name: string; color?: LabelEntry['color'] | null }) => {
      if (!entries.some((entry) => entry.name === name)) entries.push(color ? { name, color } : { name })
      return { label: current().labels.find((label) => label.name === name) }
    },
    'labels.update': ({ name, to, color }: { name: string; to?: string; color?: LabelEntry['color'] | null }) => {
      const next = to ?? name
      rows = rows.map((item) => ({ ...item, tags: [...new Set(item.tags.map((tag) => (tag === name ? next : tag)))] }))
      entries = entries.map((entry) => (entry.name === name ? { name: next, ...(color ? { color } : color === null ? {} : entry.color ? { color: entry.color } : {}) } : entry))
      return { label: current().labels.find((label) => label.name === next) }
    },
    'labels.delete': ({ name }: { name: string }) => {
      const removed = rows.filter((item) => item.tags.includes(name)).length
      rows = rows.map((item) => ({ ...item, tags: item.tags.filter((tag) => tag !== name) }))
      entries = entries.filter((entry) => entry.name !== name)
      return { removed }
    },
    'sessions.pin': ({ key, pinned: next }: { key: string; pinned: boolean }) => {
      rows = rows.map((item) => (item.key === key ? { ...item, pinned: next } : item))
      return { pinned: next }
    },
    'sessions.resume': { how: 'resumed', terminalId: 'term_2', message: 'Resumed in a new terminal.' }
  }
  return { host: hostFor(current(), requests), rows: () => rows, entries: () => entries }
}

test('opens on Bookmarks: Pinned, then project and folder, and nothing else', async () => {
  const view = await mount(panel, { host: hostFor(sample()) })
  const items = itemsOf(view)
  assert.deepEqual(items.map((item) => item.key), ['pinned', 'project:/repo/api'])
  assert.deepEqual(items[1]?.children?.map((item) => item.key), [`folder:${BILLING.id}`])
  assert.equal(itemOf(view, `folder:${BILLING.id}`)?.label, '🔵 Billing', 'a folder shows its colour')
  assert.equal(itemOf(view, 's:omp:l'), undefined, 'an unbookmarked session stays out')
  assert.equal(view.find(ACTIONS), null)
  assert.equal(view.valueOf({ label: 'Show bookmarks as' }), 'folders', 'Folders is the default view')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a click or Space selects; a click on the selected row does nothing; only Enter or a double click resumes', async () => {
  const host = hostFor(sample(), { 'sessions.resume': { how: 'resumed', terminalId: 'term_2', message: 'Resumed in a new terminal.' } })
  const view = await mount(panel, { host })
  await view.selectItem(TREE, 's:omp:p')
  await view.selectItem(TREE, 's:omp:p')
  await view.selectItem(TREE, 's:omp:p')
  assert.deepEqual(requestsOf(host, 'sessions.resume'), [], 'selecting, even again and again, never resumes')
  assert.ok(view.find(ACTIONS))
  await view.activateItem(TREE, `folder:${BILLING.id}`)
  assert.deepEqual(requestsOf(host, 'sessions.resume'), [], 'Enter on a folder does not resume')
  await view.activateItem(TREE, 's:omp:p')
  assert.deepEqual(requestsOf(host, 'sessions.resume'), [{ key: 'omp:p' }])
  await view.press({ text: 'Resume' })
  assert.equal(requestsOf(host, 'sessions.resume').length, 2, 'the explicit button resumes too')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a session opens in the inspector under the tree, and search never opens anything by itself', async () => {
  const host = hostFor(sample(), {
    'sessions.resume': { how: 'cli', terminalId: 'term_1', message: 'Resumed with the CLI in a new terminal.' }
  })
  const view = await mount(panel, { host })
  await view.type({ label: 'Search sessions' }, 'queue', { submit: true })
  assert.equal(view.find(ACTIONS), null)
  await view.selectItem(TREE, 's:claude:f')
  assert.ok(view.find({ type: 'Text', text: 'Fix queue ack' }), 'the inspector names the session')
  assert.ok(view.find({ type: 'Text', text: /^acme-api \/ 🔵 Billing · Claude · / }), 'and says where it belongs')
  await view.press({ text: 'Resume' })
  assert.deepEqual(requestsOf(host, 'sessions.resume'), [{ key: 'claude:f' }])
  assert.ok(view.find({ text: 'Resumed with the CLI in a new terminal.' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('rows carry one short token: a state, the age and agent for titles alike, the project in Frequent', async () => {
  const one = { ...filed, key: 'omp:c1', sessionId: 'c1', agent: 'omp', title: 'Fix flaky checkout test on the payment page', updatedAt: NOW - 3 * 3_600_000 }
  const two = { ...filed, key: 'claude:c2', sessionId: 'c2', title: 'Fix flaky checkout test on the payment form', updatedAt: NOW - 26 * 3_600_000 }
  const stopped = { ...filed, key: 'omp:x', sessionId: 'x', agent: 'omp', title: 'Split the worker', interrupted: true }
  const view = await mount(panel, { host: hostFor(viewOf([pinned, one, two, stopped], [BILLING])) })
  assert.equal(itemOf(view, 's:omp:p')?.description, undefined, 'a pinned row is its title')
  assert.equal(itemOf(view, 's:omp:c1')?.description, '3h · OMP')
  assert.equal(itemOf(view, 's:claude:c2')?.description, '1d · Claude')
  assert.equal(itemOf(view, 's:omp:x')?.description, 'stopped')
  assert.equal(itemOf(view, 's:omp:x')?.icon, 'pause')
  await view.unmount()
})

test('a live status change turns Resume into Focus and marks the row, without moving rows', async () => {
  const view = await mount(panel, { host: hostFor(sample()) })
  await view.selectItem(TREE, 's:claude:f')
  const before = keysOf(itemsOf(view))
  await view.emit('agent.status.changed', {
    workspaceId: 'w',
    paneKey: 'pane',
    terminalId: 'term_9',
    state: 'working',
    receivedAt: NOW + 1000,
    sessionId: 'f'
  })
  assert.deepEqual(keysOf(itemsOf(view)), before)
  assert.equal(itemOf(view, 's:claude:f')?.description, 'running')
  assert.ok(view.find({ text: 'Focus' }))
  await view.unmount()
})

test('a new folder is created with a colour from the inspector, and Cancel leaves it unmade', async () => {
  const host = hostFor(sample(), {
    'sessions.folder.set': { folder: { id: '/repo/api::release', projectPath: '/repo/api', name: 'Release', color: 'green' } }
  })
  const view = await mount(panel, { host })
  await view.select({ label: 'Sessions' }, 'all')
  await view.selectItem(TREE, 's:omp:l')
  await view.select({ label: 'Folder' }, '__new')
  await view.press({ text: 'Cancel' })
  assert.equal(view.find({ label: 'New folder name' }), null)
  await view.select({ label: 'Folder' }, '__new')
  await view.type({ label: 'New folder name' }, 'Release', { replace: true })
  await view.select({ label: 'Color' }, 'green')
  await view.press({ text: 'Create' })
  assert.deepEqual(requestsOf(host, 'sessions.folder.set'), [{ key: 'omp:l', name: 'Release', color: 'green' }])
  assert.ok(view.find({ text: 'Filed in Release.' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a folder is selected on its own: rename, recolour, reset, cancel and delete with Keep it', async () => {
  let current = sample()
  const payments: SessionFolder = { id: '/repo/api::payments', projectPath: '/repo/api', name: 'Payments', color: 'blue' }
  const host = hostFor(current, {
    'sessions.list': () => current,
    'sessions.folder.rename': () => {
      current = viewOf([pinned, { ...filed, folderId: payments.id, folderName: 'Payments' }, loose], [payments])
      return { folders: [payments] }
    },
    'sessions.folder.color': ({ id, color }: { id: string; color: SessionFolder['color'] | null }) => {
      const folder: SessionFolder = color ? { ...payments, color } : { id: payments.id, projectPath: payments.projectPath, name: payments.name }
      current = viewOf([pinned, { ...filed, folderId: id, folderName: 'Payments' }, loose], [folder])
      return { folder }
    },
    'sessions.folder.delete': { deleted: true }
  })
  const view = await mount(panel, { host })
  await view.selectItem(TREE, `folder:${BILLING.id}`)
  assert.ok(view.find({ type: 'Text', text: '🔵 Billing' }))
  assert.ok(view.find({ type: 'Text', text: 'acme-api · 1 session · Blue' }), 'the colour is named, not only shown')
  assert.equal(view.find(ACTIONS), null, 'a folder has no Resume')

  await view.press({ text: 'Rename or recolor' })
  await view.type({ label: 'Folder name' }, 'Nope', { replace: true })
  await view.press({ text: 'Cancel' })
  assert.deepEqual(requestsOf(host, 'sessions.folder.rename'), [], 'Cancel sends nothing')

  await view.press({ text: 'Rename or recolor' })
  await view.type({ label: 'Folder name' }, 'Payments', { replace: true })
  await view.press({ text: 'Save' })
  assert.deepEqual(requestsOf(host, 'sessions.folder.rename'), [{ id: BILLING.id, name: 'Payments' }])
  assert.deepEqual(requestsOf(host, 'sessions.folder.color'), [], 'an unchanged colour is not sent')
  assert.equal(view.persisted.plugin.selected, `folder:${payments.id}`, 'the renamed folder stays selected')

  await view.press({ text: 'Rename or recolor' })
  await view.select({ label: 'Color' }, 'default')
  await view.press({ text: 'Save' })
  assert.deepEqual(requestsOf(host, 'sessions.folder.color'), [{ id: payments.id, color: null }])
  assert.ok(view.find({ text: 'Color set to Default.' }))
  assert.ok(view.find({ type: 'Text', text: 'acme-api · 1 session · Default' }))

  await view.press({ text: 'Delete folder' })
  assert.ok(view.find({ text: /moves to Unfiled/ }))
  await view.press({ text: 'Keep it' })
  assert.equal(view.find({ text: /moves to Unfiled/ }), null)
  await view.press({ text: 'Delete folder' })
  await view.press({ text: 'Delete folder' })
  assert.deepEqual(requestsOf(host, 'sessions.folder.delete'), [{ id: payments.id }])
  assert.equal(view.persisted.plugin.selected, null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('an empty folder an earlier version left shows under its project and can be selected', async () => {
  const drafts: SessionFolder = { id: '/repo/api::drafts', projectPath: '/repo/api', name: 'Drafts' }
  const elsewhere: SessionFolder = { id: '/repo/old::misc', projectPath: '/repo/old', name: 'Misc', color: 'green' }
  const view = await mount(panel, { host: hostFor(viewOf([pinned, filed], [BILLING, drafts, elsewhere])) })
  assert.deepEqual(itemOf(view, 'project:/repo/api')?.children?.map((item) => item.key), [`folder:${BILLING.id}`, `folder:${drafts.id}`])
  assert.equal(itemOf(view, `folder:${drafts.id}`)?.description, 'empty')
  assert.equal(itemOf(view, 'project:/repo/old')?.label, 'old', 'a project with only an empty folder still shows')
  await view.selectItem(TREE, `folder:${drafts.id}`)
  assert.ok(view.find({ type: 'Text', text: 'acme-api · empty · Default' }))
  await view.press({ text: 'Delete folder' })
  assert.ok(view.find({ text: 'Nothing is in it. Nothing on disk changes.' }))
  await view.unmount()
})

test('a selection from any earlier version survives the open, and one whose session or folder is gone is dropped', async () => {
  const folderView = await mount(panel, { host: hostFor(sample()), persisted: { plugin: { selected: `folder:${BILLING.id}`, collapsed: ['unfiled:/repo/api', 'pinned'] } } })
  assert.ok(folderView.find({ type: 'Text', text: '🔵 Billing' }), 'a folder selected before still opens')
  assert.ok(!folderView.expandedOf(TREE).includes('pinned'), 'a group closed before stays closed')
  assert.deepEqual(folderView.errors, [])
  await folderView.unmount()
  for (const selected of ['s:omp:deleted-long-ago', 'folder:/repo/api::gone']) {
    const view = await mount(panel, { host: hostFor(sample()), persisted: { plugin: { selected, label: 'gone-label' } } })
    assert.equal(view.persisted.plugin.selected, null)
    assert.equal(view.persisted.plugin.label, null, 'a label that no longer exists is let go')
    assert.equal(view.find(ACTIONS), null)
    await view.unmount()
  }
})

test('after the tree, focus reaches Resume first, then Pin, in one toolbar', async () => {
  const view = await mount(panel, { host: hostFor(sample()) })
  await view.selectItem(TREE, 's:claude:f')
  const toolbar = view.find(ACTIONS)
  assert.equal(toolbar?.type, 'Toolbar')
  assert.match(toolbar?.text ?? '', /^Resume\s*Pin$/)
  await view.toggle({ type: 'Collapsible', label: 'Details' })
  const order = view.findAll({ role: 'button' }).map((element) => element.text)
  assert.ok(order.indexOf('Resume') < order.indexOf('Pin'), 'Resume comes before Pin')
  assert.ok(order.indexOf('Pin') < order.indexOf('Handoff'), 'secondary actions come after')
  await view.unmount()
})

test('a label narrows Bookmarks to its sessions from any project, with search, a count and a way back', async () => {
  const other = row({ key: 'omp:o', sessionId: 'o', title: 'Cut the release branch', projectPath: '/repo/cli', projectName: 'acme-cli', tags: ['release'] })
  const view = await mount(panel, { host: hostFor(viewOf([pinned, filed, loose, other], [BILLING], [{ name: 'release', color: 'red' }])) })
  await view.select({ label: 'Label' }, 'release')
  assert.deepEqual(keysOf(itemsOf(view)).filter((key) => key.startsWith('s:')), ['s:omp:p', 's:omp:o'], 'a labeled session shows even when not bookmarked')
  assert.ok(view.find({ type: 'Text', text: '🔴 #release' }))
  assert.ok(view.find({ type: 'Text', text: '2 sessions · Red' }))
  await view.type({ label: 'Search sessions' }, 'branch')
  assert.deepEqual(keysOf(itemsOf(view)).filter((key) => key.startsWith('s:')), ['s:omp:o'])
  assert.ok(view.find({ text: '1 of 2 sessions labeled #release' }))
  await view.press({ text: 'All bookmarks' })
  assert.equal(view.valueOf({ label: 'Label' }), '__all')
  assert.equal(view.persisted.plugin.label, null)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('an empty label is made from Bookmarks, then pinned sessions from two projects join it, and it survives a reopen', async () => {
  const pinnedApi = row({ key: 'omp:a', sessionId: 'a', title: 'Tune the queue', pinned: true })
  const worker = labelWorker(viewOf([pinned, pinnedApi, filed], [BILLING]), [])
  const view = await mount(panel, { host: worker.host })
  await view.select({ label: 'Label' }, '__new')
  await view.type({ label: 'New label name' }, '  Release QA ', { replace: true })
  await view.select({ label: 'Color' }, 'blue')
  await view.press({ text: 'Create' })
  assert.deepEqual(requestsOf(worker.host, 'labels.create'), [{ name: 'release-qa', color: 'blue' }], 'spaces and case fold into one name')
  assert.equal(view.persisted.plugin.label, 'release-qa')
  assert.ok(view.find({ label: 'Nothing labeled #release-qa yet' }))
  await view.toggle({ type: 'Checkbox', label: 'Ship dark mode' })
  await view.toggle({ type: 'Checkbox', label: 'Tune the queue' })
  assert.deepEqual(requestsOf(worker.host, 'labels.set'), [
    { name: 'release-qa', key: 'omp:p', member: true },
    { name: 'release-qa', key: 'omp:a', member: true }
  ])
  assert.deepEqual(keysOf(itemsOf(view)), ['pinned', 's:omp:p', 's:omp:a'])
  assert.deepEqual(worker.rows().find((item) => item.key === 'claude:f')?.folderId, BILLING.id, 'no session changes folder')
  const persisted = { plugin: view.persisted.plugin }
  await view.unmount()

  const again = await mount(panel, { host: worker.host, persisted })
  assert.equal(again.valueOf({ label: 'Label' }), 'release-qa', 'the label stays chosen after a restart')
  assert.ok(again.find({ type: 'Text', text: '2 sessions · Blue' }))
  await again.unmount()
})

test('from a session, tick two labels, make one on the spot, and untick one; unpinning keeps them', async () => {
  const worker = labelWorker(viewOf([pinned, filed], [BILLING]), [{ name: 'release', color: 'red' }, { name: 'ui', color: 'purple' }])
  const view = await mount(panel, { host: worker.host })
  await view.selectItem(TREE, 's:omp:p')
  await view.toggle({ type: 'Collapsible', label: 'Labels' })
  await view.toggle({ type: 'Checkbox', label: '🟣 #ui' })
  await view.type({ label: 'New label' }, 'Docs', { submit: true })
  assert.deepEqual(worker.rows().find((item) => item.key === 'omp:p')?.tags, ['release', 'ui', 'docs'])
  assert.ok(view.find({ type: 'Badge', text: '🔴 #release' }), 'its labels show as named, coloured chips')
  await view.toggle({ type: 'Checkbox', label: '🔴 #release' })
  assert.deepEqual(worker.rows().find((item) => item.key === 'omp:p')?.tags, ['ui', 'docs'])
  await view.press({ text: 'Unpin' })
  assert.deepEqual(worker.rows().find((item) => item.key === 'omp:p')?.tags, ['ui', 'docs'], 'unpinning keeps its labels')
  assert.deepEqual(requestsOf(worker.host, 'sessions.resume'), [], 'none of this resumes')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a label is renamed and recoloured, Cancel keeps it, and delete asks first and leaves the sessions', async () => {
  const worker = labelWorker(viewOf([pinned, filed], [BILLING]), [{ name: 'release', color: 'red' }])
  const view = await mount(panel, { host: worker.host, persisted: { plugin: { label: 'release' } } })
  await view.press({ text: 'Rename or recolor' })
  await view.type({ label: 'Label name' }, 'nope', { replace: true })
  await view.press({ text: 'Cancel' })
  assert.deepEqual(requestsOf(worker.host, 'labels.update'), [])
  await view.press({ text: 'Rename or recolor' })
  await view.type({ label: 'Label name' }, 'Ship', { replace: true })
  await view.select({ label: 'Color' }, 'green')
  await view.press({ text: 'Save' })
  assert.deepEqual(requestsOf(worker.host, 'labels.update'), [{ name: 'release', to: 'ship', color: 'green' }])
  assert.equal(view.persisted.plugin.label, 'ship')
  assert.ok(view.find({ type: 'Text', text: '🟢 #ship' }))

  await view.press({ text: 'Delete label' })
  assert.ok(view.find({ text: 'It comes off 1 session. Sessions, pins, folders and other labels stay.' }))
  await view.press({ text: 'Keep it' })
  assert.deepEqual(requestsOf(worker.host, 'labels.delete'), [])
  await view.press({ text: 'Delete label' })
  await view.press({ text: 'Delete label' })
  assert.deepEqual(requestsOf(worker.host, 'labels.delete'), [{ name: 'ship' }])
  assert.equal(view.persisted.plugin.label, null)
  assert.equal(worker.rows().length, 2)
  assert.equal(worker.rows().find((item) => item.key === 'omp:p')?.pinned, true)
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('Cards shows each session once, with its labels, and only the card’s Resume resumes', async () => {
  const host = hostFor(viewOf([pinned, filed, { ...filed, key: 'omp:m', sessionId: 'm', title: 'Many labels', tags: ['release', 'ui'] }], [BILLING], [{ name: 'release', color: 'red' }]), {
    'sessions.resume': { how: 'resumed', terminalId: 'term_2', message: 'Resumed in a new terminal.' },
    'sessions.pin': ({ pinned: next }: { pinned: boolean }) => ({ pinned: next })
  })
  const view = await mount(panel, { host })
  await view.select({ label: 'Show bookmarks as' }, 'cards')
  assert.equal(view.persisted.plugin.layout, 'cards', 'the choice is remembered')
  assert.equal(view.find(TREE), null)
  assert.equal(view.findAll({ text: 'Many labels' }).length, 1, 'a session with two labels is one card')
  assert.ok(view.find({ type: 'Badge', text: '🔴 #release' }))
  assert.ok(view.find({ type: 'Badge', text: '#ui' }), 'a label without a colour reads plain')
  await view.press({ label: 'Pin Fix queue ack' })
  assert.deepEqual(requestsOf(host, 'sessions.pin'), [{ key: 'claude:f', pinned: true }])
  // Cards run Pinned first, then the rest: the second Details is Fix queue ack's.
  const details = view.findAll({ type: 'Button', text: 'Details' })[1]
  assert.ok(details)
  await view.press(details)
  assert.deepEqual(requestsOf(host, 'sessions.resume'), [], 'pin and details never resume')
  assert.equal(view.persisted.plugin.selected, 's:claude:f', 'Details selects the session')
  assert.equal(view.find(ACTIONS), null, 'it opens in its card, not in a column away from it')
  assert.equal(view.valueOf({ label: 'Folder' }), BILLING.id, 'the card shows its folder and labels')
  assert.ok(view.find({ type: 'Button', text: 'Hide details' }))
  const firstResume = view.findAll({ type: 'Button', text: 'Resume' })[0]
  assert.ok(firstResume, 'the first card has a Resume')
  await view.press(firstResume)
  assert.deepEqual(requestsOf(host, 'sessions.resume'), [{ key: 'omp:p' }])
  await view.select({ label: 'Show bookmarks as' }, 'folders')
  assert.equal(view.persisted.plugin.selected, 's:claude:f', 'the selection carries across views')
  assert.equal(view.find(TREE)?.props.selected, 's:claude:f')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a search with no bookmark match offers All, which searches every session at any age', async () => {
  const old = { ...loose, key: 'omp:old', sessionId: 'old', title: 'Queue retention policy', updatedAt: NOW - 40 * DAY }
  const view = await mount(panel, { host: hostFor(viewOf([pinned, filed, loose, old], [BILLING])) })
  await view.type({ label: 'Search sessions' }, 'retention')
  assert.ok(view.find({ label: 'No bookmarks match' }))
  await view.press({ text: 'Search all sessions' })
  assert.equal(view.valueOf({ label: 'Sessions' }), 'all')
  assert.ok(itemOf(view, 's:omp:old'), 'a 40-day-old session is found')
  assert.ok(view.find({ text: '1 match · all time' }))
  await view.press({ label: 'Clear search' })
  assert.ok(view.find({ label: 'Time range' }))
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('a session that cannot simply resume says so, and only a lost transcript is red', async () => {
  const lost = { ...pinned, key: 'codex:x', sessionId: 'x', agent: 'codex', title: 'Prototype the export CLI', filePath: null, health: 'transcript-missing' as const }
  const moved = { ...filed, cwdExists: false, health: 'cwd-gone' as const }
  const view = await mount(panel, { host: hostFor(viewOf([lost, moved], [BILLING])) })
  assert.equal(itemOf(view, 's:codex:x')?.description, 'no transcript')
  assert.equal(itemOf(view, 's:claude:f')?.description, 'folder gone')
  await view.selectItem(TREE, 's:codex:x')
  assert.equal(view.find({ text: 'No transcript left. Resume starts a handoff.' })?.props.tone, 'danger')
  await view.selectItem(TREE, 's:claude:f')
  assert.equal(view.find({ text: /^Its folder is gone\./ })?.props.tone, 'warning')
  await view.unmount()
})

test('an empty Bookmarks tab leads to All, where the time range applies', async () => {
  const host = hostFor(viewOf([loose]), { 'sessions.range': ({ range }: { range: string }) => ({ range }) })
  const view = await mount(panel, { host })
  assert.ok(view.find({ label: 'No bookmarks yet' }))
  await view.press({ text: 'Browse all sessions' })
  assert.equal(view.valueOf({ label: 'Sessions' }), 'all')
  await view.select({ label: 'Time range' }, '24h')
  assert.deepEqual(requestsOf(host, 'sessions.range'), [{ range: '24h' }])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('bookmarks and labels an agent writes elsewhere show without a refresh; the scan cache does not reload', async () => {
  let current = viewOf([loose])
  const host = hostFor(current, { 'sessions.list': () => current })
  const view = await mount(panel, { host })
  const loads = requestsOf(host, 'sessions.list').length
  await storage.set('view.v2', { at: NOW, chunks: 0 })
  await view.settled()
  assert.equal(requestsOf(host, 'sessions.list').length, loads)
  current = viewOf([{ ...loose, pinned: true }])
  await storage.set(PINS_KEY, [loose.key])
  await view.settled()
  assert.deepEqual(keysOf(itemsOf(view)), ['pinned', 's:omp:l'])
  current = viewOf([{ ...loose, pinned: true }], [], [{ name: 'docs' }])
  await storage.set('labels.v1', [{ name: 'docs' }])
  await view.settled()
  assert.ok(JSON.stringify(view.find({ label: 'Label' })?.props.options).includes('#docs'))
  await view.unmount()
})

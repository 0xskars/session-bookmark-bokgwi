import { assert, hostError, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import type { SessionRow } from './protocol'
import * as workerModule from './worker'

const row = (over: Partial<SessionRow> = {}): SessionRow => ({
  key: 'omp:s1',
  agent: 'omp',
  sessionId: 's1',
  title: 'Queue fix',
  firstPrompt: 'Fix the queue ack',
  lastReply: 'All done.',
  cwd: '/tmp/gone',
  cwdExists: false,
  projectPath: '/repo/proj',
  projectName: 'proj',
  branch: 'main',
  filePath: '/tmp/s1.jsonl',
  health: 'cwd-gone',
  interrupted: false,
  createdAt: 1,
  updatedAt: Date.now(),
  messageCount: 12,
  sizeBytes: 1024,
  touched: ['src/queue.ts'],
  touchedCount: 1,
  running: false,
  terminalId: null,
  workspaceId: 'w',
  workspaceName: 'Proj',
  folderId: null,
  folderName: null,
  pinned: false,
  tags: [],
  score: 0,
  opens: 0,
  ...over
})

const workspace = { id: 'w', kind: 'worktree', name: 'Proj', project: 'Proj', projectId: 'p1', path: '/repo/proj', branch: 'main', hostId: 'local' }

function hostFor(storage: Record<string, unknown>, results: Record<string, unknown> = {}) {
  return mockHost({
    storage: { 'view.v2': { at: Date.now(), chunks: 1 }, 'view.v2:0': [row()], ...storage },
    settings: { 'cache.seconds': 3600 },
    results: {
      'workspace.list': { workspaces: [workspace], truncated: false },
      'agent.listSessions': { sessions: [], truncated: false },
      'agents.list': { agents: [] },
      'terminal.focus': { focused: true },
      'terminal.create': { terminalId: 'term_cli' },
      'agent.resume': { terminalId: 'term_orca', started: true },
      'agent.launch': { terminalId: 'term_handoff' },
      ...results
    }
  })
}

async function mounted(host = hostFor({})): Promise<TestWorker> {
  return mountWorker(workerModule, { host })
}

test('the range defaults to 3d and is remembered', async () => {
  const host = hostFor({})
  const worker = await mounted(host)
  assert.equal((await worker.request('sessions.list', { force: false })).range, '3d')
  assert.deepEqual(await worker.request('sessions.range', { range: '24h' }), { range: '24h' })
  assert.equal((await worker.request('sessions.list', { force: false })).range, '24h')
  assert.equal(host.data().storage['range.v1'], '24h')
  await worker.deactivate()
})

test('listing applies pins and tags from storage', async () => {
  const worker = await mounted(hostFor({ 'pins.v1': ['omp:s1'], 'tags.v1': { 'omp:s1': ['backend'] } }))
  const view = await worker.request('sessions.list', { force: false })
  assert.equal(view.rows.length, 1)
  assert.deepEqual([view.rows[0]?.pinned, view.rows[0]?.tags], [true, ['backend']])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('pin, tag and move write storage and come back on the next list', async () => {
  const host = hostFor({})
  const worker = await mounted(host)
  assert.deepEqual(await worker.request('sessions.pin', { key: 'omp:s1', pinned: true }), { pinned: true })
  assert.deepEqual(await worker.request('sessions.tag', { key: 'omp:s1', tag: '#Backend' }), { tags: ['backend'] })
  assert.deepEqual(await worker.request('sessions.move', { key: 'omp:s1', project: { path: '/repo/other', name: 'other' } }), {
    projectPath: '/repo/other',
    projectName: 'other'
  })
  const view = await worker.request('sessions.list', { force: false })
  assert.deepEqual([view.rows[0]?.pinned, view.rows[0]?.tags, view.rows[0]?.projectName], [true, ['backend'], 'other'])
  assert.deepEqual(host.data().storage['pins.v1'], ['omp:s1'])
  assert.deepEqual(host.data().storage['tags.v1'], { 'omp:s1': ['backend'] })
  await worker.deactivate()
})

test('a folder is created, assigned, shown and cleared', async () => {
  const host = hostFor({})
  const worker = await mounted(host)
  const set = await worker.request('sessions.folder.set', { key: 'omp:s1', name: '  Security UI ' })
  assert.equal(set.folder?.name, 'Security UI')
  const view = await worker.request('sessions.list', { force: false })
  assert.deepEqual([view.rows[0]?.folderId, view.rows[0]?.folderName, view.folders.length], [set.folder?.id, 'Security UI', 1])
  assert.deepEqual(host.data().storage['folder-assignments.v1'], { 'omp:s1': set.folder?.id })
  assert.equal((host.data().storage['folders.v1'] as { name: string }[])[0]?.name, 'Security UI')
  await worker.request('sessions.move', { key: 'omp:s1', project: { path: '/repo/other', name: 'other' } })
  assert.deepEqual(host.data().storage['folder-assignments.v1'], {})
  assert.deepEqual(host.data().storage['folders.v1'], [], 'a folder with no sessions left is dropped')
  assert.deepEqual(await worker.request('sessions.folder.set', { key: 'omp:s1', name: null }), { folder: null })
  assert.deepEqual(host.data().storage['folder-assignments.v1'], {})
  await worker.deactivate()
})

test('renaming a folder moves its sessions and merges a collision; delete unfiles them', async () => {
  const host = hostFor({ 'view.v2:0': [row({ key: 'omp:s1' }), row({ key: 'omp:s2' })] })
  const worker = await mounted(host)
  const security = await worker.request('sessions.folder.set', { key: 'omp:s1', name: 'Security' })
  const ux = await worker.request('sessions.folder.set', { key: 'omp:s2', name: 'UX' })
  const merged = await worker.request('sessions.folder.rename', { id: ux.folder?.id ?? '', name: 'security' })
  assert.equal(merged.folders.length, 1)
  assert.deepEqual(host.data().storage['folder-assignments.v1'], {
    'omp:s1': security.folder?.id,
    'omp:s2': security.folder?.id
  })
  const renamed = await worker.request('sessions.folder.rename', { id: security.folder?.id ?? '', name: 'Backend' })
  assert.equal(renamed.folders[0]?.name, 'Backend')
  assert.notEqual(renamed.folders[0]?.id, security.folder?.id)
  const view = await worker.request('sessions.list', { force: false })
  assert.deepEqual(view.rows.map((item) => item.folderName), ['Backend', 'Backend'])
  await worker.request('sessions.folder.delete', { id: renamed.folders[0]?.id ?? '' })
  assert.deepEqual(host.data().storage['folders.v1'], [])
  assert.deepEqual(host.data().storage['folder-assignments.v1'], {})
  await worker.deactivate()
})

test('an empty folder left by an earlier version survives its own rename, and delete removes it', async () => {
  const empty = { id: '/repo/api::drafts', projectPath: '/repo/api', name: 'Drafts' }
  const host = hostFor({ 'view.v2:0': [row({ key: 'omp:s1' })], 'folders.v1': [empty], 'folder-assignments.v1': {} })
  const worker = await mounted(host)
  const listed = await worker.request('sessions.list', { force: false })
  assert.deepEqual(listed.folders, [empty])
  const renamed = await worker.request('sessions.folder.rename', { id: empty.id, name: 'Ideas' })
  assert.deepEqual(renamed.folders.map((folder) => folder.name), ['Ideas'])
  assert.deepEqual((host.data().storage['folders.v1'] as { name: string }[]).map((folder) => folder.name), ['Ideas'])
  await worker.request('sessions.folder.delete', { id: renamed.folders[0]?.id ?? '' })
  assert.deepEqual(host.data().storage['folders.v1'], [])
  await worker.deactivate()
})

test('a running session is focused and counts as used', async () => {
  const host = hostFor({ 'view.v2:0': [row({ terminalId: 'term_live' })] })
  const worker = await mounted(host)
  const result = await worker.request('sessions.resume', { key: 'omp:s1' })
  assert.deepEqual([result.how, result.terminalId], ['focused', 'term_live'])
  assert.deepEqual(host.callsOf('terminal.focus'), [{ terminalId: 'term_live' }])
  assert.equal((host.data().storage['usage.v1'] as Record<string, { opens: number }>)['omp:s1']?.opens, 1)
  await worker.deactivate()
})

test('auto resume tries Orca, then the CLI, then a handoff', async () => {
  const orca = await mounted(hostFor({}))
  assert.equal((await orca.request('sessions.resume', { key: 'omp:s1' })).how, 'resumed')
  await orca.deactivate()

  const cliHost = hostFor({}, { 'agent.resume': () => { throw hostError('action_failed', 'No conversation found') } })
  const cli = await mounted(cliHost)
  const cliResult = await cli.request('sessions.resume', { key: 'omp:s1' })
  assert.deepEqual([cliResult.how, cliResult.terminalId], ['cli', 'term_cli'])
  assert.match(String(cliHost.callsOf('terminal.create')[0] && (cliHost.callsOf('terminal.create')[0] as { command: string }).command), /omp --resume .* --cwd '\/repo\/proj'/)
  await cli.deactivate()

  const handoffHost = hostFor(
    { 'view.v2:0': [row({ agent: 'claude', key: 'claude:s1', cwd: '/tmp/gone', cwdExists: false })] },
    { 'agent.resume': () => { throw hostError('action_failed', 'No conversation found') } }
  )
  const handoff = await mounted(handoffHost)
  const handoffResult = await handoff.request('sessions.resume', { key: 'claude:s1' })
  assert.deepEqual([handoffResult.how, handoffResult.terminalId], ['handoff', 'term_handoff'])
  assert.match(String((handoffHost.callsOf('agent.launch')[0] as { prompt: string }).prompt), /Continue the work from an earlier agent session/)
  await handoff.deactivate()
})

test('mode cli refuses to pretend a handoff is a resume', async () => {
  const host = hostFor(
    { 'view.v2:0': [row({ agent: 'claude', key: 'claude:s1' })] },
    { 'agent.resume': () => { throw hostError('action_failed', 'No conversation found') } }
  )
  const worker = await mounted(host)
  await assert.rejects(worker.request('sessions.resume', { key: 'claude:s1', mode: 'cli' }), /Could not start the CLI/)
  assert.deepEqual(host.callsOf('agent.launch'), [])
  await worker.deactivate()
})

test('bad keys are refused without touching storage', async () => {
  const host = hostFor({})
  const worker = await mounted(host)
  for (const [name, input] of [
    ['sessions.pin', { key: 'missing', pinned: true }],
    ['sessions.tag', { key: 'omp:s1', tag: '###' }],
    ['sessions.move', { key: 'omp:s1', project: { path: '', name: '' } }],
    ['sessions.resume', { key: 'missing' }]
  ] as const) {
    await assert.rejects(worker.request(name, input), (error: unknown) => error instanceof Error && 'code' in error && error.code === 'invalid_params')
  }
  await worker.deactivate()
})

const API = { projectPath: '/repo/api', projectName: 'api' }
const WEB = { projectPath: '/repo/web', projectName: 'web' }
const labelled = () => [
  row({ key: 'omp:a', sessionId: 'a', ...API }),
  row({ key: 'omp:b', sessionId: 'b', ...WEB }),
  row({ key: 'omp:c', sessionId: 'c', ...WEB })
]

function labelsIn(view: { labels: { name: string; count: number; color?: string }[] }) {
  return view.labels.map((label) => `${label.name}:${label.count}${label.color ? `:${label.color}` : ''}`)
}

test('a label exists with no sessions, ignores case and spaces, and survives a restart', async () => {
  const host = hostFor({ 'view.v2:0': labelled() })
  const worker = await mounted(host)
  const made = await worker.request('labels.create', { name: '  Release   QA ', color: 'blue' })
  assert.deepEqual(made.label, { name: 'release-qa', color: 'blue', count: 0 })
  await worker.request('labels.create', { name: 'release qa' })
  assert.deepEqual(labelsIn(await worker.request('sessions.list', { force: false })), ['release-qa:0:blue'])
  await worker.deactivate()

  const again = await mountWorker(workerModule, { host })
  assert.deepEqual(labelsIn(await again.request('sessions.list', { force: false })), ['release-qa:0:blue'])
  await again.deactivate()
})

test('a session carries several labels and a label gathers pinned sessions across projects', async () => {
  const host = hostFor({ 'view.v2:0': labelled() })
  const worker = await mounted(host)
  await worker.request('sessions.pin', { key: 'omp:a', pinned: true })
  await worker.request('sessions.pin', { key: 'omp:b', pinned: true })
  await worker.request('labels.set', { name: 'release', key: 'omp:a', member: true })
  await worker.request('labels.set', { name: 'release', key: 'omp:b', member: true })
  const both = await worker.request('labels.set', { name: 'ui', key: 'omp:a', member: true })
  assert.deepEqual(both.labels, ['release', 'ui'])
  const view = await worker.request('sessions.list', { force: false })
  assert.deepEqual(labelsIn(view), ['release:2', 'ui:1'])
  assert.deepEqual(view.rows.find((item) => item.key === 'omp:a')?.tags, ['release', 'ui'])

  await worker.request('sessions.pin', { key: 'omp:a', pinned: false })
  const unpinned = await worker.request('sessions.list', { force: false })
  assert.deepEqual(unpinned.rows.find((item) => item.key === 'omp:a')?.tags, ['release', 'ui'], 'unpinning keeps its labels')

  const off = await worker.request('labels.set', { name: 'release', key: 'omp:a', member: false })
  assert.deepEqual(off.labels, ['ui'])
  assert.deepEqual(labelsIn(await worker.request('sessions.list', { force: false })), ['release:1', 'ui:1'])
  await worker.deactivate()
})

test('renaming a label moves it on every session and keeps its colour; a name in use merges', async () => {
  const host = hostFor({
    'view.v2:0': labelled(),
    'tags.v1': { 'omp:a': ['release', 'ui'], 'omp:b': ['release'], 'omp:c': ['ui'] },
    'labels.v1': [{ name: 'release', color: 'green' }, { name: 'ui', color: 'purple' }]
  })
  const worker = await mounted(host)
  const renamed = await worker.request('labels.update', { name: 'release', to: 'Ship' })
  assert.deepEqual(renamed.label, { name: 'ship', color: 'green', count: 2 })
  const merged = await worker.request('labels.update', { name: 'ship', to: 'ui' })
  assert.deepEqual(merged.label, { name: 'ui', color: 'purple', count: 3 })
  assert.deepEqual(host.data().storage['tags.v1'], { 'omp:a': ['ui'], 'omp:b': ['ui'], 'omp:c': ['ui'] })
  const reset = await worker.request('labels.update', { name: 'ui', color: null })
  assert.deepEqual(reset.label, { name: 'ui', count: 3 })
  await worker.deactivate()
})

test('deleting a label leaves sessions, pins, folders and other labels alone', async () => {
  const host = hostFor({
    'view.v2:0': labelled(),
    'pins.v1': ['omp:a'],
    'tags.v1': { 'omp:a': ['release', 'ui'], 'omp:b': ['release'] },
    'labels.v1': [{ name: 'release', color: 'red' }]
  })
  const worker = await mounted(host)
  const folder = await worker.request('sessions.folder.set', { key: 'omp:b', name: 'Billing' })
  const removed = await worker.request('labels.delete', { name: 'Release' })
  assert.equal(removed.removed, 2)
  const view = await worker.request('sessions.list', { force: false })
  assert.deepEqual(labelsIn(view), ['ui:1'])
  assert.equal(view.rows.length, 3)
  assert.deepEqual(host.data().storage['pins.v1'], ['omp:a'])
  assert.equal(view.rows.find((item) => item.key === 'omp:b')?.folderId, folder.folder?.id)
  await worker.deactivate()
})

test('older tags read as labels, written in any case, and a session holds at most eight', async () => {
  const host = hostFor({ 'view.v2:0': labelled(), 'tags.v1': { 'omp:a': ['CI', 'ci', 'Back End'] } })
  const worker = await mounted(host)
  const view = await worker.request('sessions.list', { force: false })
  assert.deepEqual(view.rows.find((item) => item.key === 'omp:a')?.tags, ['ci', 'back-end'])
  assert.deepEqual(labelsIn(view), ['back-end:1', 'ci:1'])
  for (const name of ['l1', 'l2', 'l3', 'l4', 'l5', 'l6']) await worker.request('labels.set', { name, key: 'omp:a', member: true })
  await assert.rejects(worker.request('labels.set', { name: 'l7', key: 'omp:a', member: true }), /at most 8 labels/)
  await worker.deactivate()
})

test('a folder keeps its colour through a rename and a restart; same-named folders in two projects are apart', async () => {
  const host = hostFor({ 'view.v2:0': labelled(), 'folders.v1': [{ id: '/repo/old::misc', projectPath: '/repo/old', name: 'Misc' }] })
  const worker = await mounted(host)
  const api = await worker.request('sessions.folder.set', { key: 'omp:a', name: 'Billing', color: 'orange' })
  const web = await worker.request('sessions.folder.set', { key: 'omp:b', name: 'Billing' })
  assert.notEqual(api.folder?.id, web.folder?.id)
  assert.equal(api.folder?.color, 'orange')
  assert.equal(web.folder?.color, undefined, 'a folder starts neutral')
  await worker.request('sessions.folder.color', { id: web.folder?.id ?? '', color: 'blue' })
  const renamed = await worker.request('sessions.folder.rename', { id: api.folder?.id ?? '', name: 'Payments' })
  assert.equal(renamed.folders.find((folder) => folder.name === 'Payments')?.color, 'orange')
  await worker.deactivate()

  const again = await mountWorker(workerModule, { host })
  const view = await again.request('sessions.list', { force: false })
  assert.deepEqual(
    view.folders.map((folder) => `${folder.projectPath}:${folder.name}:${folder.color ?? 'default'}`),
    ['/repo/api:Payments:orange', '/repo/web:Billing:blue']
  )
  await again.request('sessions.folder.color', { id: web.folder?.id ?? '', color: null })
  assert.equal((await again.request('sessions.list', { force: false })).folders.find((folder) => folder.projectPath === '/repo/web')?.color, undefined)
  await again.deactivate()
})

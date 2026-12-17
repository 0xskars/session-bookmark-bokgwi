import { assert, test } from 'orca/testing'
import {
  attribute,
  cliResume,
  decorateAll,
  folderFor,
  groupRows,
  handoffPrompt,
  mergeOrca,
  normalizeTag,
  normalizeFolderName,
  parseFolders,
  parseOverrides,
  parsePins,
  parseRange,
  parseTags,
  parseUsage,
  relativeAge,
  scoreOf,
  suggestFolder,
  tabRows,
  toggleTag,
  usedFolders,
  withinRange,
  workspaceForPath,
  type Prefs
} from './model'
import type { SessionRow } from './protocol'

const row = (over: Partial<SessionRow> = {}): SessionRow => ({
  key: 'omp:s1',
  agent: 'omp',
  sessionId: 's1',
  title: 'Fix the queue',
  firstPrompt: 'Fix the queue ack',
  lastReply: 'Done.',
  cwd: '/repo/a',
  cwdExists: true,
  projectPath: '/repo/a',
  projectName: 'a',
  branch: 'main',
  filePath: '/tmp/s1.jsonl',
  health: 'ok',
  interrupted: false,
  createdAt: 1,
  updatedAt: 2,
  messageCount: 12,
  sizeBytes: 1024,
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
})

const prefs = (over: Partial<Prefs> = {}): Prefs => ({ pins: [], tags: {}, usage: {}, overrides: {}, folders: [], folderAssignments: {}, now: 1_000_000, ...over })

const rootOf = (path: string): string | null =>
  path.startsWith('/repo/a') ? '/repo/a' : path.startsWith('/repo/b') ? '/repo/b' : null

test('preferences parse their stored shapes and drop nonsense', () => {
  assert.deepEqual(parsePins(['a', 1, 'b']), ['a', 'b'])
  assert.deepEqual(parseTags({ a: ['x', 'x', 2] }), { a: ['x', 'x'] })
  assert.deepEqual(parseUsage({ a: { opens: 2.8, lastOpenedAt: 10 }, b: { opens: -1 } }), { a: { opens: 2, lastOpenedAt: 10 } })
  assert.deepEqual(parseOverrides({ k: { path: '/repo', name: 'Repo' }, bad: { path: '' } }), { k: { path: '/repo', name: 'Repo' } })
})

test('tags normalize, toggle and stop at the limit', () => {
  assert.equal(normalizeTag(' #Backend  Fix! '), 'backend-fix')
  assert.equal(normalizeTag('###'), null)
  assert.deepEqual(toggleTag(['a'], '#B'), ['a', 'b'])
  assert.deepEqual(toggleTag(['a', 'b'], 'a'), ['b'])
  assert.deepEqual(toggleTag(Array.from({ length: 8 }, (_, i) => `t${i}`), 'new'), Array.from({ length: 8 }, (_, i) => `t${i}`))
})

test('frecency decays and running nudges', () => {
  const usage = { k: { opens: 4, lastOpenedAt: 1_000_000 } }
  const fresh = scoreOf(usage, 'k', 1_000_000, false)
  const month = scoreOf(usage, 'k', 1_000_000 + 30 * 86_400_000, false)
  assert.equal(fresh, 4)
  assert.ok(month < fresh)
  assert.ok(scoreOf({}, 'k', 1, true) > 0)
})

test('decorations apply pins, tags, overrides and score', () => {
  const [a] = decorateAll([row({ tags: [] })], prefs({ pins: ['omp:s1'], tags: { 'omp:s1': ['backend'] }, overrides: { 'omp:s1': { path: '/repo/b', name: 'b' } } }))
  assert.equal(a?.pinned, true)
  assert.deepEqual(a?.tags, ['backend'])
  assert.deepEqual([a?.projectPath, a?.projectName], ['/repo/b', 'b'])
})

test('the range hides old rows but never hides a pin', () => {
  const now = 10 * 86_400_000
  const fresh = row({ key: 'fresh', updatedAt: now - 86_400_000 })
  const old = row({ key: 'old', updatedAt: now - 4 * 86_400_000 })
  const pinnedOld = row({ key: 'pin', pinned: true, updatedAt: now - 10 * 86_400_000 })
  const groups = groupRows([fresh, old, pinnedOld], 'all', '', '3d', now)
  assert.deepEqual(groups.flatMap((group) => group.rows.map((r) => r.key)).sort(), ['fresh', 'pin'])
  assert.deepEqual(
    [tabRows([fresh, old, pinnedOld], 'all', '', '3d', now).length, tabRows([fresh, old, pinnedOld], 'all', '', 'all', now).length],
    [2, 3]
  )
  assert.equal(parseRange(undefined), '3d')
  assert.equal(parseRange('5d'), '5d')
  assert.equal(withinRange(pinnedOld, '24h', now), true)
  assert.equal(withinRange(old, '24h', now), false)
})

test('folders normalize, decorate and nest under their project', () => {
  const folders = parseFolders([
    { projectPath: '/repo/a', name: '  Security UI ' },
    { projectPath: '/repo/a', name: 'security ui' },
    { projectPath: '', name: 'bad' }
  ])
  assert.deepEqual(folders.map((folder) => folder.name), ['Security UI'])
  assert.equal(normalizeFolderName('  Marketing  '), 'Marketing')
  assert.equal(folderFor(folders, '/repo/a', 'security UI')?.name, 'Security UI')
  assert.equal(suggestFolder(row({ touched: ['src/security-ui.tsx'] })), 'security-ui')
  const assigned = decorateAll([row({ key: 'a' })], prefs({ folders, folderAssignments: { a: folders[0]?.id ?? '' } }))[0]
  assert.deepEqual([assigned?.folderId, assigned?.folderName], [folders[0]?.id, 'Security UI'])
  const project = groupRows(
    [row({ key: 'a', folderId: folders[0]?.id ?? null, folderName: 'Security UI' }), row({ key: 'b' })],
    'all',
    '',
    'all'
  ).find((group) => group.kind === 'project')
  assert.deepEqual(project?.children?.map((child) => [child.title, child.rows.length]), [['Security UI', 1], ['Unfiled', 1]])
  const empty = { id: '/repo/a::empty', projectPath: '/repo/a', name: 'Empty' }
  assert.deepEqual(usedFolders([...folders, empty], { a: folders[0]?.id ?? '' }), folders)
})

test('bookmarks are pinned and foldered rows; attention never becomes a group', () => {
  const rows = [
    row({ key: 'p', pinned: true }),
    row({ key: 'bad', title: 'Gone', health: 'cwd-gone', agent: 'claude' }),
    row({ key: 'a1', projectName: 'a', folderId: 'f1', folderName: 'Security' }),
    row({ key: 'a2', projectName: 'a' }),
    row({ key: 'u', projectName: null })
  ]
  const all = groupRows(rows, 'all', '', 'all')
  assert.deepEqual(all.map((g) => g.id), ['pinned', 'project:/repo/a', 'unsorted'])
  assert.deepEqual(all.flatMap((g) => g.rows.map((r) => r.key)), ['p', 'bad', 'a1', 'a2', 'u'])
  const bookmarks = groupRows(rows, 'bookmarks', '')
  assert.deepEqual(bookmarks.map((g) => g.id), ['pinned', 'project:/repo/a'])
  assert.deepEqual(
    bookmarks.flatMap((group) => [group.id, ...(group.children ?? []).map((child) => child.id)]),
    ['pinned', 'project:/repo/a', 'folder:f1']
  )
  assert.deepEqual(groupRows(rows, 'frequent', ''), [])
})

test('a search stays inside its tab, and All searches past the time range', () => {
  const now = 10 * 86_400_000
  const rows = [
    row({ key: 'mark', title: 'Queue ack', pinned: true, updatedAt: now }),
    row({ key: 'old', title: 'Queue retry', updatedAt: now - 9 * 86_400_000 })
  ]
  assert.deepEqual(tabRows(rows, 'bookmarks', 'queue', '24h', now).map((r) => r.key), ['mark'])
  assert.deepEqual(tabRows(rows, 'all', 'queue', '24h', now).map((r) => r.key), ['mark', 'old'])
  assert.deepEqual(tabRows(rows, 'all', '', '24h', now).map((r) => r.key), ['mark'])
  assert.deepEqual(tabRows(rows, 'bookmarks', 'retry', '24h', now), [])
})

test('frequent requires a real open, not just a live session', () => {
  const now = Date.now()
  const live = row({ key: 'live', running: true, score: 1, opens: 0, updatedAt: now })
  const seen = row({ key: 'seen', running: false, score: 2, opens: 2, updatedAt: now })
  assert.deepEqual(
    groupRows([live, seen], 'frequent', '', '3d', now).flatMap((group) => group.rows.map((item) => item.key)),
    ['seen']
  )
  assert.equal(tabRows([live, seen], 'frequent', '', '3d', now).length, 1)
})

test('attribution trusts a strong file majority, else the cwd git root', () => {
  const strong = attribute('/repo/a/src', [
    { path: '/repo/a/src/x.ts', weight: 5 },
    { path: '/repo/b/y.ts', weight: 5 },
    { path: '/repo/b/z.ts', weight: 5 }
  ], rootOf, () => false)
  assert.deepEqual([strong.path, strong.corrected], ['/repo/b', true])
  assert.deepEqual(strong.files, ['y.ts', 'z.ts'])

  const weak = attribute('/repo/a/src', [{ path: '/repo/b/y.ts', weight: 1 }], rootOf, () => false)
  assert.deepEqual([weak.path, weak.corrected], ['/repo/a', false])

  const noCwd = attribute(null, [{ path: '/repo/b/y.ts', weight: 1 }], rootOf, () => false)
  assert.equal(noCwd.path, '/repo/b')
})

test('the CLI command quotes paths and refuses Claude without its cwd', () => {
  const omp = cliResume(row({ cwd: '/tmp/gone', cwdExists: false, projectPath: "/repo/it's here", filePath: "/tmp/a'b.jsonl" }), '/repo/a')
  assert.equal(omp, "omp --resume '/tmp/a'\\''b.jsonl' --cwd '/repo/it'\\''s here'")
  const claude = cliResume(row({ agent: 'claude', cwd: '/tmp/gone', cwdExists: false }), '/repo/a')
  assert.equal(claude, null)
  const good = cliResume(row({ agent: 'claude', cwd: '/repo/a', cwdExists: true, sessionId: 'abc' }), null)
  assert.equal(good, "cd '/repo/a' && claude --resume 'abc'")
})

test('a handoff prompt carries the title, first request and files', () => {
  const prompt = handoffPrompt(row({ touched: ['src/a.ts', 'src/b.ts'], lastReply: 'Everything is ready.' }))
  assert.match(prompt, /Fix the queue/)
  assert.match(prompt, /Fix the queue ack/)
  assert.match(prompt, /src\/a\.ts/)
  assert.match(prompt, /Everything is ready\./)
})

test('workspaces match the deepest path', () => {
  const workspaces = [
    { id: 'root', name: 'root', path: '/repo', branch: null, hostId: 'local', project: null },
    { id: 'deep', name: 'deep', path: '/repo/proj', branch: 'main', hostId: 'local', project: 'Proj' }
  ]
  assert.equal(workspaceForPath('/repo/proj/src', workspaces)?.id, 'deep')
  assert.equal(workspaceForPath('/other', workspaces), null)
})

test('Orca history adds journal-only rows and live terminals', () => {
  const merged = mergeOrca(
    [row()],
    [
      { sessionId: 's1', agent: 'omp', title: 'Known', workspaceId: 'w', branch: 'dev', createdAt: 1, updatedAt: 3, messageCount: 20, running: true },
      { sessionId: 'j1', agent: 'claude', title: 'Journal', workspaceId: 'w', branch: null, createdAt: 2, updatedAt: 4, messageCount: 3, running: false }
    ],
    [{ id: 'w', name: 'Proj', path: '/repo/proj', branch: 'main', hostId: 'local', project: 'Proj' }],
    [{ sessionId: 's1', terminalId: 'term_1', workspaceId: 'w', agent: 'omp', title: 'Known', running: true }]
  )
  assert.equal(merged.length, 2)
  const known = merged.find((r) => r.key === 'omp:s1')
  assert.deepEqual([known?.running, known?.terminalId, known?.messageCount], [true, 'term_1', 20])
  const journal = merged.find((r) => r.key === 'claude:j1')
  assert.deepEqual([journal?.health, journal?.workspaceName, journal?.projectName], ['journal-only', 'Proj', 'Proj'])
})

test('ages read in short units', () => {
  const now = 1_000_000_000
  assert.equal(relativeAge(now, now - 10_000), 'now')
  assert.equal(relativeAge(now, now - 300_000), '5m')
  assert.equal(relativeAge(now, now - 7_200_000), '2h')
  assert.equal(relativeAge(now, now - 3 * 86_400_000), '3d')
})

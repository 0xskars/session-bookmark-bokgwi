import { assert, test } from 'orca/testing'
import { parseClaude, parseCodex, parseOmp } from './scan'

test('OMP header, first prompt, touched files and an interrupted last tool call', () => {
  const head = [
    JSON.stringify({ type: 'title', title: 'Queue fix' }),
    JSON.stringify({ type: 'session', id: '01a2', cwd: '/repo/proj', timestamp: '2026-12-01T10:00:00.000Z', title: 'Queue fix' }),
    JSON.stringify({ type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'Fix the queue ack' }] } }),
    JSON.stringify({ type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', name: 'edit', arguments: { path: '/repo/proj/src/queue.ts' } }] } }),
    JSON.stringify({ type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', name: 'read', arguments: { path: '/repo/proj/src/other.ts:10-20' } }] } })
  ].join('\n')
  const parsed = parseOmp(head, '', '/tmp/session.jsonl')
  assert.deepEqual([parsed.sessionId, parsed.cwd, parsed.title], ['01a2', '/repo/proj', 'Queue fix'])
  assert.equal(parsed.firstPrompt, 'Fix the queue ack')
  assert.equal(parsed.interrupted, true)
  assert.deepEqual(parsed.touches, [
    { path: '/repo/proj/src/queue.ts', weight: 5 },
    { path: '/repo/proj/src/other.ts', weight: 1 }
  ])
  assert.ok(parsed.createdAt > 0)
})

test('OMP a finished answer after a tool call is not interrupted', () => {
  const tail = [
    JSON.stringify({ type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'go' }] } }),
    JSON.stringify({ type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', name: 'read', arguments: { path: '/repo/a.ts' } }] } }),
    JSON.stringify({ type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'All done.' }] } })
  ].join('\n')
  const parsed = parseOmp('', tail, '/tmp/session.jsonl')
  assert.equal(parsed.interrupted, false)
  assert.equal(parsed.lastReply, 'All done.')
})

test('Claude cwd, ai-title, prompt and tool paths', () => {
  const head = [
    JSON.stringify({ type: 'ai-title', aiTitle: 'Safety brief', sessionId: 'abc' }),
    JSON.stringify({ type: 'user', cwd: '/repo/safety', isSidechain: false, message: { content: 'Check the queue' }, timestamp: '2026-12-02T10:00:00.000Z' }),
    JSON.stringify({ type: 'assistant', cwd: '/repo/safety', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: '/repo/safety/backend/safety.js' } }] } })
  ].join('\n')
  const parsed = parseClaude(head, '', '/tmp/abc.jsonl')
  assert.deepEqual([parsed.sessionId, parsed.cwd, parsed.title, parsed.firstPrompt], ['abc', '/repo/safety', 'Safety brief', 'Check the queue'])
  assert.deepEqual(parsed.touches, [{ path: '/repo/safety/backend/safety.js', weight: 5 }])
  assert.equal(parsed.interrupted, true)
})

test('Codex session_meta and apply_patch paths', () => {
  const head = [
    JSON.stringify({ type: 'session_meta', payload: { id: 'codex-1', cwd: '/repo/codex', timestamp: '2026-12-03T10:00:00.000Z' } }),
    JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'text', text: 'Add the endpoint' }] } }),
    JSON.stringify({ type: 'response_item', payload: { type: 'function_call', name: 'apply_patch', arguments: '*** Begin Patch\n*** Update File: /repo/codex/src/a.ts\n*** End Patch' } })
  ].join('\n')
  const parsed = parseCodex(head, '/tmp/rollout-codex-1.jsonl')
  assert.deepEqual([parsed.sessionId, parsed.cwd, parsed.firstPrompt], ['codex-1', '/repo/codex', 'Add the endpoint'])
  assert.deepEqual(parsed.touches, [{ path: '/repo/codex/src/a.ts', weight: 5 }])
})

import { describe, it, expect } from 'vitest'
import { buildTools, installWebMcp, fit, MAX_OUTPUT } from './webmcp.js'

const EXPECTED = ['read_page_text', 'find_text', 'list_tables', 'read_table', 'replace_text', 'run_plan', 'undo_last_edit']
const READS = ['read_page_text', 'find_text', 'list_tables', 'read_table']

/** 가짜 document.modelContext. 방식: 'handle'(unregister 있는 반환값) | 'unregisterTool' | 'none'(해제 수단 없음) */
function fakeDoc({ mode = 'none', failOn = null, throwingAfter = null } = {}) {
  const live = new Map()
  const calls = { register: [], unregisterTool: [], handleUnregister: [], aborted: [] }
  const mc = {
    registerTool(tool, opts) {
      calls.register.push(tool.name)
      if (failOn === tool.name) throw new Error('boom ' + tool.name)
      live.set(tool.name, tool)
      opts?.signal?.addEventListener('abort', () => calls.aborted.push(tool.name))
      if (mode === 'handle') return { unregister() { calls.handleUnregister.push(tool.name); live.delete(tool.name) } }
      return undefined
    },
  }
  if (mode === 'unregisterTool') mc.unregisterTool = (n) => { calls.unregisterTool.push(n); live.delete(n) }
  return { doc: { modelContext: mc }, live, calls }
}

const okAgent = (impl = {}) => ({
  callTool: async (name, args) => (impl.callTool ? impl.callTool(name, args) : { ok: true, result: { name, args } }),
  undo: async () => (impl.undo ? impl.undo() : { ok: true, result: { done: true } }),
})
const text = (r) => r.content[0].text
const json = (r) => JSON.parse(text(r))

describe('등록', () => {
  it('일반 모드: 7개, 정확한 이름, 한 묶음으로 등록', async () => {
    const f = fakeDoc()
    const r = await installWebMcp({ doc: f.doc, getAgent: () => okAgent() })
    expect(r.registered).toEqual(EXPECTED)
    expect([...f.live.keys()]).toEqual(EXPECTED)
    expect(f.live.size).toBeLessThanOrEqual(8)
    expect(f.live.has('save_to_clipboard_share')).toBe(false)
  })
  it('embed(requestSave 있음): 저장 도구가 더해져 8개 이하이고 consequentialHint', async () => {
    const f = fakeDoc()
    const r = await installWebMcp({ doc: f.doc, getAgent: () => okAgent(), requestSave: () => true })
    expect(r.registered).toEqual([...EXPECTED, 'save_to_clipboard_share'])
    expect(r.registered.length).toBeLessThanOrEqual(8)
    expect(f.live.get('save_to_clipboard_share').annotations).toEqual({ readOnlyHint: false, consequentialHint: true })
  })
  it('읽기 도구는 readOnlyHint + untrustedContentHint, 쓰기 도구는 readOnlyHint:false 이며 consequentialHint 없음', () => {
    const tools = buildTools({ agent: () => okAgent(), requestSave: () => true })
    for (const t of tools) {
      if (READS.includes(t.name)) expect(t.annotations).toEqual({ readOnlyHint: true, untrustedContentHint: true })
      else if (t.name !== 'save_to_clipboard_share') expect(t.annotations).toEqual({ readOnlyHint: false })
    }
  })
  it('Chrome 한도: 이름 ≤30, 설명 ≤500, 매개변수 설명 ≤150, execute 함수, 스키마 객체', () => {
    for (const t of buildTools({ agent: () => okAgent(), requestSave: () => true })) {
      expect(t.name.length).toBeLessThanOrEqual(30)
      expect(t.description.length).toBeLessThanOrEqual(500)
      expect(t.inputSchema.type).toBe('object')
      expect(typeof t.execute).toBe('function')
      const walk = (n) => {
        if (!n || typeof n !== 'object') return
        if (typeof n.description === 'string') expect(n.description.length).toBeLessThanOrEqual(150)
        for (const v of Object.values(n)) walk(v)
      }
      for (const p of Object.values(t.inputSchema.properties)) walk(p)
    }
  })
  it('노출하지 않는 도구: 삭제·내보내기·문서 교체 이름이 없다', () => {
    const names = buildTools({ agent: () => okAgent(), requestSave: () => true }).map((t) => t.name).join(' ')
    expect(names).not.toMatch(/delete|export|load|create|picture/)
  })
})

describe('지원하지 않는 브라우저', () => {
  it('modelContext 없음 / registerTool 없음 / document 없음: 던지지 않고 등록 0', async () => {
    for (const doc of [{}, { modelContext: {} }, { modelContext: { registerTool: 1 } }, undefined, null]) {
      const r = await installWebMcp({ doc, win: {}, getAgent: () => okAgent() })
      expect(r.registered).toEqual([])
      expect(() => r.dispose()).not.toThrow()
    }
  })
  it('modelContext 접근이 던져도 조용하다', async () => {
    const doc = { get modelContext() { throw new Error('nope') } }
    await expect(installWebMcp({ doc, win: {} })).resolves.toMatchObject({ registered: [] })
  })
})

describe('묶음 롤백', () => {
  it('handle.unregister 가 있으면 그것으로 되돌린다', async () => {
    const f = fakeDoc({ mode: 'handle', failOn: 'run_plan' })
    const r = await installWebMcp({ doc: f.doc, getAgent: () => okAgent() })
    expect(r.registered).toEqual([])
    expect(r.error).toMatch(/run_plan/)
    expect(f.live.size).toBe(0)
    expect(f.calls.handleUnregister.sort()).toEqual(['find_text', 'list_tables', 'read_page_text', 'read_table', 'replace_text'])
  })
  it('unregisterTool 이 있으면 그것으로 되돌린다', async () => {
    const f = fakeDoc({ mode: 'unregisterTool', failOn: 'undo_last_edit' })
    const r = await installWebMcp({ doc: f.doc, getAgent: () => okAgent() })
    expect(r.registered).toEqual([])
    expect(f.live.size).toBe(0)
    expect(f.calls.unregisterTool).toHaveLength(7) // 실패한 도구 이름도 안전하게 해제를 시도한다(없으면 무시)
  })
  it('해제 수단이 없으면 AbortSignal 만 보낸다(부분 등록이 남을 수 있음: 파일 머리말에 기록), 던지지 않는다', async () => {
    const f = fakeDoc({ mode: 'none', failOn: 'read_table' })
    const r = await installWebMcp({ doc: f.doc, getAgent: () => okAgent() })
    expect(r.registered).toEqual([])
    expect(f.calls.aborted.sort()).toEqual(['find_text', 'list_tables', 'read_page_text'])
  })
  it('dispose 는 등록한 것을 모두 해제한다', async () => {
    const f = fakeDoc({ mode: 'unregisterTool' })
    const r = await installWebMcp({ doc: f.doc, getAgent: () => okAgent() })
    r.dispose()
    expect(f.live.size).toBe(0)
  })
})

describe('출력 1500자 한도', () => {
  const big = 'ㄱ'.repeat(5000)
  it('read_page_text 는 글을 잘라 nextOffset 으로 이어 읽게 한다', async () => {
    const t = buildTools({ agent: () => okAgent({ callTool: () => ({ ok: true, result: { page: 1, pageCount: 3, offset: 100, text: big, truncated: false } }) }) }).find((x) => x.name === 'read_page_text')
    const r = await t.execute({ page: 1, offset: 100 })
    expect(text(r).length).toBeLessThanOrEqual(MAX_OUTPUT)
    const o = json(r)
    expect(o.truncated).toBe(true)
    expect(o.nextOffset).toBe(100 + o.text.length)
    expect(o.pageCount).toBe(3)
  })
  it('배열은 끝을 줄이고 omitted 로 알린다', async () => {
    const hits = Array.from({ length: 50 }, (_, i) => ({ section: 0, paragraph: i, inTable: false, context: '가나다라마바사'.repeat(5) }))
    const t = buildTools({ agent: () => okAgent({ callTool: () => ({ ok: true, result: { query: 'x', totalHits: 50, hits, truncated: false } }) }) }).find((x) => x.name === 'find_text')
    const r = await t.execute({ query: 'x' })
    expect(text(r).length).toBeLessThanOrEqual(MAX_OUTPUT)
    const o = json(r)
    expect(o.truncated).toBe(true)
    expect(o.hits.length + o.omitted.hits).toBe(50)
  })
  it('fit: 짧으면 그대로, 객체가 아니면 partial', () => {
    expect(fit({ a: 1 })).toBe('{"a":1}')
    expect(fit('x'.repeat(5000)).length).toBeLessThanOrEqual(MAX_OUTPUT)
    expect(fit({ rows: [[big, big], [big]], note: big }).length).toBeLessThanOrEqual(MAX_OUTPUT)
  })
})

describe('호출 전달과 엄격한 검증', () => {
  const run = async (name, input, agent = okAgent()) => buildTools({ agent: () => agent }).find((t) => t.name === name).execute(input)

  it('올바른 입력은 코어 도구 이름으로 전달된다', async () => {
    expect(json(await run('read_page_text', {}))).toEqual({ name: 'read_page_text', args: { page: 1 } })
    expect(json(await run('find_text', { query: '가', caseSensitive: true })).args).toEqual({ query: '가', caseSensitive: true })
    expect(json(await run('read_table', { table: 2 }))).toEqual({ name: 'read_table', args: { table: 2, maxRows: 10 } })
    expect(json(await run('replace_text', { find: 'a', replace: '', occurrence: 2 })).args).toEqual({ find: 'a', replace: '', occurrence: 2 })
    const plan = { steps: [{ tool: 'set_cells', args: { table: 0, cells: [{ row: 0, col: 0, text: 'x' }] } }], dryRun: true }
    expect(json(await run('run_plan', plan))).toEqual({ name: 'run_plan', args: plan })
  })
  it('잘못된 입력은 INVALID_INPUT 으로 거절하고 코어를 부르지 않는다', async () => {
    let n = 0
    const agent = okAgent({ callTool: () => { n += 1; return { ok: true, result: {} } } })
    const cases = [
      ['read_page_text', { page: 0 }], ['read_page_text', { page: '1' }], ['read_page_text', { extra: 1 }],
      ['find_text', {}], ['find_text', { query: '' }], ['find_text', { query: 'x'.repeat(201) }],
      ['read_table', {}], ['read_table', { table: -1 }], ['read_table', { table: 1.5 }],
      ['replace_text', { find: 'a' }], ['replace_text', { find: 'a', replace: 'b\nc' }], ['replace_text', { find: 'a', replace: 'b', occurrence: 0 }],
      ['run_plan', {}], ['run_plan', { steps: [] }], ['run_plan', { steps: [{ tool: 'run_plan' }] }], ['run_plan', { steps: [{ tool: 'insert_picture' }] }],
      ['run_plan', { steps: [{ tool: 'Bad Name' }] }], ['run_plan', { steps: [{ tool: 'set_cells', args: [] }] }], ['run_plan', { steps: new Array(51).fill({ tool: 'set_cells' }) }],
      ['list_tables', { x: 1 }], ['undo_last_edit', { x: 1 }],
    ]
    for (const [name, input] of cases) {
      const r = await run(name, input, agent)
      expect(r.isError, `${name} ${JSON.stringify(input)}`).toBe(true)
      expect(json(r).error.code).toBe('INVALID_INPUT')
    }
    expect(n).toBe(0)
  })
  it('코어 오류는 코드와 메시지를 그대로 돌려주고 run_plan 의 result 를 보존한다', async () => {
    const agent = okAgent({ callTool: () => ({ ok: false, error: { code: 'TARGET_NOT_FOUND', message: 'nope' }, result: { applied: false, invalid: [{ index: 0 }] } }) })
    const r = await run('run_plan', { steps: [{ tool: 'replace_text', args: { find: 'a', replace: 'b' } }] }, agent)
    expect(r.isError).toBe(true)
    expect(json(r)).toEqual({ ok: false, error: { code: 'TARGET_NOT_FOUND', message: 'nope' }, result: { applied: false, invalid: [{ index: 0 }] } })
  })
  it('에이전트가 아직 없거나 던지면 NOT_READY / TOOL_FAILED', async () => {
    const t = buildTools({ agent: () => undefined }).find((x) => x.name === 'list_tables')
    expect(json(await t.execute({})).error.code).toBe('NOT_READY')
    const r = await run('list_tables', {}, okAgent({ callTool: () => { throw new Error('x') } }))
    expect(json(r).error.code).toBe('TOOL_FAILED')
  })
  it('undo_last_edit 은 agent.undo 를 부른다', async () => {
    expect(json(await run('undo_last_edit', {}))).toEqual({ done: true })
    const r = await run('undo_last_edit', {}, okAgent({ undo: () => ({ ok: false, error: { code: 'NOTHING_TO_DO', message: 'empty' } }) }))
    expect(json(r).error.code).toBe('NOTHING_TO_DO')
  })
})

describe('save_to_clipboard_share', () => {
  const mk = (states, requestSave = () => true) => {
    let i = 0
    return buildTools({ agent: () => okAgent(), requestSave, getState: () => states[Math.min(i++, states.length - 1)], wait: async () => {}, saveWaitMs: 50 })
      .find((t) => t.name === 'save_to_clipboard_share')
  }
  it('문서 없음 / 바뀐 것 없음이면 요청하지 않는다', async () => {
    let asked = 0
    const rs = () => { asked += 1; return true }
    expect(json(await mk([{ loaded: false }], rs).execute({})).error.code).toBe('NO_DOCUMENT')
    expect(json(await mk([{ loaded: true, dirty: false }], rs).execute({}))).toMatchObject({ saved: true, requested: false })
    expect(asked).toBe(0)
  })
  it('dirty 면 요청하고 dirty 가 풀리면 saved:true', async () => {
    const r = await mk([{ loaded: true, dirty: true }, { loaded: true, dirty: true }, { loaded: true, dirty: false }]).execute({})
    expect(json(r)).toEqual({ saved: true, requested: true })
  })
  it('확인이 안 되면 saved:false, 부모 미연결이면 NOT_READY', async () => {
    expect(json(await mk([{ loaded: true, dirty: true }]).execute({}))).toMatchObject({ saved: false, requested: true })
    expect(json(await mk([{ loaded: true, dirty: true }], () => false).execute({})).error.code).toBe('NOT_READY')
  })
})

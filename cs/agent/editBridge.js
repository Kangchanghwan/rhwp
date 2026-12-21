/**
 * cbEdit v1: Clipboard Share(부모) <-> 한글 편집기(이 iframe) 창구. `?embed=cs` 로 열렸을 때만 켠다.
 *
 *   요청 (부모 -> 편집기): { cbEdit: 1, id, method, args }
 *   응답 (편집기 -> 부모): { cbEdit: 1, id, ok: true, result } | { cbEdit: 1, id, ok: false, error: { code, message } }
 *   이벤트 (편집기 -> 부모): { cbEdit: 1, event, ...data }   ready | chrome | dirty | saveRequest | error
 *   메서드: open({name, bytes}) | export({format?}) | markSaved() | state() | setTheme({theme})
 *
 * 기존 cbHwpAgent 창구(bridge.js)와는 메시지 표시(cbEdit / cbHwpAgent)로만 구분하며 서로 건드리지 않는다.
 * 편집기 쪽 실제 일은 `host` 가 한다(cs/studio/embed-host.ts 가 만든다). 이 파일은 DOM·엔진을 모르는 순수 창구라 단위 시험이 된다.
 *
 * host 계약
 *   ready: Promise            open 을 받을 수 있게 되면 이행
 *   version: string
 *   open(name, u8)  -> { pages }      실패하면 던진다
 *   export(format)  -> { bytes: Uint8Array, ext }  format 은 'hwp' | 'hwpx' | 'pdf' | undefined(원래 형식)
 *   markSaved()
 *   state()  -> { loaded, dirty, name, ext }
 *   setTheme(theme)
 *   getChrome() -> { bg, fg, border }
 *   subscribe(cb)   cb({ event: 'dirty'|'chrome'|'saveRequest'|'error', ... }) 를 부른다. 해제 함수를 돌려준다
 *
 * 새 탭(최상위 창)으로 열린 경우 (2026-12-16, Chrome 은 다른 출처 iframe 에 WebMCP 를 열지 않는다)
 *   iframe 이 아니면 window.opener 를 부모로 쓴다. 출처 검사(허용 목록, 처음 요청 출처에 묶기, source 일치)는 iframe 때와 같다.
 *   opener 와는 연결이 끊길 수 있다(탭을 닫거나 새로고침). 그래서 새 탭일 때만 saveRequest 에 id 를 붙이고,
 *   ackTimeoutMs 안에 부모의 응답(saveRequestResult 또는 아무 요청)이 없거나 opener 가 닫혔으면 onLost(reason) 를 부른다.
 *   부모는 { cbEdit:1, event:'notice', text, level } 로 저장 결과를 알려 줄 수 있다 -> onNotice(text, level)
 */
import { isAllowedParentOrigin } from './bridge.js'

export const EDIT_METHODS = ['open', 'export', 'markSaved', 'state', 'setTheme']
export const ACCEPTS = ['hwp', 'hwpx']
const EXPORT_FORMATS = ['hwp', 'hwpx', 'pdf'] // open 은 ACCEPTS 만, export 는 pdf 도
const MIME = { hwp: 'application/x-hwp', hwpx: 'application/hwp+zip', pdf: 'application/pdf' }

class EditError extends Error {
  constructor(code, message) { super(message); this.code = code }
}
const bad = (code, message) => new EditError(code, message)

const isPlain = (v) => {
  if (!v || typeof v !== 'object') return false
  const p = Object.getPrototypeOf(v)
  return p === Object.prototype || p === null
}
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)

const isRequest = (d) => isPlain(d) && d.cbEdit === 1 && typeof d.method === 'string' && typeof d.id === 'string' &&
  !own(d, 'ok') && !own(d, 'event')

const extOf = (name) => {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(name || ''))
  return m ? m[1].toLowerCase() : ''
}

/** 부모 출처 후보: ancestorOrigins[0] 또는 referrer 의 origin (허용 목록에 맞을 때만) */
export function guessParentOrigin(win, doc, isAllowed = isAllowedParentOrigin) {
  const list = win.location && win.location.ancestorOrigins
  const a = list && list.length ? list[0] : null
  if (a && isAllowed(a)) return a
  try {
    const r = new URL((doc && doc.referrer) || '').origin
    if (r && r !== 'null' && isAllowed(r)) return r
  } catch { /* referrer 없음 */ }
  return null
}

/**
 * @param {{ win?: Window, doc?: Document, host: object, isAllowed?: (origin: string) => boolean, editor?: string }} o
 * @returns {{ dispose: () => void, ready: Promise<void> }}
 */
/** iframe 안인지 */
export function isFramed(win) {
  try { return !!(win.parent && win.parent !== win) } catch { return true }
}
/** 열어 준 창(window.opener)이 살아 있으면 돌려준다 */
export function liveOpener(win) {
  let o = null
  try { o = win.opener } catch { return null }
  if (!o || o === win) return null
  try { if (o.closed) return null } catch { return null }
  return o
}
/** cbEdit 를 켤 창인지: iframe 안이거나, Clipboard Share 가 새 탭으로 열어 opener 가 있을 때 */
export function hasEmbedHost(win) {
  return isFramed(win) || !!liveOpener(win)
}

export function installEditBridge({ win = globalThis.window, doc = globalThis.document, host, isAllowed = isAllowedParentOrigin, editor = 'hwp', onLost = null, onNotice = null, ackTimeoutMs = 4000 }) {
  let bound = null // 처음 받은 유효 요청의 출처
  let lastDirty = false
  let lastChrome = null
  let busy = false
  let disposed = false
  let readySent = false
  const viaOpener = !isFramed(win) // 새 탭으로 열렸다 (부모 = window.opener)
  let saveSeq = 0
  let pendingAck = null
  let ackTimer = null

  const parent = () => (viaOpener ? liveOpener(win) : win.parent)
  const lost = (reason) => { if (!disposed && typeof onLost === 'function') { try { onLost(reason) } catch { /* 안내 실패는 무시 */ } } }
  const clearAck = () => { pendingAck = null; clearTimeout(ackTimer); ackTimer = null }

  const emit = (msg, transfer = []) => {
    const p = parent()
    if (!p || disposed) return
    const target = bound || guessParentOrigin(win, doc, isAllowed) || '*'
    if (target === '*' && msg.event !== 'ready') return // 부모를 모르면 ready 말고는 보내지 않는다
    try { p.postMessage({ cbEdit: 1, ...msg }, target, transfer) } catch { /* 부모가 없어짐 */ }
  }
  const emitted = (msg) => { // 보냈는지 알려 주는 emit (WebMCP 저장 도구용)
    const p = parent()
    if (!p || disposed || !readySent) return false
    const target = bound || guessParentOrigin(win, doc, isAllowed)
    if (!target) return false
    try { p.postMessage({ cbEdit: 1, ...msg }, target); return true } catch { return false }
  }

  const sendDirty = (dirty) => {
    dirty = !!dirty
    if (dirty === lastDirty) return
    lastDirty = dirty
    emit({ event: 'dirty', dirty })
  }
  const syncDirty = () => { try { sendDirty(host.state().dirty) } catch { /* 문서 없음 */ } }
  const sendChrome = () => {
    let c
    try { c = host.getChrome() } catch { return }
    if (!c) return
    const key = JSON.stringify(c)
    if (key === lastChrome) return
    lastChrome = key
    emit({ event: 'chrome', chrome: c })
  }

  // 저장 요청. iframe 은 예전 그대로, 새 탭은 id 를 붙여 응답을 기다리고 끊겼으면 onLost
  const sendSave = () => {
    if (!viaOpener) return emitted({ event: 'saveRequest' })
    if (!readySent || disposed) return false
    if (!parent()) { lost('closed'); return false }
    const id = `s${Date.now().toString(36)}-${++saveSeq}`
    if (!emitted({ event: 'saveRequest', id })) { lost('closed'); return false }
    clearAck()
    pendingAck = id
    ackTimer = setTimeout(() => { if (pendingAck === id) { clearAck(); lost(parent() ? 'noreply' : 'closed') } }, ackTimeoutMs)
    return true
  }

  const unsubscribe = host.subscribe((e) => {
    if (!readySent) return // ready 전에는 아무것도 보내지 않는다
    if (e.event === 'dirty') sendDirty(e.dirty)
    else if (e.event === 'chrome') sendChrome()
    else if (e.event === 'saveRequest') sendSave()
    else if (e.event === 'error') emit({ event: 'error', code: String(e.code || 'ENGINE_ERROR'), message: String(e.message || '') })
  })

  const methods = {
    async open(args) {
      if (!isPlain(args) || typeof args.name !== 'string') throw bad('OPEN_FAILED', 'open: { name, bytes } 가 필요합니다')
      const ext = extOf(args.name)
      if (!ACCEPTS.includes(ext)) throw bad('UNSUPPORTED', `지원하지 않는 확장자입니다: ${ext || '(없음)'}`)
      let u8
      if (args.bytes instanceof ArrayBuffer) u8 = new Uint8Array(args.bytes)
      else if (ArrayBuffer.isView(args.bytes)) u8 = new Uint8Array(args.bytes.buffer, args.bytes.byteOffset, args.bytes.byteLength)
      else throw bad('OPEN_FAILED', 'open: bytes 는 ArrayBuffer 여야 합니다')
      if (busy) throw bad('BUSY', '다른 작업을 처리 중입니다')
      busy = true
      try {
        let r
        try { r = await host.open(args.name, u8) } catch (e) { throw bad('OPEN_FAILED', String((e && e.message) || e)) }
        syncDirty() // 새 문서는 dirty=false 로 시작
        const out = {}
        if (r && Number.isFinite(r.pages)) out.pages = r.pages
        return out
      } finally { busy = false }
    },
    async export(args) {
      const a = args === undefined || args === null ? {} : args
      if (!isPlain(a)) throw bad('EXPORT_FAILED', 'export: 인자가 올바르지 않습니다')
      let format
      if (a.format !== undefined && a.format !== null) {
        format = String(a.format).toLowerCase()
        if (!EXPORT_FORMATS.includes(format)) throw bad('UNSUPPORTED', `지원하지 않는 형식입니다: ${a.format}`)
      }
      if (!host.state().loaded) throw bad('NO_DOCUMENT', '열린 문서가 없습니다')
      if (busy) throw bad('BUSY', '다른 작업을 처리 중입니다')
      let r
      try { r = await host.export(format) } catch (e) { throw bad('EXPORT_FAILED', String((e && e.message) || e)) }
      const u8 = r.bytes
      const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) // 복사본(transfer 용)
      return { bytes: buf, ext: r.ext, mime: MIME[r.ext] || 'application/octet-stream' }
    },
    async markSaved() {
      await host.markSaved()
      syncDirty()
      return {}
    },
    async state() {
      const s = host.state()
      return { loaded: !!s.loaded, dirty: !!s.dirty, name: s.name ?? null, ext: s.ext ?? null }
    },
    async setTheme(args) {
      const t = isPlain(args) ? args.theme : undefined
      if (t === 'light' || t === 'dark') {
        try { await host.setTheme(t) } catch { /* 지원 못 하면 그냥 {} */ }
        sendChrome()
      }
      return {}
    },
  }

  // 부모가 보낸 이벤트: 저장 요청 응답(saveRequestResult), 안내(notice). 묶인 출처에서만 받는다
  const onParentEvent = (ev, d) => {
    if (!bound || ev.origin !== bound) return
    if (d.event === 'saveRequestResult') { if (d.id === pendingAck) clearAck(); return }
    if (d.event === 'notice' && typeof onNotice === 'function' && typeof d.text === 'string') {
      try { onNotice(d.text.slice(0, 200), d.level === 'error' ? 'error' : 'info') } catch { /* 표시 실패는 무시 */ }
    }
  }

  const onMessage = async (ev) => {
    const d = ev.data
    const p = parent()
    if (!p || ev.source !== p) return
    if (isPlain(d) && d.cbEdit === 1 && typeof d.event === 'string' && !own(d, 'method')) return onParentEvent(ev, d)
    if (!isRequest(d)) return
    if (!isAllowed(ev.origin)) return
    if (bound && bound !== ev.origin) return
    bound = ev.origin
    if (pendingAck) clearAck() // 저장 요청 뒤 부모가 export 등을 부르면 연결된 것
    const reply = (msg, transfer = []) => {
      try { p.postMessage({ cbEdit: 1, id: d.id, ...msg }, bound, transfer) } catch (e) {
        try { p.postMessage({ cbEdit: 1, id: d.id, ok: false, error: { code: 'INTERNAL', message: `결과를 보낼 수 없습니다: ${e && e.message}` } }, bound) } catch { /* 부모가 없어짐 */ }
      }
    }
    if (!own(methods, d.method) || !EDIT_METHODS.includes(d.method)) {
      reply({ ok: false, error: { code: 'UNKNOWN_METHOD', message: `알 수 없는 method: ${d.method}` } })
      return
    }
    try {
      const result = await methods[d.method](d.args)
      reply({ ok: true, result }, result && result.bytes instanceof ArrayBuffer ? [result.bytes] : [])
    } catch (e) {
      const code = e instanceof EditError ? e.code : 'INTERNAL'
      reply({ ok: false, error: { code, message: String((e && e.message) || e) } })
    }
  }
  win.addEventListener('message', onMessage)

  const ready = Promise.resolve(host.ready).then(() => {
    if (disposed) return
    let chrome = null
    try { chrome = host.getChrome() } catch { /* 메뉴줄 없음 */ }
    if (chrome) lastChrome = JSON.stringify(chrome)
    readySent = true
    emit({ event: 'ready', editor, version: String(host.version || ''), accepts: ACCEPTS.slice(), chrome })
  }).catch(() => {})

  return {
    ready,
    /** 메뉴의 저장과 같은 saveRequest 이벤트를 부모에게 보낸다. 보냈으면 true (부모를 모르거나 ready 전이면 false, 새 탭에서 원래 탭이 닫혔으면 false + onLost) */
    requestSave: () => sendSave(),
    viaOpener,
    dispose() {
      disposed = true
      clearAck()
      win.removeEventListener('message', onMessage)
      try { unsubscribe && unsubscribe() } catch { /* 이미 해제 */ }
    },
  }
}

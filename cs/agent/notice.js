/**
 * 새 탭으로 열린 편집기의 알림 띠 (Clipboard Share 화면이 안 보이므로 저장 결과·끊김을 편집기 탭에 직접 보여 준다).
 *  - showNotice(doc, { text, level, action, onAction, sticky }) : 화면 위 가운데에 한 줄. sticky 가 아니면 5초 뒤 사라진다
 *  - lostText(lang, reason) : 원래 탭과 끊겼을 때 문구
 * 같은 띠를 다시 부르면 내용만 바꾼다.
 */
const ID = 'cs-edit-notice'

const TEXT = {
  ko: {
    closed: 'Clipboard Share 탭이 닫혀 저장할 수 없어요. 내려받아 보관해 주세요.',
    noreply: 'Clipboard Share 탭과 연결이 끊겨(새로고침 등) 저장할 수 없어요. 내려받아 보관해 주세요.',
    download: '내려받기',
    close: '닫기',
  },
  en: {
    closed: 'The Clipboard Share tab is closed, so this cannot be saved there. Download it to keep your changes.',
    noreply: 'Lost the connection to the Clipboard Share tab (it may have been reloaded). Download the file to keep your changes.',
    download: 'Download',
    close: 'Close',
  },
}

export function uiLang(search, nav) {
  const p = new URLSearchParams(search || '').get('lang')
  const l = String(p || (nav && nav.language) || 'ko').toLowerCase()
  return l.startsWith('ko') ? 'ko' : 'en'
}

export function noticeText(lang) { return TEXT[lang] || TEXT.en }

export function lostText(lang, reason) {
  const t = noticeText(lang)
  return reason === 'closed' ? t.closed : t.noreply
}

export function showNotice(doc, { text, level = 'info', action = '', onAction = null, sticky = false, closeLabel = 'Close' }) {
  if (!doc || !doc.body) return null
  let box = doc.getElementById(ID)
  if (!box) {
    box = doc.createElement('div')
    box.id = ID
    box.setAttribute('role', 'status')
    box.setAttribute('aria-live', 'polite')
    box.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;gap:10px;' +
      'max-width:min(680px,calc(100vw - 24px));padding:8px 10px 8px 14px;border:2px solid #111;background:#fff;color:#111;' +
      'font:13px/1.4 system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.18)'
    doc.body.appendChild(box)
  }
  box.textContent = ''
  box.dataset.level = level
  box.style.borderColor = level === 'error' ? '#c62828' : '#111'
  const span = doc.createElement('span')
  span.textContent = text
  box.appendChild(span)
  const btn = (label, fn, primary) => {
    const b = doc.createElement('button')
    b.type = 'button'
    b.textContent = label
    b.style.cssText = 'flex:none;height:28px;padding:0 10px;border:2px solid #111;font:inherit;font-weight:700;cursor:pointer;' +
      (primary ? 'background:#111;color:#fff' : 'background:transparent;color:#111')
    b.addEventListener('click', fn)
    box.appendChild(b)
    return b
  }
  if (action && typeof onAction === 'function') btn(action, () => { onAction() }, true).dataset.role = 'action'
  btn(closeLabel, () => box.remove(), false).dataset.role = 'close'
  clearTimeout(box._t)
  if (!sticky) box._t = setTimeout(() => box.remove(), 5000)
  return box
}

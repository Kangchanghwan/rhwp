import { describe, it, expect } from 'vitest'
import { lostText, uiLang } from './notice.js'

describe('notice', () => {
  it('문구와 언어', () => {
    expect(uiLang('?lang=ko', {})).toBe('ko')
    expect(uiLang('?lang=en', {})).toBe('en')
    expect(uiLang('', { language: 'ko-KR' })).toBe('ko')
    expect(lostText('ko', 'closed')).toMatch('탭이 닫혀')
    expect(lostText('ko', 'noreply')).toMatch('연결이 끊겨')
  })
})

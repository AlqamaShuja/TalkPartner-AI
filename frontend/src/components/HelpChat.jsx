import {
  AudioOutlined, CloseOutlined, LoadingOutlined, MessageOutlined, PlusOutlined, SendOutlined, StopOutlined, TranslationOutlined,
} from '@ant-design/icons'
import { Button, FloatButton, Input, Switch, Tooltip, Typography } from 'antd'
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { useVoiceInput } from '../hooks'
import SpeakButton from './SpeakButton'

export const ASK_EVENT = 'tp-ask-teacher' // window event, detail = text the learner selected on a page
const STORE = 'tp-helper-chat'
const ROMAN_KEY = 'tp-helper-roman' // also show every answer in Roman Urdu
const KEEP = 40 // messages kept between visits
const SUGGESTIONS = [
  'What is the difference between since and for?',
  "Is this correct: 'I am agree with you'?",
  'When do I use eloquent and when eloquently?',
  'How do I pronounce vegetable?',
]

// "roman urdu me samjhao", "urdu mein batao", "explain in roman urdu"
const ROMAN_ASK = /\b(roman\s*urdu|urdu\s*(me|mein|mai|main|men|mn)|in\s+urdu)\b/i
const FILLER = /\b(roman|urdu|me|mein|mai|main|men|mn|in|samjhao|smjhao|samjha|smjha|samjhayen|samjhaen|do|dein|den|batao|btao|bata|bta|explain|please|plz|pls|isko|isay|isy|is|ye|yeh|ya|ko|kro|karo|krdo|kardo|kar|bolo|likho|it|this|that|again|dobara|phir|bhi|and|aur|or|zara|sir|ji|translate|translation)\b/gi
const onlyAsksRoman = (q) => ROMAN_ASK.test(q) && !q.replace(FILLER, '').replace(/[^a-z]/gi, '')

const plain = (t) => t.replace(/\*\*/g, '').replace(/^\s*-\s+/gm, '').trim()

/** **bold** inside a line */
function Inline({ text }) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <b key={i}>{part.slice(2, -2)}</b> : <Fragment key={i}>{part}</Fragment>)
}

/** The teacher's answer: paragraphs and '- ' lists */
function Answer({ text }) {
  const blocks = []
  for (const line of text.split('\n')) {
    const item = line.match(/^\s*[-•*]\s+(.*)/)
    if (item) {
      const last = blocks[blocks.length - 1]
      if (last?.list) last.items.push(item[1])
      else blocks.push({ list: true, items: [item[1]] })
    } else if (line.trim()) blocks.push({ list: false, text: line.trim() })
  }
  return blocks.map((b, i) => b.list
    ? <ul key={i}>{b.items.map((it, j) => <li key={j}><Inline text={it} /></li>)}</ul>
    : <p key={i}><Inline text={b.text} /></p>)
}

function loadChat() {
  try { return JSON.parse(localStorage.getItem(STORE)) || [] } catch { return [] }
}

/**
 * 'Ask a teacher': a chat bubble fixed at the bottom right of every page.
 * The learner types or says any English question; the answer streams in as the AI writes it.
 */
export default function HelpChat({ page = '', lifted = false }) {
  const [open, setOpen] = useState(false)
  const [msgs, setMsgs] = useState(loadChat) // [{ role, content, error? }]
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const abort = useRef(null)
  const body = useRef(null)
  const input = useRef(null)
  const voice = useVoiceInput()
  const [roman, setRoman] = useState(() => localStorage.getItem(ROMAN_KEY) === '1')
  const setMsg = (i, patch) => setMsgs((m) => m.map((x, k) => (k === i ? { ...x, ...patch } : x)))

  /** the answer at index i in Roman Urdu (examples stay English) */
  const makeRoman = useCallback(async (i, text) => {
    setMsg(i, { romanBusy: true, romanError: '' })
    try {
      const res = await fetch('/api/helper/roman', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.detail || `${res.status} ${res.statusText}`)
      setMsg(i, { roman: j.text, romanBusy: false, romanHidden: false })
    } catch (e) {
      setMsg(i, { romanBusy: false, romanError: e instanceof TypeError ? 'Could not reach the server.' : e.message })
    }
  }, [])

  useEffect(() => {
    localStorage.setItem(STORE, JSON.stringify(msgs.filter((m) => !m.error && m.content).slice(-KEEP)
      .map(({ role, content, roman: r, isRoman }) => ({ role, content, ...(r ? { roman: r } : {}), ...(isRoman ? { isRoman } : {}) }))))
  }, [msgs])

  useEffect(() => { // keep the newest line in view while it streams
    const el = body.current
    if (el) el.scrollTop = el.scrollHeight
  }, [msgs, open])

  useEffect(() => {
    if (open) setTimeout(() => input.current?.focus(), 50)
  }, [open])

  const send = useCallback(async (question) => {
    const q = (question ?? text).trim()
    if (!q || busy) return
    setText('')
    const wantsRoman = ROMAN_ASK.test(q)
    // just "roman urdu me samjhao": the last answer again, in Roman Urdu
    const lastAnswer = [...msgs].reverse().find((m) => m.role === 'assistant' && m.content && !m.error && !m.isRoman)
    if (wantsRoman && onlyAsksRoman(q) && lastAnswer) {
      const base = msgs.filter((m) => !m.error)
      const at = base.length + 1
      setMsgs([...base, { role: 'user', content: q }, { role: 'assistant', content: '', isRoman: true }])
      setBusy(true)
      try {
        const res = await fetch('/api/helper/roman', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: lastAnswer.content }),
        })
        const j = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(j.detail || `${res.status} ${res.statusText}`)
        setMsg(at, { content: j.text })
      } catch (e) {
        setMsg(at, { error: e instanceof TypeError ? 'Could not reach the server.' : e.message, retry: q })
      } finally {
        setBusy(false)
      }
      return
    }
    const history = [...msgs.filter((m) => !m.error), { role: 'user', content: q }]
    setMsgs([...history, { role: 'assistant', content: '' }])
    setBusy(true)
    const ctrl = new AbortController()
    abort.current = ctrl
    let answer = ''
    const show = (patch) => setMsgs((m) => [...m.slice(0, -1), { ...m[m.length - 1], ...patch }])
    try {
      const res = await fetch('/api/helper', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
        body: JSON.stringify({ messages: history.slice(-10).map(({ role, content }) => ({ role, content })), page }),
      })
      if (!res.ok) {
        let detail = `${res.status} ${res.statusText}`
        try { detail = (await res.json()).detail || detail } catch { /* not json */ }
        throw new Error(detail)
      }
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        answer += dec.decode(value, { stream: true })
        const err = answer.indexOf('\u0000')
        if (err >= 0) throw new Error(answer.slice(err + 1) || 'The AI did not answer.')
        show({ content: answer })
      }
      if (!answer.trim()) throw new Error('The AI did not answer. Please ask again.')
      if (roman || wantsRoman) makeRoman(history.length, answer)
    } catch (e) {
      if (e.name === 'AbortError') {
        if (!answer.trim()) setMsgs((m) => m.slice(0, -1))
      } else {
        const why = e instanceof TypeError ? 'Could not reach the server. Is the app (start.bat) running?' : e.message
        show({ content: answer.split('\u0000')[0], error: why, retry: q })
      }
    } finally {
      setBusy(false)
      abort.current = null
    }
  }, [text, busy, msgs, page, roman, makeRoman])

  // "Ask" next to a selection on any page
  useEffect(() => {
    const onAsk = (e) => {
      const t = String(e.detail || '').trim()
      if (!t) return
      setOpen(true)
      setText(t.split(/\s+/).length <= 5 ? `What does “${t}” mean here?` : `Can you explain this: “${t}”`)
      setTimeout(() => input.current?.focus(), 60)
    }
    window.addEventListener(ASK_EVENT, onAsk)
    return () => window.removeEventListener(ASK_EVENT, onAsk)
  }, [])

  const speak = async () => {
    if (voice.state === 'listening') { voice.stop(); return }
    try {
      const { text: heard } = await voice.listen({ source: 'helper' })
      if (heard) setText((t) => (t ? `${t} ${heard}` : heard))
    } catch { /* mic refused: the input still works */ }
  }

  const retry = (q) => {
    setMsgs((m) => m.slice(0, -2)) // drop the failed question and answer, then ask again
    setTimeout(() => send(q), 0)
  }

  const bottom = lifted ? 96 : 24
  return (
    <>
      {!open && (
        <FloatButton type="primary" icon={<MessageOutlined />} tooltip="Ask a teacher – any English question"
          onClick={() => setOpen(true)} style={{ insetInlineEnd: 24, insetBlockEnd: bottom, width: 52, height: 52 }} />
      )}
      {open && (
        <div className="help-chat" style={{ bottom }} role="dialog" aria-label="Ask a teacher">
          <div className="help-chat-head">
            <div>
              <div className="help-chat-title">Ask a teacher</div>
              <div className="help-chat-sub">Words, grammar, your sentences – ask anything about English</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <Tooltip title="Also explain every answer in Roman Urdu">
                <span className="help-roman-switch">
                  <Switch size="small" checked={roman} aria-label="Roman Urdu"
                    onChange={(v) => { setRoman(v); localStorage.setItem(ROMAN_KEY, v ? '1' : '0') }} /> Roman Urdu
                </span>
              </Tooltip>
              <Tooltip title="New chat">
                <Button type="text" size="small" icon={<PlusOutlined />} disabled={busy || !msgs.length}
                  onClick={() => { setMsgs([]); setText('') }} />
              </Tooltip>
              <Tooltip title="Close">
                <Button type="text" size="small" icon={<CloseOutlined />} onClick={() => setOpen(false)} />
              </Tooltip>
            </div>
          </div>

          <div className="help-chat-body" ref={body}>
            {!msgs.length && (
              <div className="help-chat-empty">
                <Typography.Paragraph style={{ marginBottom: 10 }}>
                  Hi! Didn't understand something? Ask me here – type or press 🎤.
                  You can also select text on any page and press <b>Ask</b>.
                </Typography.Paragraph>
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" className="help-chat-chip" onClick={() => send(s)}>{s}</button>
                ))}
              </div>
            )}
            {msgs.map((m, i) => m.role === 'user' ? (
              <div key={i} className="help-msg user">{m.content}</div>
            ) : (
              <div key={i} className="help-msg bot">
                {m.isRoman && m.content && <div className="help-roman-label">Roman Urdu · machine-made, may have mistakes – the English answer above is the right one</div>}
                {m.content ? <Answer text={m.content} /> : !m.error && <span className="help-typing"><i /><i /><i /></span>}
                {m.error && (
                  <div className="help-error">
                    {m.error} {m.retry && <a onClick={() => retry(m.retry)}>Ask again</a>}
                  </div>
                )}
                {m.roman && !m.romanHidden && (
                  <div className="help-roman">
                    <div className="help-roman-label">Roman Urdu · machine-made, may have mistakes – the English above is the right one</div>
                    <Answer text={m.roman} />
                  </div>
                )}
                {m.romanError && <div className="help-error">{m.romanError}</div>}
                {m.content && !(busy && i === msgs.length - 1) && (
                  <div className="help-msg-tools">
                    <SpeakButton text={plain(m.content)} />
                    {!m.isRoman && <Button type="text" size="small" icon={<TranslationOutlined />} loading={m.romanBusy}
                      onClick={() => (m.roman ? setMsg(i, { romanHidden: !m.romanHidden }) : makeRoman(i, m.content))}>
                      {m.romanBusy ? 'Roman Urdu…' : m.roman && !m.romanHidden ? 'Hide Roman Urdu' : 'Roman Urdu'}
                    </Button>}
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="help-chat-foot">
            <Input.TextArea ref={input} value={text} onChange={(e) => setText(e.target.value)}
              autoSize={{ minRows: 1, maxRows: 4 }} maxLength={1000}
              placeholder={voice.state === 'listening' ? 'Listening… press ■ when you finish' : 'Type your question…'}
              onPressEnter={(e) => { if (!e.shiftKey) { e.preventDefault(); send() } }} />
            <Tooltip title={voice.state === 'listening' ? 'Stop' : 'Speak your question'}>
              <Button shape="circle" danger={voice.state === 'listening'} disabled={busy || voice.state === 'thinking'}
                className={voice.state === 'listening' ? 'mic-pulse' : ''}
                icon={voice.state === 'thinking' ? <LoadingOutlined /> : voice.state === 'listening' ? <StopOutlined /> : <AudioOutlined />}
                onClick={speak} />
            </Tooltip>
            {busy ? (
              <Tooltip title="Stop the answer">
                <Button shape="circle" icon={<StopOutlined />} onClick={() => abort.current?.abort()} />
              </Tooltip>
            ) : (
              <Button type="primary" shape="circle" icon={<SendOutlined />} disabled={!text.trim()} onClick={() => send()} />
            )}
          </div>
        </div>
      )}
    </>
  )
}

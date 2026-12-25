import { CheckOutlined, PlusOutlined, QuestionCircleOutlined } from '@ant-design/icons'
import { App, Button } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { ASK_EVENT } from './HelpChat'

export const BANK_CHANGED = 'tp-wordbank-changed' // window event: the Word Bank page reloads on it

/** Add a word or phrase to the Word Bank, with a toast either way. Returns the API result or null. */
export function useAddToBank() {
  const { message } = App.useApp()
  const [adding, setAdding] = useState(false)
  const add = useCallback(async (text) => {
    const word = text.trim()
    if (!word || adding) return null
    setAdding(true)
    try {
      const r = await api.addWord(word)
      message.success(r.already ? `“${r.word}” is already in your Word Bank.`
        : `“${r.word}” added to your Word Bank – its sentences are being made in the background.`)
      window.dispatchEvent(new Event(BANK_CHANGED))
      return r
    } catch (e) {
      message.error(e.message, 6)
      return null
    } finally {
      setAdding(false)
    }
  }, [adding, message])
  return { add, adding }
}

/** Small "+ Word Bank" button for one word (e.g. inside the meaning popup). */
export function AddToBankButton({ word }) {
  const { add, adding } = useAddToBank()
  const [done, setDone] = useState(false)
  return (
    <Button size="small" icon={done ? <CheckOutlined /> : <PlusOutlined />} loading={adding} disabled={done}
      onClick={async (e) => { e.stopPropagation(); if (await add(word)) setDone(true) }}>
      {done ? 'In Word Bank' : 'Add to Word Bank'}
    </Button>
  )
}

const looksLikeWords = (t) => /^[A-Za-z][A-Za-z' -]*$/.test(t) && t.split(/\s+/).length <= 5 && t.length <= 40

/**
 * On any page: select text with the mouse and buttons appear next to it: "Ask" (opens the teacher chat about it)
 * and, for a word or short phrase, "+ Word Bank". Text in inputs and the menu is ignored.
 */
export function SelectionToBank() {
  const [sel, setSel] = useState(null) // { text, x, y, bank }
  const { add, adding } = useAddToBank()
  const btn = useRef(null)

  useEffect(() => {
    const onUp = (e) => {
      if (btn.current?.contains(e.target)) return
      setTimeout(() => {
        const s = window.getSelection()
        const text = s?.toString().replace(/\s+/g, ' ').trim().replace(/^[^A-Za-z]+|[^A-Za-z.!?]+$/g, '')
        const node = s?.anchorNode?.parentElement
        if (!text || text.length < 2 || text.length > 400 || !/[A-Za-z]/.test(text)
          || !node?.closest('.ant-layout-content') || node.closest('input, textarea')) {
          setSel(null)
          return
        }
        const words = text.replace(/[.!?]+$/, '')
        // where a word already opens a meaning popup (reading), its own button adds single words: here only phrases
        const singleInPopupText = !words.includes(' ') && node.closest('.reading-text')
        const bank = looksLikeWords(words) && !singleInPopupText ? words : null
        const w = bank ? 210 : 90
        const r = s.getRangeAt(0).getBoundingClientRect()
        setSel({ text, bank, x: Math.min(window.innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2)), y: r.top > 52 ? r.top - 44 : r.bottom + 8 })
      }, 0)
    }
    const hide = () => setSel(null)
    document.addEventListener('mouseup', onUp)
    window.addEventListener('scroll', hide, true)
    return () => { document.removeEventListener('mouseup', onUp); window.removeEventListener('scroll', hide, true) }
  }, [])

  if (!sel) return null
  return (
    <div ref={btn} className="select-to-bank" style={{ left: sel.x, top: sel.y }}>
      <Button size="small" icon={<QuestionCircleOutlined />}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => { window.dispatchEvent(new CustomEvent(ASK_EVENT, { detail: sel.text })); window.getSelection()?.removeAllRanges(); setSel(null) }}>
        Ask
      </Button>
      {sel.bank && (
        <Button type="primary" size="small" icon={<PlusOutlined />} loading={adding}
          onMouseDown={(e) => e.preventDefault()} // keep the selection while clicking
          onClick={async () => { await add(sel.bank); window.getSelection()?.removeAllRanges(); setSel(null) }}>
          Word Bank
        </Button>
      )}
    </div>
  )
}

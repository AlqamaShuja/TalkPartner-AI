import { CheckOutlined, PlusOutlined } from '@ant-design/icons'
import { App, Button } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'

export const BANK_CHANGED = 'tp-wordbank-changed' // window event: the Word Bank page reloads on it

/** Add a word or phrase to the Word Bank, with a toast either way. Returns the API result or null. */
export function useAddToBank() {
  const { message } = App.useApp()
  const [adding, setAdding] = useState(false)
  const add = useCallback(async (text) => {
    const word = text.trim()
    if (!word || adding) return null
    setAdding(true)
    const key = `add-${word}`
    message.loading({ key, content: `“${word}” add ho raha hai – AI meaning likh raha hai…`, duration: 0 })
    try {
      const r = await api.addWord(word)
      message.success({ key, content: r.already ? `“${r.word}” pehle se Word Bank mein hai.` : `“${r.word}” Word Bank mein add ho gaya.` })
      window.dispatchEvent(new Event(BANK_CHANGED))
      return r
    } catch (e) {
      message.error({ key, content: e.message, duration: 6 })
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
      {done ? 'Word Bank mein hai' : 'Word Bank mein add'}
    </Button>
  )
}

const looksLikeWords = (t) => /^[A-Za-z][A-Za-z' -]*$/.test(t) && t.split(/\s+/).length <= 5 && t.length <= 40

/**
 * On any page: select a word or short phrase with the mouse and a "+ Word Bank" button appears next to it.
 * Text in inputs and the menu is ignored.
 */
export function SelectionToBank() {
  const [sel, setSel] = useState(null) // { text, x, y }
  const { add, adding } = useAddToBank()
  const btn = useRef(null)

  useEffect(() => {
    const onUp = (e) => {
      if (btn.current?.contains(e.target)) return
      setTimeout(() => {
        const s = window.getSelection()
        const text = s?.toString().replace(/\s+/g, ' ').trim().replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '')
        const node = s?.anchorNode?.parentElement
        // where a word already opens a meaning popup (reading), its own button adds single words: here only phrases
        const singleInPopupText = !text.includes(' ') && node?.closest('.reading-text')
        if (!text || !looksLikeWords(text) || !node?.closest('.ant-layout-content') || node.closest('input, textarea') || singleInPopupText) {
          setSel(null)
          return
        }
        const r = s.getRangeAt(0).getBoundingClientRect()
        setSel({ text, x: Math.min(window.innerWidth - 170, Math.max(8, r.left + r.width / 2 - 70)), y: r.top > 52 ? r.top - 44 : r.bottom + 8 })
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
      <Button type="primary" size="small" icon={<PlusOutlined />} loading={adding}
        onMouseDown={(e) => e.preventDefault()} // keep the selection while clicking
        onClick={async () => { await add(sel.text); window.getSelection()?.removeAllRanges(); setSel(null) }}>
        Word Bank
      </Button>
    </div>
  )
}

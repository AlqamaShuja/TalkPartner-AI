import { Flex, Popover, Spin, Typography } from 'antd'
import { useState } from 'react'
import { api } from '../api'
import SpeakButton from '../components/SpeakButton'
import { AddToBankButton } from './AddToBank'

const cache = new Map()

/** Wraps a word: click it to see its meaning in simple English. */
export default function WordPopover({ word, context, children, known }) {
  const [info, setInfo] = useState(known || cache.get(word?.toLowerCase()) || null)
  const [err, setErr] = useState(null)

  const load = async (open) => {
    if (!open || info) return
    try {
      const d = await api.define(word, context)
      cache.set(word.toLowerCase(), d)
      setInfo(d)
    } catch (e) {
      setErr(e.message)
    }
  }

  const content = info ? (
    <Flex vertical gap={4} style={{ maxWidth: 300 }}>
      <Flex align="center" gap={8}>
        <Typography.Text strong style={{ fontSize: 17 }}>{info.word || word}</Typography.Text>
        <SpeakButton text={info.word || word} opts={{ speed: 0.85 }} />
      </Flex>
      {info.pronunciation && <Typography.Text type="secondary">/{info.pronunciation}/</Typography.Text>}
      <Typography.Text>{info.meaning_en}</Typography.Text>
      {info.example && <Typography.Text italic type="secondary">“{info.example}”</Typography.Text>}
      <div style={{ marginTop: 4 }}><AddToBankButton key={info.word || word} word={info.word || word} /></div>
    </Flex>
  ) : err ? <Typography.Text type="danger">{err}</Typography.Text> : <Spin size="small" />

  return (
    <Popover content={content} trigger="click" onOpenChange={load}>
      {children}
    </Popover>
  )
}

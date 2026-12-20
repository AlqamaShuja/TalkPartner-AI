import { CheckCircleFilled, CheckOutlined, DeleteOutlined, DownOutlined, PlusOutlined, UpOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Empty, Flex, Input, Popconfirm, Segmented, Spin, Tag, Typography } from 'antd'
import { useEffect, useMemo, useState } from 'react'
import { BANK_CHANGED } from '../components/AddToBank'
import { api } from '../api'
import SpeakButton from '../components/SpeakButton'
import { shortDay, weekday } from '../dates'
import { useLoad } from '../hooks'

const COUNTS = [3, 5, 10]
const cache = new Map() // word id -> sentences fetched so far (stays while the app is open)

function Sentences({ w, n }) {
  const [list, setList] = useState(() => cache.get(w.id) || [])
  const [error, setError] = useState(null)
  const [askedFor, setAskedFor] = useState(0) // biggest count requested so far
  const [busy, setBusy] = useState(false)

  if (list.length < n && askedFor < n && !error) {
    setAskedFor(n)
    setBusy(true)
    api.wordExamples(w.id, n)
      .then((s) => { cache.set(w.id, s); setList(s) })
      .catch((e) => setError(e.message))
      .finally(() => setBusy(false))
  }

  return (
    <div className="wb-sentences">
      <ol>
        {list.slice(0, n).map((s) => (
          <li key={s}><Flex gap={6} align="start"><SpeakButton text={s} opts={{ speed: 0.9 }} /><span>{s}</span></Flex></li>
        ))}
      </ol>
      {busy && (
        <Typography.Text type="secondary"><Spin size="small" /> {list.length ? 'Aur sentences' : 'Sentences'} ban rahe hain…</Typography.Text>
      )}
      {!busy && !error && list.length < n && (
        <Typography.Text type="secondary">Abhi {list.length} sahi sentences bane. <a onClick={() => setAskedFor(0)}>Aur banayein</a></Typography.Text>
      )}
      {error && (
        <Typography.Text type="danger">{error} <a onClick={() => { setError(null); setAskedFor(0) }}>Retry</a></Typography.Text>
      )}
    </div>
  )
}

function WordRow({ w, n, startOpen, onDelete, onRead }) {
  const [open, setOpen] = useState(!!startOpen)
  return (
    <div className={`wb-row ${w.read ? 'is-read' : ''}`}>
      <Flex align="center" gap={10} wrap>
        <SpeakButton text={w.word} opts={{ speed: 0.85 }} />
        <Typography.Text strong style={{ fontSize: 17 }}>{w.word}</Typography.Text>
        {w.pos && <Tag>{w.pos}</Tag>}
        {w.source === 'mine' && <Tag color="purple">Mera word</Tag>}
        {w.learned && <CheckCircleFilled title="Sahi sentence bana chuke hain" style={{ color: '#389e0d' }} />}
        <Typography.Text style={{ flex: 1, minWidth: 200 }}>{w.meaning_en}</Typography.Text>
        <Button size="small" type={open ? 'primary' : 'default'} icon={open ? <UpOutlined /> : <DownOutlined />}
          onClick={() => setOpen(!open)}>{n} sentences</Button>
        <Button size="small" type={w.read ? 'primary' : 'default'} ghost={w.read} icon={<CheckOutlined />}
          title={w.read ? 'Wapas "baqi" mein daalein' : 'Parh liya – agli dafa chhupa dein'}
          onClick={() => { onRead([w], !w.read); if (!w.read) setOpen(false) }}>{w.read ? 'Parh liya' : 'Parh liya?'}</Button>
        {w.source === 'mine' && (
          <Popconfirm title={`“${w.word}” delete karein?`} okText="Delete" cancelText="Nahi" onConfirm={() => onDelete(w)}>
            <Button size="small" type="text" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        )}
      </Flex>
      {open && <Sentences w={w} n={n} />}
    </div>
  )
}

/** Every word met so far, grouped by the day it was new, with as many example sentences as the learner wants. */
export default function WordBank() {
  const { message } = App.useApp()
  const { data, setData, error, reload } = useLoad(api.myWords)
  const [show, setShow] = useState(() => localStorage.getItem('tp-wb-show') || 'left')
  const changeShow = (v) => { setShow(v); localStorage.setItem('tp-wb-show', v) }
  const markRead = async (ws, read) => {
    const ids = new Set(ws.map((w) => w.id))
    setData((d) => d.map((w) => (ids.has(w.id) ? { ...w, read } : w)))  // at once; the server follows
    try {
      await api.markRead('word', [...ids], read)
    } catch (e) {
      message.error(e.message)
      reload()
    }
  }
  const [newWord, setNewWord] = useState('')
  const [adding, setAdding] = useState(false)
  const [justAdded, setJustAdded] = useState(null)
  useEffect(() => {
    window.addEventListener(BANK_CHANGED, reload)
    return () => window.removeEventListener(BANK_CHANGED, reload)
  }, [reload])

  const add = async () => {
    const t = newWord.trim()
    if (!t) return
    setAdding(true)
    try {
      const r = await api.addWord(t)
      setNewWord('')
      setQ('')
      setJustAdded(r.id)
      await reload()
      message.success(r.already ? `“${r.word}” pehle se list mein hai.` : `“${r.word}” add ho gaya – meaning aur example AI ne likh diye.`)
    } catch (e) {
      message.error(e.message, 6)
    } finally {
      setAdding(false)
    }
  }
  const remove = async (w) => {
    try {
      await api.deleteWord(w.id)
      await reload()
      message.success(`“${w.word}” hata diya.`)
    } catch (e) {
      message.error(e.message)
    }
  }
  const [n, setN] = useState(() => Number(localStorage.getItem('tp-wb-n')) || 5)
  const [q, setQ] = useState('')
  const changeN = (v) => { setN(v); localStorage.setItem('tp-wb-n', String(v)) }

  const days = useMemo(() => {
    const groups = new Map()
    for (const w of data || []) {
      if (q && !`${w.word} ${w.meaning_en}`.toLowerCase().includes(q.toLowerCase())) continue
      if ((show === 'left' && w.read) || (show === 'read' && !w.read)) continue
      if (!groups.has(w.first_seen)) groups.set(w.first_seen, [])
      groups.get(w.first_seen).push(w)
    }
    return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [data, q, show])

  if (error) {
    return <div className="page"><Alert type="error" showIcon title="Words load nahi hue" description={error}
      action={<Button onClick={reload}>Retry</Button>} /></div>
  }
  if (!data) return <Flex justify="center" style={{ padding: 80 }}><Spin size="large" /></Flex>

  return (
    <div className="page">
      <Flex justify="space-between" align="center" wrap gap={12}>
        <Typography.Title level={2} style={{ margin: 0 }}>Word Bank</Typography.Title>
        <Typography.Text type="secondary">{data.length} words · har roz ke naye words khud jud jate hain</Typography.Text>
      </Flex>
      <Typography.Paragraph type="secondary" style={{ marginTop: 6 }}>
        Repeat karne ke liye: word suniye, sentences zor se padhiye, phir apna ek sentence bana kar boliye.
      </Typography.Paragraph>

      <Card size="small" style={{ marginBottom: 16 }}>
        <Flex gap={8} wrap align="center">
          <Typography.Text strong>Apna word add karein:</Typography.Text>
          <Input style={{ flex: 1, minWidth: 220 }} value={newWord} maxLength={40} disabled={adding}
            placeholder="koi bhi English word ya phrase, e.g. reluctant, figure out"
            onChange={(e) => setNewWord(e.target.value)} onPressEnter={add} />
          <Button type="primary" icon={<PlusOutlined />} loading={adding} onClick={add}>{adding ? 'AI likh raha hai…' : 'Add'}</Button>
        </Flex>
      </Card>

      <Flex gap={12} wrap align="center" style={{ marginBottom: 16 }}>
        <Typography.Text>Har word ke sentences:</Typography.Text>
        <Segmented value={n} onChange={changeN} options={COUNTS.map((c) => ({ value: c, label: String(c) }))} />
        <Input.Search allowClear placeholder="Word ya meaning dhoondein" style={{ width: 240 }} onChange={(e) => setQ(e.target.value)} />
        <Segmented value={show} onChange={changeShow} options={[
          { value: 'left', label: `Baqi (${data.filter((w) => !w.read).length})` },
          { value: 'read', label: `Parh liye (${data.filter((w) => w.read).length})` },
          { value: 'all', label: 'Sab' },
        ]} />
      </Flex>

      {days.length === 0 && <Empty description={q ? 'Koi word nahi mila'
        : show === 'left' && data.length ? 'Shabash! Sab words parh liye 🎉 – "Parh liye" ya "Sab" mein dekh sakte hain.'
          : show === 'read' ? 'Abhi koi word "parh liya" mark nahi kiya.' : 'Abhi koi word nahi – New Words se shuru karein'} />}
      {days.map(([day, words]) => (
        <Card key={day} size="small" style={{ marginBottom: 14 }}
          title={`${weekday(day)}, ${shortDay(day)}`}
          extra={<Flex gap={8} align="center"><Typography.Text type="secondary">{words.length} words</Typography.Text>
            {words.some((w) => !w.read) && <Button size="small" icon={<CheckOutlined />} onClick={() => markRead(words.filter((w) => !w.read), true)}>Sab parh liye</Button>}</Flex>}>
          {words.map((w) => <WordRow key={w.id} w={w} n={n} startOpen={w.id === justAdded} onDelete={remove} onRead={markRead} />)}
        </Card>
      ))}
    </div>
  )
}

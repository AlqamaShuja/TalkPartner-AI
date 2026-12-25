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

/** Ask the server every few seconds while it is still making something in the background. */
function usePoll(fetcher, isDone, deps) {
  const [state, setState] = useState(null)
  const [error, setError] = useState(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let alive = true
    let timer
    const ask = (first) => {
      fetcher(first)
        .then((r) => {
          if (!alive) return
          setState(r)
          setError(null)
          if (!isDone(r)) timer = setTimeout(() => ask(false), 2500)
        })
        .catch((e) => alive && setError(e.message))
    }
    ask(true)
    return () => { alive = false; clearTimeout(timer) }
  }, [...deps, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  return { state, error, again: () => setTick((t) => t + 1) }
}

function Sentences({ w, n }) {
  const [more, setMore] = useState(false)
  const { state, error, again } = usePoll(
    (first) => api.wordExamples(w.id, n, first && more).then((r) => { cache.set(w.id, r.sentences); return r }),
    (r) => !r.generating, [w.id, n, more])
  const list = state?.sentences || cache.get(w.id) || []

  return (
    <div className="wb-sentences">
      <ol>
        {list.slice(0, n).map((s) => (
          <li key={s}><Flex gap={6} align="start"><SpeakButton text={s} opts={{ speed: 0.9 }} /><span>{s}</span></Flex></li>
        ))}
      </ol>
      {(!state || state.generating) && !error && (
        <Typography.Text type="secondary">
          <Spin size="small" /> {list.length ? `${list.length} of ${n} ready – making the rest…` : 'Making sentences…'}
        </Typography.Text>
      )}
      {state && !state.generating && !error && list.length < n && (
        <Typography.Text type="secondary">Only {list.length} correct sentences so far.{' '}
          <a onClick={() => { setMore(true); again() }}>Make more</a></Typography.Text>
      )}
      {error && <Typography.Text type="danger">{error} <a onClick={again}>Retry</a></Typography.Text>}
    </div>
  )
}

const FORM_LABELS = [['base', 'V1 – base'], ['past', 'V2 – past'], ['past_participle', 'V3 – past participle'],
  ['ing', '-ing form'], ['third_person', 'he / she']]

/** Verb forms (add, added, added) and the word family (eloquent, eloquently, eloquence) with when to use each. */
function Forms({ w }) {
  const [retry, setRetry] = useState(false)
  const { state, error, again } = usePoll((first) => api.wordForms(w.id, first && retry), (r) => !r.generating, [w.id, retry])
  const f = state?.forms
  if (error) return <Typography.Text type="danger">{error} <a onClick={again}>Retry</a></Typography.Text>
  if (!state || state.generating) {
    return <Typography.Text type="secondary"><Spin size="small" /> Finding its verb forms and word family…</Typography.Text>
  }
  if (!f) {
    return <Typography.Text type="secondary">No word forms yet. <a onClick={() => { setRetry(true); again() }}>Try again</a></Typography.Text>
  }
  return (
    <div className="wb-forms">
      {f.self_when && <div><Tag color="blue">{w.word}</Tag><Typography.Text>{f.self_when}</Typography.Text></div>}
      {f.verb_forms && (
        <div className="wb-verb-forms">
          {FORM_LABELS.map(([k, label]) => (
            <div key={k} className="wb-vf">
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>{label}</Typography.Text>
              <Flex gap={4} align="center">
                <SpeakButton text={f.verb_forms[k]} opts={{ speed: 0.85 }} />
                <Typography.Text strong>{f.verb_forms[k]}</Typography.Text>
              </Flex>
            </div>
          ))}
        </div>
      )}
      {f.family?.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <Typography.Text strong>Word family – when to use which</Typography.Text>
          {f.family.map((x) => (
            <div key={x.word} className="wb-family">
              <Flex gap={8} align="center" wrap>
                <SpeakButton text={x.word} opts={{ speed: 0.85 }} />
                <Typography.Text strong>{x.word}</Typography.Text>
                {x.pos && <Tag>{x.pos}</Tag>}
                <Typography.Text type="secondary">{x.when}</Typography.Text>
              </Flex>
              <Flex gap={6} align="start" style={{ marginLeft: 30 }}>
                <SpeakButton text={x.example} opts={{ speed: 0.9 }} />
                <Typography.Text italic>{x.example}</Typography.Text>
              </Flex>
            </div>
          ))}
        </div>
      )}
      {!f.verb_forms && !f.family?.length && !f.self_when && (
        <Typography.Text type="secondary">This word has no other common forms.</Typography.Text>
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
        {w.source === 'mine' && <Tag color="purple">My word</Tag>}
        {w.learned && <CheckCircleFilled title="You made a correct sentence with it" style={{ color: 'var(--tp-green)' }} />}
        <Typography.Text style={{ flex: 1, minWidth: 200 }}>{w.meaning_en}</Typography.Text>
        <Button size="small" type={open ? 'primary' : 'default'} icon={open ? <UpOutlined /> : <DownOutlined />}
          onClick={() => setOpen(!open)}>{n} sentences</Button>
        <Button size="small" type={w.read ? 'primary' : 'default'} ghost={w.read} icon={<CheckOutlined />}
          title={w.read ? 'Move back to "To read"' : 'Read – hide it next time'}
          onClick={() => { onRead([w], !w.read); if (!w.read) setOpen(false) }}>{w.read ? 'Read' : 'Mark as read'}</Button>
        {w.source === 'mine' && (
          <Popconfirm title={`Delete “${w.word}”?`} okText="Delete" cancelText="No" onConfirm={() => onDelete(w)}>
            <Button size="small" type="text" danger icon={<DeleteOutlined />} />
          </Popconfirm>
        )}
      </Flex>
      {open && <><Forms w={w} /><Sentences w={w} n={n} /></>}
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
      message.success(r.already ? `“${r.word}” is already in the list.` : `“${r.word}” added – its sentences and forms are being made in the background.`)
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
      message.success(`“${w.word}” removed.`)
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
    return <div className="page"><Alert type="error" showIcon title="Could not load the words" description={error}
      action={<Button onClick={reload}>Retry</Button>} /></div>
  }
  if (!data) return <Flex justify="center" style={{ padding: 80 }}><Spin size="large" /></Flex>

  return (
    <div className="page">
      <Flex justify="space-between" align="center" wrap gap={12}>
        <Typography.Title level={2} style={{ margin: 0 }}>Word Bank</Typography.Title>
        <Typography.Text type="secondary">{data.length} words · each day's new words are added automatically</Typography.Text>
      </Flex>
      <Typography.Paragraph type="secondary" style={{ marginTop: 6 }}>
        To revise: listen to the word, read the sentences aloud, then say a sentence of your own.
      </Typography.Paragraph>

      <Card size="small" style={{ marginBottom: 16 }}>
        <Flex gap={8} wrap align="center">
          <Typography.Text strong>Add your own word:</Typography.Text>
          <Input style={{ flex: 1, minWidth: 220 }} value={newWord} maxLength={40} disabled={adding}
            placeholder="any English word or phrase, e.g. reluctant, figure out"
            onChange={(e) => setNewWord(e.target.value)} onPressEnter={add} />
          <Button type="primary" icon={<PlusOutlined />} loading={adding} onClick={add}>{adding ? 'The AI is writing…' : 'Add'}</Button>
        </Flex>
      </Card>

      <Flex gap={12} wrap align="center" style={{ marginBottom: 16 }}>
        <Typography.Text>Sentences per word:</Typography.Text>
        <Segmented value={n} onChange={changeN} options={COUNTS.map((c) => ({ value: c, label: String(c) }))} />
        <Input.Search allowClear placeholder="Search a word or meaning" style={{ width: 240 }} onChange={(e) => setQ(e.target.value)} />
        <Segmented value={show} onChange={changeShow} options={[
          { value: 'left', label: `To read (${data.filter((w) => !w.read).length})` },
          { value: 'read', label: `Read (${data.filter((w) => w.read).length})` },
          { value: 'all', label: 'All' },
        ]} />
      </Flex>

      {days.length === 0 && <Empty description={q ? 'No words found'
        : show === 'left' && data.length ? 'Well done! You have read every word 🎉 – see them under "Read" or "All".'
          : show === 'read' ? 'No words marked as read yet.' : 'No words yet – start with New Words'} />}
      {days.map(([day, words]) => (
        <Card key={day} size="small" style={{ marginBottom: 14 }}
          title={`${weekday(day)}, ${shortDay(day)}`}
          extra={<Flex gap={8} align="center"><Typography.Text type="secondary">{words.length} words</Typography.Text>
            {words.some((w) => !w.read) && <Button size="small" icon={<CheckOutlined />} onClick={() => markRead(words.filter((w) => !w.read), true)}>Mark all as read</Button>}</Flex>}>
          {words.map((w) => <WordRow key={w.id} w={w} n={n} startOpen={w.id === justAdded} onDelete={remove} onRead={markRead} />)}
        </Card>
      ))}
    </div>
  )
}

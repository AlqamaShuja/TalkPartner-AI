import { CheckCircleFilled, CheckOutlined, EyeOutlined, ReloadOutlined, SendOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Checkbox, Col, Collapse, Empty, Flex, Input, Progress, Row, Segmented, Spin, Tag, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { speaker } from '../audio'
import Diff from '../components/Diff'
import MicButton from '../components/MicButton'
import SpeakButton from '../components/SpeakButton'
import VoiceClip from '../components/VoiceClip'
import { useLoad, useVoiceInput } from '../hooks'

const LEVEL_NAMES = { A1: 'Beginner', A2: 'Elementary', B1: 'Intermediate', B2: 'Upper-intermediate' }
const exCache = new Map() // pattern id -> examples fetched so far

/** "Sub + am/is/are + afraid of + noun" as coloured blocks, like on a teacher's board. */
function Formula({ text, size = 'large' }) {
  return (
    <Flex wrap gap={6} align="center" className={`formula ${size}`}>
      {text.split(' + ').map((part, i) => (
        <span key={i} className="formula-part-wrap">
          {i > 0 && <span className="formula-plus">+</span>}
          <span className={`formula-part p${i % 5}`}>{part}</span>
        </span>
      ))}
    </Flex>
  )
}

function Examples({ p }) {
  const [n, setN] = useState(() => Number(localStorage.getItem('tp-pat-n')) || 3)
  const [list, setList] = useState(() => exCache.get(p.id) || p.examples)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (list.length >= n || error) return
    let alive = true
    setBusy(true)
    api.patternExamples(p.id, n)
      .then((x) => { exCache.set(p.id, x); if (alive) setList(x) })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setBusy(false))
    return () => { alive = false }
  }, [n, p.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const change = (v) => { setN(v); setError(null); localStorage.setItem('tp-pat-n', String(v)) }
  return (
    <div>
      <Flex justify="space-between" align="center" wrap gap={8} style={{ marginBottom: 8 }}>
        <Typography.Text strong>Examples</Typography.Text>
        <Segmented size="small" value={n} onChange={change} options={[3, 5, 10].map((c) => ({ value: c, label: `${c} sentences` }))} />
      </Flex>
      <ol className="pattern-examples">
        {list.slice(0, n).map((e) => (
          <li key={e.en}>
            <Flex gap={6} align="start">
              <SpeakButton text={e.en} opts={{ speed: 0.9 }} />
              <div>
                <Typography.Text style={{ fontSize: 16 }}>{e.en}</Typography.Text>
                {e.ur && <div><Typography.Text type="secondary">{e.ur}</Typography.Text></div>}
              </div>
            </Flex>
          </li>
        ))}
      </ol>
      {busy && <Typography.Text type="secondary"><Spin size="small" /> Aur sentences ban rahe hain…</Typography.Text>}
      {error && <Typography.Text type="danger">{error} <a onClick={() => { setError(null); setN(n) }}>Retry</a></Typography.Text>}
    </div>
  )
}

function Practice({ p, goal, mode, onProgress }) {
  const { message } = App.useApp()
  const voice = useVoiceInput()
  const [text, setText] = useState('')
  const [said, setSaid] = useState('')
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState(null)
  const [failed, setFailed] = useState('')
  const [clip, setClip] = useState(null)
  const canSpeak = mode !== 'type'
  const canType = mode !== 'speak'

  const check = async (sentence = text) => {
    if (!sentence.trim()) return
    setChecking(true)
    setFailed('')
    setResult(null)
    try {
      const r = await api.checkPattern(p.id, sentence)
      setSaid(sentence)
      setResult(r)
      speaker.speak(r.spoken_feedback)
      onProgress(p.id, r.progress)
      if (r.correct) setText('')
    } catch (e) {
      message.error(e.message)
      setFailed(sentence)
    } finally {
      setChecking(false)
    }
  }
  const speak = async () => {
    setResult(null)
    try {
      const { text: heard, url } = await voice.listen({ source: 'patterns', hint: `${p.formula}. ${p.examples[0].en}` })
      if (!heard) {
        api.deleteRecording(url)
        return message.info('Kuch sunai nahi diya – dobara try karein.')
      }
      if (clip?.url && clip.url !== url) api.deleteRecording(clip.url)
      setClip({ text: heard, url })
      check(heard)
    } catch (e) {
      message.error(e.message)
    }
  }

  return (
    <Card size="small" className="pattern-practice"
      title={<Flex justify="space-between" align="center"><span>Ab aap ki baari – is pattern se apna jumla banayein</span>
        <Tag color={p.correct >= goal ? 'green' : 'blue'}>{p.correct}/{goal} sahi</Tag></Flex>}>
      <Flex gap={10} align="center">
        {canSpeak && <MicButton size={canType ? 'middle' : 'large'} label={!canType} state={voice.state} level={voice.level}
          onStart={speak} onStop={voice.stop} disabled={checking} />}
        {canType && (
          <>
            <Input size="large" value={text} onChange={(e) => setText(e.target.value)} onPressEnter={() => check()}
              placeholder={`e.g. ${p.examples[0].en}`} disabled={checking} />
            <Button type="primary" size="large" icon={<SendOutlined />} loading={checking} onClick={() => check()}>Check</Button>
          </>
        )}
        {!canType && checking && <Typography.Text type="secondary"><Spin size="small" /> Checking…</Typography.Text>}
      </Flex>
      {clip && canSpeak && (
        <Flex gap={10} align="center" wrap style={{ marginTop: 10, background: '#f6f8ff', borderRadius: 8, padding: '8px 12px' }}>
          <VoiceClip url={clip.url} />
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>AI ne suna:</Typography.Text>
          <Typography.Text>“{clip.text}”</Typography.Text>
        </Flex>
      )}
      {result && (
        <Alert style={{ marginTop: 12 }} showIcon type={result.correct ? 'success' : 'warning'}
          title={result.correct ? (p.correct >= goal ? `Sahi! Ye pattern aa gaya 🎉` : 'Sahi! 👏') : result.follows ? 'Pattern theek, grammar thori theek karein' : 'Pattern use nahi hua'}
          description={
            <div>
              {!result.correct && result.corrected && <div><b>Better:</b> <Diff said={said} better={result.corrected} /> <SpeakButton text={result.corrected} /></div>}
              {result.correct && result.tip && <div><b>Tip:</b> <Diff said={said} better={result.tip} /></div>}
              <div style={{ marginTop: 4 }}>{result.explanation}</div>
            </div>
          } />
      )}
      {failed && !checking && (
        <Alert style={{ marginTop: 12 }} type="error" showIcon title="Jawab nahi aaya – aap ka jumla mehfooz hai"
          action={<Button type="primary" size="small" icon={<ReloadOutlined />} onClick={() => check(failed)}>Dobara check karo</Button>} />
      )}
    </Card>
  )
}

function PatternView({ p, goal, mode, onProgress, isToday, onRead }) {
  return (
    <Card className="pattern-card" styles={{ body: { padding: 20 } }}>
      <Flex gap={6} align="center" wrap style={{ marginBottom: 10 }}>
        {isToday && <Tag color="purple">Aaj ka pattern</Tag>}
        <Tag color="geekblue">{p.level} · {LEVEL_NAMES[p.level]}</Tag>
        <Tag>{p.group}</Tag>
        {p.learned && <Tag color="green" icon={<CheckCircleFilled />}>Seekh liya</Tag>}
        <Button size="small" style={{ marginLeft: 'auto' }} type={p.read ? 'primary' : 'default'} ghost={p.read} icon={<CheckOutlined />}
          onClick={() => onRead(p, !p.read)}>{p.read ? 'Parh liya' : 'Parh liya?'}</Button>
      </Flex>
      <Formula text={p.formula} />
      <Row gutter={16} style={{ marginTop: 16 }}>
        <Col xs={24} md={12}>
          <Typography.Text type="secondary">Matlab</Typography.Text>
          <Typography.Paragraph style={{ fontSize: 16, marginBottom: 8 }}>{p.meaning}</Typography.Paragraph>
        </Col>
        <Col xs={24} md={12}>
          <Typography.Text type="secondary">Kab istemal karein</Typography.Text>
          <Typography.Paragraph style={{ fontSize: 15, marginBottom: 8 }}>{p.use}</Typography.Paragraph>
        </Col>
      </Row>
      <Examples key={p.id} p={p} />
      <div style={{ marginTop: 16 }}>
        <Practice key={p.id} p={p} goal={goal} mode={mode} onProgress={onProgress} />
      </div>
    </Card>
  )
}

export default function Patterns({ settings }) {
  const mode = settings.input_mode || 'speak'
  const { data, setData, error, reload } = useLoad(api.patterns)
  const [openId, setOpenId] = useState(null)
  const [group, setGroup] = useState('all')
  const [hideRead, setHideRead] = useState(() => localStorage.getItem('tp-pat-hide') === '1')
  const { message } = App.useApp()
  const onRead = async (p, read) => {
    setData((d) => ({ ...d, patterns: d.patterns.map((x) => (x.id === p.id ? { ...x, read } : x)) }))
    try {
      await api.markRead('pattern', [p.id], read)
    } catch (e) {
      message.error(e.message)
      reload()
    }
  }

  if (error) {
    return <div className="page"><Alert type="error" showIcon title="Patterns load nahi hue" description={error}
      action={<Button onClick={reload}>Retry</Button>} /></div>
  }
  if (!data) return <Flex justify="center" style={{ padding: 80 }}><Spin size="large" /></Flex>

  const onProgress = (id, n) => setData((d) => ({
    ...d, patterns: d.patterns.map((p) => (p.id === id ? { ...p, correct: n, learned: n >= d.goal } : p)),
  }))
  const shownId = openId || data.today
  const shown = data.patterns.find((p) => p.id === shownId)
  const learned = data.patterns.filter((p) => p.learned).length
  const open = (id) => { setOpenId(id); window.scrollTo({ top: 0, behavior: 'smooth' }) }

  return (
    <div className="page">
      <Flex justify="space-between" align="center" wrap gap={12}>
        <Typography.Title level={2} style={{ margin: 0 }}>Sentence Patterns</Typography.Title>
        <Flex align="center" gap={10} style={{ minWidth: 220 }}>
          <Typography.Text type="secondary" style={{ whiteSpace: 'nowrap' }}>{learned} / {data.patterns.length} seekh liye</Typography.Text>
          <Progress percent={Math.round((learned / data.patterns.length) * 100)} size="small" showInfo={false} />
        </Flex>
      </Flex>
      <Typography.Paragraph type="secondary" style={{ marginTop: 6 }}>
        Roz ek naya formula. Pehle formula aur matlab samjhein, examples sunein, phir is se <b>{data.goal} apne jumle</b> banayein –
        bol kar ya likh kar. AI check karta hai ke pattern sahi lagaya aur grammar theek hai.
      </Typography.Paragraph>

      {openId && openId !== data.today && (
        <Button type="link" style={{ paddingLeft: 0 }} onClick={() => setOpenId(null)}>← Aaj ke pattern par wapas</Button>
      )}
      {shown ? <PatternView p={shown} goal={data.goal} mode={mode} onProgress={onProgress} isToday={shown.id === data.today} onRead={onRead} />
        : <Empty />}

      <Typography.Title level={4} style={{ marginTop: 28 }}>Sab patterns</Typography.Title>
      <Checkbox checked={hideRead} style={{ marginBottom: 10 }}
        onChange={(e) => { setHideRead(e.target.checked); localStorage.setItem('tp-pat-hide', e.target.checked ? '1' : '0') }}>
        Parhe hue patterns chhupayen ({data.patterns.filter((p) => p.read).length})
      </Checkbox>
      <Flex gap={6} wrap style={{ marginBottom: 12 }}>
        {['all', ...new Set(data.patterns.map((p) => p.group))].map((g) => {
          const ps = g === 'all' ? data.patterns : data.patterns.filter((p) => p.group === g)
          return (
            <Button key={g} size="small" type={group === g ? 'primary' : 'default'} onClick={() => setGroup(g)}>
              {g === 'all' ? 'Sab' : g} ({ps.filter((p) => p.learned).length}/{ps.length})
            </Button>
          )
        })}
      </Flex>
      <Collapse key={group} defaultActiveKey={group === 'all' ? [shown?.level] : Object.keys(LEVEL_NAMES)} items={Object.keys(LEVEL_NAMES).map((lv) => {
        const ps = data.patterns.filter((p) => p.level === lv && (group === 'all' || p.group === group) && !(hideRead && p.read && p.id !== shownId))
        if (!ps.length) return null
        return {
          key: lv,
          label: <span><b>{lv}</b> · {LEVEL_NAMES[lv]} <Typography.Text type="secondary">({ps.filter((p) => p.learned).length}/{ps.length})</Typography.Text></span>,
          children: ps.map((p) => (
            <Flex key={p.id} className={`pattern-row ${p.id === shownId ? 'active' : ''}`} align="center" gap={10} wrap onClick={() => open(p.id)}>
              {p.learned ? <CheckCircleFilled title="Seekh liya" style={{ color: '#389e0d' }} />
                : p.read ? <EyeOutlined title="Parh liya" style={{ color: '#3b5bdb' }} /> : <span className="pattern-dot" />}
              <Formula text={p.formula} size="small" />
              <Typography.Text type="secondary" style={{ marginLeft: 'auto' }}>{p.meaning}</Typography.Text>
            </Flex>
          )),
        }
      }).filter(Boolean)} />
    </div>
  )
}

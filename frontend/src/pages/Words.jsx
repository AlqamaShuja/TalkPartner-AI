import { CheckCircleFilled, ReloadOutlined, RocketOutlined, SendOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Empty, Flex, Input, Progress, Select, Spin, Tag, Typography } from 'antd'
import { useState } from 'react'
import { api } from '../api'
import { speaker } from '../audio'
import MicButton from '../components/MicButton'
import { useVoiceInput } from '../hooks'
import SpeakButton from '../components/SpeakButton'
import VoiceClip from '../components/VoiceClip'
import Diff from '../components/Diff'

/** "Say it like a pro": a richer B2/C1 version of the learner's sentence + the new expressions. */
function ProVersion({ data }) {
  if (data === 'loading') {
    return (
      <div className="pro-box">
        <Typography.Text type="secondary"><Spin size="small" /> Writing the pro version (10–40 sec)…</Typography.Text>
      </div>
    )
  }
  if (!data?.natural) return null
  return (
    <div className="pro-box">
      <Flex align="center" gap={8} style={{ marginBottom: 6 }}>
        <RocketOutlined style={{ color: 'var(--tp-violet)' }} />
        <Typography.Text strong style={{ color: 'var(--tp-violet)' }}>Speak like a pro (B2 / C1)</Typography.Text>
      </Flex>
      <Flex align="start" gap={6}>
        <SpeakButton text={data.natural} opts={{ speed: 0.9 }} />
        <Typography.Text style={{ fontSize: 16 }}>“{data.natural}”</Typography.Text>
      </Flex>
      {data.phrases?.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>New expressions – you can also say it like this:</Typography.Text>
          {data.phrases.map((p) => (
            <Flex key={p.phrase} align="center" gap={8} wrap className="pro-phrase">
              <SpeakButton text={p.phrase} opts={{ speed: 0.85 }} />
              <Typography.Text strong>{p.phrase}</Typography.Text>
              <Tag color={p.level === 'C1' || p.level === 'C2' ? 'magenta' : 'purple'}>{p.level}</Tag>
              <Typography.Text type="secondary">instead of “{p.instead_of}”</Typography.Text>
              <Typography.Text>– {p.meaning}</Typography.Text>
            </Flex>
          ))}
        </div>
      )}
    </div>
  )
}

function WordCard({ w, review, onDone, mode }) {
  const { message } = App.useApp()
  const voice = useVoiceInput()
  const [sentence, setSentence] = useState('')
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState(null)
  const [pro, setPro] = useState(null)
  const [failed, setFailed] = useState('') // sentence whose check got no answer – can be resent
  const [said, setSaid] = useState('')
  const [done, setDone] = useState(w.done_today)
  const [clip, setClip] = useState(null) // { text, url } of the last spoken try
  const canSpeak = mode !== 'type'
  const canType = mode !== 'speak'

  const check = async (text = sentence) => {
    if (!text.trim()) return
    setChecking(true)
    setFailed('')
    try {
      const r = await api.checkWord(w.id, text)
      setResult(r)
      setSaid(text)
      setPro('loading')
      api.upgradeWord(w.word, text).then(setPro).catch(() => setPro(null))
      speaker.speak(r.spoken_feedback)
      if (r.correct && !done) {
        setDone(true)
        onDone()
      }
    } catch (e) {
      message.error(e.message)
      setFailed(text)
    } finally {
      setChecking(false)
    }
  }

  const speakSentence = async () => {
    try {
      setResult(null)
      setPro(null)
      setFailed('')
      const { text, url } = await voice.listen({ source: 'words', hint: `A sentence using the word "${w.word}". For example: ${w.example}` })
      if (!text) {
        api.deleteRecording(url) // nothing useful in it
        return message.info('Nothing was heard – please try again.')
      }
      // one recording per word: the new take replaces the old one (file deleted too)
      if (clip?.url && clip.url !== url) api.deleteRecording(clip.url)
      setClip({ text, url })
      setSentence(text)
      check(text)
    } catch (e) {
      message.error(e.message)
    }
  }

  return (
    <Card style={{ marginBottom: 14 }} styles={{ body: { padding: 18 } }}>
      <Flex justify="space-between" align="start" gap={12} wrap>
        <div>
          <Flex align="center" gap={8} wrap>
            <Typography.Title level={3} style={{ margin: 0 }}>{w.word}</Typography.Title>
            <SpeakButton text={`${w.word}. ${w.example}`} opts={{ speed: 0.85 }} size="middle" />
            {w.pos && <Tag>{w.pos}</Tag>}
            <Tag color="geekblue">{w.level}</Tag>
            {review && <Tag color="purple">review</Tag>}
            {done && <CheckCircleFilled style={{ color: 'var(--tp-green)', fontSize: 18 }} />}
          </Flex>
          {w.pronunciation && <Typography.Text type="secondary">/{w.pronunciation}/</Typography.Text>}
        </div>
      </Flex>
      <div style={{ margin: '10px 0' }}>
        <div><Typography.Text strong>Meaning: </Typography.Text>{w.meaning_en}</div>
        <div style={{ marginTop: 4 }}>
          <Typography.Text strong>Example: </Typography.Text>
          <Typography.Text italic>{w.example}</Typography.Text>
        </div>
      </div>

      <Typography.Text type="secondary" style={{ fontSize: 13 }}>
        Now {mode === 'speak' ? 'say' : mode === 'type' ? 'write' : 'say or write'} your own sentence with this word:
      </Typography.Text>
      <Flex gap={10} align="center" style={{ marginTop: 6 }}>
        {canSpeak && (
          <MicButton size={canType ? 'middle' : 'large'} label={!canType} state={voice.state} level={voice.level}
            onStart={speakSentence} onStop={voice.stop} disabled={checking} />
        )}
        {canType && (
          <>
            <Input
              value={sentence}
              onChange={(e) => setSentence(e.target.value)}
              onPressEnter={() => check()}
              placeholder={`Make a sentence with “${w.word}”…`}
              size="large"
            />
            <Button type="primary" size="large" icon={<SendOutlined />} loading={checking} onClick={() => check()}>Check</Button>
          </>
        )}
        {!canType && checking && <Typography.Text type="secondary"><Spin size="small" /> Checking…</Typography.Text>}
      </Flex>

      {clip && canSpeak && (
        <Flex gap={10} align="center" wrap style={{ marginTop: 10, background: 'var(--tp-soft)', borderRadius: 8, padding: '8px 12px' }}>
          <VoiceClip url={clip.url} />
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>The AI heard:</Typography.Text>
          <Typography.Text style={{ fontSize: 15 }}>“{clip.text}”</Typography.Text>
        </Flex>
      )}

      {result && (
        <Alert
          style={{ marginTop: 12 }}
          type={result.correct ? 'success' : 'warning'}
          showIcon
          title={result.correct ? 'Correct! 👏' : 'Almost – a small fix needed'}
          description={
            <div>
              {!result.correct && result.corrected && <div><b>Better:</b> <Diff said={said} better={result.corrected} /></div>}
              {result.correct && result.tip && <div><b>Tip:</b> <Diff said={said} better={result.tip} /></div>}
              <div style={{ marginTop: 4 }}>{result.explanation}</div>
            </div>
          }
        />
      )}
      {failed && !checking && (
        <Alert style={{ marginTop: 12 }} type="error" showIcon
          title="No answer came – your sentence is saved"
          action={<Button type="primary" size="small" icon={<ReloadOutlined />} onClick={() => check(failed)}>Check again</Button>} />
      )}
      {result && <ProVersion data={pro} />}
    </Card>
  )
}

const LEVEL_NAMES = { A1: 'Beginner', A2: 'Elementary', B1: 'Intermediate', B2: 'Upper-intermediate', C1: 'Advanced' }

/** Level of new words; changing it swaps the words not practised yet. */
function WordLevel({ today, settings, refresh }) {
  const { message } = App.useApp()
  const [busy, setBusy] = useState(false)
  const value = settings.word_level && settings.word_level !== 'auto' ? settings.word_level : 'auto'
  const change = async (level) => {
    setBusy(true)
    try {
      await api.setWordLevel(level)
      message.success('Words changed – the ones you already practised stay')
      refresh()
    } catch (e) {
      message.error(e.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Flex align="center" gap={8}>
      <Typography.Text type="secondary">Word level:</Typography.Text>
      <Select size="small" value={value} loading={busy} disabled={busy} onChange={change} style={{ width: 210 }}
        options={[
          { value: 'auto', label: `My level (${settings.level})` },
          ...Object.entries(LEVEL_NAMES).map(([k, v]) => ({ value: k, label: `${k} – ${v}` })),
        ]} />
      {!busy && today.new_words.some((w) => !w.done_today && w.level !== today.word_level) && (
        <Button size="small" type="primary" ghost onClick={() => change(value)}>Make the rest {today.word_level} words</Button>
      )}
      {busy && <Typography.Text type="secondary" style={{ fontSize: 12 }}>making new words…</Typography.Text>}
    </Flex>
  )
}

export default function Words({ today, todayLoading, refresh, go, settings }) {
  const mode = settings.input_mode || 'speak'
  const [, force] = useState(0)
  if (todayLoading && !today) return <Flex justify="center" style={{ padding: 80 }}><Spin size="large" /></Flex>
  if (!today) return null

  const all = [...today.new_words, ...today.review_words]
  const done = all.filter((w) => w.done_today).length
  const markDone = (w) => {
    w.done_today = true
    force((n) => n + 1)
  }

  return (
    <div className="page">
      <Flex justify="space-between" align="center" wrap gap={12}>
        <div>
          <Typography.Title level={2} style={{ margin: 0 }}>{today.past ? 'Words' : "Today's words"}</Typography.Title>
          <Typography.Text type="secondary">
            Listen to each word 🔊, understand the meaning, then say your own sentence. If there is a mistake, the AI fixes and explains it.
          </Typography.Text>
        </div>
        {!today.past && <WordLevel today={today} settings={settings} refresh={refresh} />}
        <Flex vertical align="end" style={{ minWidth: 160 }}>
          <Typography.Text>{done} / {all.length} done</Typography.Text>
          <Progress percent={all.length ? Math.round((done / all.length) * 100) : 0} size="small" />
        </Flex>
      </Flex>

      <div style={{ marginTop: 20 }}>
        {all.length === 0 && <Empty description="No words for this day" />}
        {today.new_words.map((w) => <WordCard key={w.id} w={w} mode={mode} onDone={() => markDone(w)} />)}
      </div>

      <Flex justify="end" gap={8}>
        <Button onClick={refresh}>Refresh</Button>
        <Button type="primary" onClick={() => go('reading')}>Next: Reading →</Button>
      </Flex>
    </div>
  )
}

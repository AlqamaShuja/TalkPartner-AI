import { ReloadOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Flex, Progress, Segmented, Spin, Table, Typography } from 'antd'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { speaker } from '../audio'
import MicButton from '../components/MicButton'
import WordPopover from '../components/WordPopover'
import VoiceClip from '../components/VoiceClip'
import { useLoad, useSpeakerState, useVoiceInput } from '../hooks'
import SpeakButton from '../components/SpeakButton'

const clean = (t) => t.toLowerCase().replace(/[^a-z0-9'-]/g, '')

export default function Reading({ go, today }) {
  const { message } = App.useApp()
  const { data, setData, error, loading, reload } = useLoad(() => api.reading(today.day), [today.day])
  const voice = useVoiceInput()
  const sp = useSpeakerState()
  const [result, setResult] = useState(null)
  const [spoken, setSpoken] = useState('')
  const [clipUrl, setClipUrl] = useState('')
  const [renewing, setRenewing] = useState(false)
  const [length, setLength] = useState(null)
  useEffect(() => { api.settings().then((s) => setLength(s.reading_length || 'medium')).catch(() => {}) }, [])

  const hard = useMemo(() => {
    const m = new Map()
    data?.hard_words?.forEach((h) => m.set(clean(h.word), h))
    return m
  }, [data])
  // words from earlier days (Word Bank) that the passage brings back for revision
  const review = useMemo(() => {
    const m = new Map()
    data?.review_words?.forEach((r) => (r.forms?.length ? r.forms : [r.word]).forEach((f) => m.set(clean(f), r)))
    return m
  }, [data])

  if (loading) {
    return (
      <Flex vertical align="center" gap={12} style={{ padding: 80 }}>
        <Spin size="large" />
        <Typography.Text type="secondary">Writing the paragraph (first time 10–20 seconds)…</Typography.Text>
      </Flex>
    )
  }
  if (error) {
    return <div className="page"><Alert type="error" showIcon title="Could not load the reading" description={error}
      action={<Button onClick={reload}>Retry</Button>} /></div>
  }

  const tokens = result ? result.tokens : data.text.split(/(\s+)/).filter((t) => t.trim()).map((t) => ({ text: t }))
  const sentenceOf = (i) => tokens.slice(Math.max(0, i - 8), i + 8).map((t) => t.text).join(' ')

  const changeLength = async (v) => {
    setLength(v)
    try {
      await api.saveSettings({ reading_length: v })
    } catch (e) {
      message.error(e.message)
      return
    }
    renew()
  }

  const renew = async () => {
    speaker.stop()
    setRenewing(true)
    try {
      setData(await api.newReading(today.day))
      setResult(null)
    } catch (e) {
      message.error(`No new paragraph – the old one is kept. ${e.message}`)
    } finally {
      setRenewing(false)
    }
  }

  const readAloud = async () => {
    setResult(null)
    try {
      const { text, url } = await voice.listen({ source: 'reading', silenceMs: 3000, maxMs: 180000, noSpeechMs: 12000 })
      if (!text) return message.info('Nothing was heard – check your mic and try again.')
      setSpoken(text)
      setClipUrl(url)
      const r = await api.checkReading(data.text, text, today.day)
      setResult(r)
      speaker.speak(r.accuracy >= 90 ? 'Excellent reading! Very clear.' : r.accuracy >= 70
        ? 'Good job! Practise the red words once more.' : "Nice try! Listen to it once, then read again slowly.")
    } catch (e) {
      message.error(e.message)
    }
  }

  return (
    <div className="page">
      <Flex justify="space-between" align="center" wrap gap={12}>
        <Typography.Title level={2} style={{ margin: 0 }}>Reading aloud</Typography.Title>
        <Flex gap={8} align="center" wrap>
          {length && (
            <Segmented value={length} onChange={changeLength} disabled={renewing || voice.state !== 'idle'}
              options={[{ label: 'Short', value: 'short' }, { label: 'Medium', value: 'medium' },
                { label: 'Long', value: 'long' }]} />
          )}
          <Button icon={<ReloadOutlined />} loading={renewing} disabled={voice.state !== 'idle'} onClick={renew}>
            {renewing ? 'Writing a new one…' : 'New paragraph'}
          </Button>
        </Flex>
      </Flex>
      <Typography.Text type="secondary">
        Listen with 🔊 first, then press 🎤 and read aloud. Click any word to see its meaning.
        <b> Bold underlined</b> words are the difficult ones,
        and <span className="rw review" style={{ cursor: 'default' }}>green</span> words come back from your Word Bank.
      </Typography.Text>

      <Card style={{ marginTop: 16 }}>
        <Typography.Title level={4} style={{ marginTop: 0 }}>{data.title}</Typography.Title>
        <div className="reading-text">
          {tokens.map((t, i) => {
            const key = clean(t.text)
            const r = review.get(key)
            const h = hard.get(key) || r
            const cls = ['rw', r ? 'review' : h ? 'hard' : '', result ? (t.ok ? 'ok-read' : 'missed') : ''].join(' ')
            return (
              <span key={i}>
                <WordPopover word={key || t.text} context={sentenceOf(i)} known={h ? { word: h.word, ...h } : undefined}>
                  <span className={cls}>{t.text}</span>
                </WordPopover>{' '}
              </span>
            )
          })}
        </div>

      </Card>

      {/* stays at the bottom of the screen while the passage scrolls, so the buttons are always in reach */}
      <div className="reading-bar">
        <Flex gap={14} align="center" wrap>
          <SpeakButton text={data.text} opts={{ speed: 0.85 }} size="large" type="default">
            {sp.text === data.text && sp.status === 'playing' ? 'Stop' : sp.text === data.text && sp.status === 'loading' ? 'Loading…' : 'Listen'}
          </SpeakButton>
          <SpeakButton text={data.text} opts={{ speed: 0.65 }} size="large" type="text">Slow</SpeakButton>
          <MicButton state={voice.state} level={voice.level} onStart={readAloud} onStop={voice.stop} disabled={renewing} />
          {result && (
            <Flex gap={10} align="center" style={{ marginLeft: 'auto' }}>
              <Progress type="circle" percent={result.accuracy} size={44} />
              <Button icon={<ReloadOutlined />} onClick={() => setResult(null)}>Clear marks</Button>
            </Flex>
          )}
        </Flex>
      </div>

      {result && (
        <Card style={{ marginTop: 16 }}>
          <Flex gap={24} align="center" wrap>
            <Progress type="circle" percent={result.accuracy} size={90} />
            <div style={{ flex: 1, minWidth: 240 }}>
              <Flex gap={8} align="center"><Typography.Text strong>The AI heard:</Typography.Text><VoiceClip url={clipUrl} label="My reading" /></Flex>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 6 }}>{spoken}</Typography.Paragraph>
              {result.missed.length > 0 && (
                <Typography.Text>
                  Practise these words (red): <b>{result.missed.slice(0, 15).join(', ')}</b>
                </Typography.Text>
              )}
            </div>
          </Flex>
        </Card>
      )}

      {data.review_words?.length > 0 && (
        <Card title="Revision – words from your Word Bank" style={{ marginTop: 16 }}>
          <Typography.Text type="secondary">You learned these on earlier days. Do you still remember them?</Typography.Text>
          <Table
            size="small"
            pagination={false}
            rowKey="word"
            style={{ marginTop: 8 }}
            dataSource={data.review_words}
            columns={[
              {
                title: 'Word', dataIndex: 'word', width: 160,
                render: (w) => <SpeakButton as="link" text={w} opts={{ speed: 0.85 }}>{w}</SpeakButton>,
              },
              { title: 'Meaning', dataIndex: 'meaning_en' },
            ]}
          />
        </Card>
      )}

      <Card title="Difficult words" style={{ marginTop: 16 }}>
        <Table
          size="small"
          pagination={false}
          rowKey="word"
          dataSource={data.hard_words}
          locale={{ emptyText: 'No list – press “New paragraph” above' }}
          columns={[
            {
              title: 'Word', dataIndex: 'word', width: 160,
              render: (w) => <SpeakButton as="link" text={w} opts={{ speed: 0.85 }}>{w}</SpeakButton>,
            },
            { title: 'Meaning', dataIndex: 'meaning_en' },
          ]}
        />
      </Card>

      <Flex justify="end" style={{ marginTop: 16 }}>
        <Button type="primary" onClick={() => go('topic')}>Next: Topic Talk →</Button>
      </Flex>
    </div>
  )
}

import { ReloadOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Flex, Progress, Spin, Table, Typography } from 'antd'
import { useMemo, useState } from 'react'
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

  const hard = useMemo(() => {
    const m = new Map()
    data?.hard_words?.forEach((h) => m.set(clean(h.word), h))
    return m
  }, [data])

  if (loading) {
    return (
      <Flex vertical align="center" gap={12} style={{ padding: 80 }}>
        <Spin size="large" />
        <Typography.Text type="secondary">Paragraph ban raha hai (pehli baar 10–20 second)…</Typography.Text>
      </Flex>
    )
  }
  if (error) {
    return <div className="page"><Alert type="error" showIcon title="Reading load nahi hui" description={error}
      action={<Button onClick={reload}>Retry</Button>} /></div>
  }

  const tokens = result ? result.tokens : data.text.split(/(\s+)/).filter((t) => t.trim()).map((t) => ({ text: t }))
  const sentenceOf = (i) => tokens.slice(Math.max(0, i - 8), i + 8).map((t) => t.text).join(' ')

  const renew = async () => {
    speaker.stop()
    setRenewing(true)
    try {
      setData(await api.newReading(today.day))
      setResult(null)
    } catch (e) {
      message.error(`Naya paragraph nahi bana, purana waisa hi hai. ${e.message}`)
    } finally {
      setRenewing(false)
    }
  }

  const readAloud = async () => {
    setResult(null)
    try {
      const { text, url } = await voice.listen({ source: 'reading', silenceMs: 3000, maxMs: 180000, noSpeechMs: 12000 })
      if (!text) return message.info('Kuch sunai nahi diya – mic check karein aur dobara try karein.')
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
        <Button icon={<ReloadOutlined />} loading={renewing} disabled={voice.state !== 'idle'} onClick={renew}>
          {renewing ? 'Naya ban raha hai…' : 'Naya paragraph'}
        </Button>
      </Flex>
      <Typography.Text type="secondary">
        Pehle 🔊 se suniye, phir 🎤 daba kar zor se padhiye. Kisi bhi word par click karein to uska matlab aayega.
        <b> Bold underline</b> wale mushkil words hain.
      </Typography.Text>

      <Card style={{ marginTop: 16 }}>
        <Typography.Title level={4} style={{ marginTop: 0 }}>{data.title}</Typography.Title>
        <div className="reading-text">
          {tokens.map((t, i) => {
            const key = clean(t.text)
            const h = hard.get(key)
            const cls = ['rw', h ? 'hard' : '', result ? (t.ok ? 'ok-read' : 'missed') : ''].join(' ')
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
              <Flex gap={8} align="center"><Typography.Text strong>AI ne suna:</Typography.Text><VoiceClip url={clipUrl} label="My reading" /></Flex>
              <Typography.Paragraph type="secondary" style={{ marginBottom: 6 }}>{spoken}</Typography.Paragraph>
              {result.missed.length > 0 && (
                <Typography.Text>
                  In words ki practice karein (red): <b>{result.missed.slice(0, 15).join(', ')}</b>
                </Typography.Text>
              )}
            </div>
          </Flex>
        </Card>
      )}

      <Card title="Difficult words" style={{ marginTop: 16 }}>
        <Table
          size="small"
          pagination={false}
          rowKey="word"
          dataSource={data.hard_words}
          locale={{ emptyText: 'List nahi bani – upar “Naya paragraph” dabayen' }}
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

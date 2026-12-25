import { ArrowLeftOutlined, CheckCircleFilled, CloseCircleFilled, RightOutlined, SoundOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Col, Flex, Progress, Row, Spin, Tabs, Tag, Typography } from 'antd'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { speaker } from '../audio'
import MicButton from '../components/MicButton'
import SpeakButton from '../components/SpeakButton'
import VoiceClip from '../components/VoiceClip'
import { useLoad, useVoiceInput } from '../hooks'

const QUIZ_LEN = 10
const ED = { t: '/t/  workt', d: '/d/  playd', id: '/id/  WAN-tid' }
const shuffle = (xs) => xs.map((x) => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1])
const sayLine = (w) => `The word is ${w}.`

/* ---------------------------------------------------------------- 1. learn */
function Word({ w, tip }) {
  return (
    <Flex vertical gap={2} align="center" style={{ flex: 1, minWidth: 0 }}>
      <Flex gap={2} align="center">
        <SpeakButton as="tag" text={w} opts={{ speed: 0.8 }}>{w}</SpeakButton>
        <SpeakButton text={w} opts={{ speed: 0.5 }} type="link" size="small" style={{ fontSize: 12, padding: 0 }}>slow</SpeakButton>
      </Flex>
      {tip && <Typography.Text type="secondary" style={{ fontSize: 12, textAlign: 'center' }}>{tip}</Typography.Text>}
    </Flex>
  )
}

function Learn({ u }) {
  return (
    <div>
      <Card size="small" title="How to say it – step by step" style={{ marginBottom: 12 }}>
        <ol className="pron-steps">{u.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      </Card>
      <Row gutter={12}>
        <Col xs={24} md={12}>
          <Alert type="success" showIcon title="Check yourself" description={u.check} style={{ marginBottom: 12, height: 'calc(100% - 12px)' }} />
        </Col>
        <Col xs={24} md={12}>
          <Alert type="warning" showIcon title="Common mistake" description={u.mistake} style={{ marginBottom: 12, height: 'calc(100% - 12px)' }} />
        </Col>
      </Row>
      {u.kind === 'pairs' && (
        <>
          <Typography.Text type="secondary">
            Listen to each pair – first normal, then <b>slow</b>. Under each word: how to hold your mouth.
          </Typography.Text>
          <div className="pron-pairs">
            {u.pairs.map((p) => (
              <Flex key={p.a} gap={8} align="start" justify="center" className="pron-pair">
                <Word w={p.a} tip={u.a_tip} />
                <Typography.Text type="secondary" style={{ paddingTop: 2, whiteSpace: 'nowrap' }}>vs</Typography.Text>
                <Word w={p.b} tip={u.b_tip} />
              </Flex>
            ))}
          </div>
        </>
      )}
      {u.kind === 'ed' && (
        <Row gutter={12}>
          {Object.entries(ED).map(([k, label]) => (
            <Col xs={24} md={8} key={k}>
              <Card size="small" title={label} style={{ marginBottom: 12 }}>
                <Flex wrap gap={6}>
                  {u.words.filter((w) => w.sound === k).map((w) => <Word key={w.word} w={w.word} />)}
                </Flex>
              </Card>
            </Col>
          ))}
        </Row>
      )}
      {u.kind === 'words' && (
        <div className="pron-pairs">
          {u.words.map((w) => (
            <Flex key={w.word} gap={8} align="center" className="pron-pair">
              <Word w={w.word} />
              <Typography.Text type="secondary">/{w.say}/</Typography.Text>
            </Flex>
          ))}
        </div>
      )}
      <Typography.Title level={5} style={{ marginTop: 20 }}>Practise in sentences</Typography.Title>
      {u.sentences.map((s) => (
        <Flex key={s} gap={6} align="center" style={{ marginBottom: 6 }}>
          <SpeakButton text={s} opts={{ speed: 0.85 }} /><Typography.Text style={{ fontSize: 16 }}>{s}</Typography.Text>
        </Flex>
      ))}
    </div>
  )
}

/* ---------------------------------------------------------------- 2. ear training */
function makeQuiz(u) {
  if (u.kind === 'pairs') {
    return Array.from({ length: QUIZ_LEN }, () => {
      const p = u.pairs[Math.floor(Math.random() * u.pairs.length)]
      const play = Math.random() < 0.5 ? p.a : p.b
      return { play, answer: play, options: [p.a, p.b] }
    })
  }
  return shuffle(u.words).slice(0, QUIZ_LEN).map((w) => ({ play: w.word, show: w.word, answer: w.sound, options: Object.keys(ED) }))
}

function Quiz({ u, onSaved }) {
  const [qs, setQs] = useState(() => makeQuiz(u))
  const [i, setI] = useState(0)
  const [picked, setPicked] = useState(null)
  const [score, setScore] = useState(0)
  const q = qs[i]
  const done = i >= qs.length

  useEffect(() => {
    if (!done) speaker.speak(q.play, { speed: 0.85 })
  }, [i, qs]) // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (o) => {
    if (picked) return
    setPicked(o)
    const right = o === q.answer
    const newScore = score + (right ? 1 : 0)
    setScore(newScore)
    if (i === qs.length - 1) api.savePronQuiz(u.id, newScore, qs.length).then(onSaved).catch(() => {})
  }
  const next = () => { setPicked(null); setI(i + 1) }
  const again = () => { setQs(makeQuiz(u)); setI(0); setScore(0); setPicked(null) }

  if (done) {
    return (
      <Flex vertical align="center" gap={12} style={{ padding: 24 }}>
        <Progress type="circle" percent={Math.round((score / qs.length) * 100)} format={() => `${score}/${qs.length}`} />
        <Typography.Text>{score >= 9 ? 'Well done! Your ears catch this difference.' : 'Not sure yet – listen to the pairs in "Learn" again, then retry.'}</Typography.Text>
        <Button type="primary" onClick={again}>Again (new questions)</Button>
      </Flex>
    )
  }
  return (
    <Flex vertical align="center" gap={16} style={{ padding: '12px 0 4px' }}>
      <Typography.Text type="secondary">Question {i + 1} / {qs.length} · score {score}</Typography.Text>
      <Typography.Title level={4} style={{ margin: 0 }}>
        {u.kind === 'pairs' ? 'Which word did you hear?' : <>How was the -ed in “{q.show}” said?</>}
      </Typography.Title>
      <Button icon={<SoundOutlined />} onClick={() => speaker.speak(q.play, { speed: 0.85 })}>Listen again</Button>
      <Flex gap={12} wrap justify="center">
        {q.options.map((o) => {
          const state = !picked ? '' : o === q.answer ? 'right' : o === picked ? 'wrong' : ''
          return (
            <Button key={o} size="large" className={`pron-option ${state}`} onClick={() => pick(o)}
              icon={state === 'right' ? <CheckCircleFilled /> : state === 'wrong' ? <CloseCircleFilled /> : undefined}>
              {u.kind === 'pairs' ? o : ED[o]}
            </Button>
          )
        })}
      </Flex>
      {picked && (
        <Flex gap={10} align="center" wrap justify="center">
          <Typography.Text strong style={{ color: picked === q.answer ? 'var(--tp-green)' : 'var(--tp-red)' }}>
            {picked === q.answer ? 'Correct!' : `It was “${u.kind === 'pairs' ? q.answer : ED[q.answer]}”.`}
          </Typography.Text>
          {u.kind === 'pairs' && q.options.map((o) => <SpeakButton key={o} as="tag" text={o} opts={{ speed: 0.8 }}>{o}</SpeakButton>)}
          <Button type="primary" onClick={next}>{i === qs.length - 1 ? 'Result' : 'Next'} <RightOutlined /></Button>
        </Flex>
      )}
    </Flex>
  )
}

/* ---------------------------------------------------------------- 3. speak */
function Speak({ u, onSaved }) {
  const { message } = App.useApp()
  const voice = useVoiceInput()
  const words = useMemo(() => (u.kind === 'pairs'
    ? u.pairs.filter((p) => p.speak).flatMap((p) => [p.a, p.b])
    : u.words.filter((w) => w.speak).map((w) => w.word)), [u])
  const [order] = useState(() => shuffle(words))
  const [i, setI] = useState(0)
  const [res, setRes] = useState(null)
  const [clip, setClip] = useState(null)
  const word = order[i % order.length]
  const info = u.words?.find((w) => w.word === word)

  const record = async () => {
    setRes(null)
    try {
      const { text, url } = await voice.listen({ source: 'pron', hint: '' })
      if (!text) {
        api.deleteRecording(url)
        return message.info('Nothing was heard – please try again.')
      }
      if (clip && clip !== url) api.deleteRecording(clip)
      setClip(url)
      setRes(await api.checkPron(u.id, word, text))
      onSaved()
    } catch (e) {
      message.error(e.message)
    }
  }
  const next = () => { setRes(null); setI(i + 1) }

  const verdict = res && {
    ok: { type: 'success', title: `Perfect! The AI heard “${word}”.` },
    other: { type: 'warning', title: `The AI heard “${res.partner}”, not “${word}”.`, desc: 'Listen to both in the Learn tab and check your mouth position again.' },
    extra: { type: 'warning', title: `The AI heard “${res.heard}” – an extra sound came at the start.`, desc: `Start “${word}” straight with its first sound – no i/a before it.` },
    unclear: { type: 'info', title: `The AI heard: “${res.heard}”`, desc: 'Not clear – say the whole sentence a little slower.' },
  }[res.result]

  return (
    <Flex vertical align="center" gap={14} style={{ padding: '8px 0' }}>
      <Typography.Text type="secondary">Say the whole sentence (the AI cannot hear a single word on its own well):</Typography.Text>
      <Typography.Title level={2} style={{ margin: 0 }}>The word is <span className="pron-target">{word}</span>.</Typography.Title>
      {info?.say && <Typography.Text type="secondary">/{info.say}/</Typography.Text>}
      {u.kind === 'pairs' && (() => {
        const p = u.pairs.find((q) => q.a === word || q.b === word)
        return <Typography.Text type="secondary">{p.a === word ? u.a_tip : u.b_tip} – not like “{p.a === word ? p.b : p.a}”</Typography.Text>
      })()}
      <Flex gap={14} align="center">
        <SpeakButton text={sayLine(word)} opts={{ speed: 0.85 }} size="large" type="default">Listen first</SpeakButton>
        <SpeakButton text={word} opts={{ speed: 0.5 }} size="large" type="default">Slow</SpeakButton>
        <MicButton state={voice.state} level={voice.level} onStart={record} onStop={voice.stop} />
      </Flex>
      {verdict && (
        <Alert style={{ width: '100%' }} type={verdict.type} showIcon title={verdict.title} description={verdict.desc}
          action={<Flex vertical gap={6}><VoiceClip url={clip} /><SpeakButton text={sayLine(word)} opts={{ speed: 0.85 }} size="small" type="default">AI</SpeakButton></Flex>} />
      )}
      <Button onClick={next}>Next word <RightOutlined /></Button>
    </Flex>
  )
}

/* ---------------------------------------------------------------- page */
function UnitCard({ u, onOpen }) {
  const p = u.progress
  return (
    <Card hoverable size="small" onClick={onOpen} style={{ height: '100%' }}>
      <Typography.Text strong style={{ fontSize: 16 }}>{u.title}</Typography.Text>
      <Flex gap={6} wrap style={{ marginTop: 8 }}>
        {u.kind !== 'words' && (
          <Tag color={p.quiz_best >= 90 ? 'green' : p.quiz_best != null ? 'gold' : 'default'}>Ear: {p.quiz_best != null ? `${p.quiz_best}%` : '–'}</Tag>
        )}
        {p.to_say > 0 && <Tag color={p.said === p.to_say ? 'green' : p.said ? 'gold' : 'default'}>Spoken: {p.said}/{p.to_say}</Tag>}
      </Flex>
    </Card>
  )
}

export default function Pronunciation() {
  const { data, error, reload } = useLoad(api.pronunciation)
  const [openId, setOpenId] = useState(null)
  useEffect(() => () => speaker.stop(), [])

  if (error) {
    return <div className="page"><Alert type="error" showIcon title="Could not load" description={error}
      action={<Button onClick={reload}>Retry</Button>} /></div>
  }
  if (!data) return <Flex justify="center" style={{ padding: 80 }}><Spin size="large" /></Flex>
  const u = data.find((x) => x.id === openId)

  if (!u) {
    return (
      <div className="page">
        <Typography.Title level={2} style={{ marginTop: 0 }}>Pronunciation</Typography.Title>
        <Typography.Paragraph type="secondary">
          Sounds that are hard for Urdu speakers. Each topic has 3 steps:
          <b> Learn</b> (how to hold your mouth, and listen) → <b>Ear</b> (listen and pick – a difference you can't hear, you can't say)
          → <b>Speak</b> (the AI tells you what it heard). One topic a day, 5 minutes.
        </Typography.Paragraph>
        <Row gutter={[12, 12]}>
          {data.map((x) => <Col xs={12} md={8} key={x.id}><UnitCard u={x} onOpen={() => setOpenId(x.id)} /></Col>)}
        </Row>
      </div>
    )
  }

  const tabs = [
    { key: 'learn', label: '1. Learn', children: <Learn u={u} /> },
    u.kind !== 'words' && { key: 'quiz', label: '2. Ear – listen and pick', children: <Quiz key={u.id} u={u} onSaved={reload} /> },
    u.progress.to_say > 0 && { key: 'speak', label: `${u.kind === 'words' ? '2' : '3'}. Speak`, children: <Speak key={u.id} u={u} onSaved={reload} /> },
  ].filter(Boolean)

  return (
    <div className="page">
      <Button type="link" icon={<ArrowLeftOutlined />} style={{ paddingLeft: 0 }} onClick={() => { speaker.stop(); setOpenId(null) }}>All topics</Button>
      <Typography.Title level={2} style={{ marginTop: 4 }}>{u.title}</Typography.Title>
      <Card><Tabs items={tabs} destroyOnHidden /></Card>
      <Typography.Paragraph type="secondary" style={{ marginTop: 12, fontSize: 13 }}>
        In “Speak” the AI only tells you which word it heard – it is not a perfect test. Compare your own recording with the AI voice,
        one after the other, to hear the real difference.
      </Typography.Paragraph>
    </div>
  )
}

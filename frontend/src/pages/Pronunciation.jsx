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
function Learn({ u }) {
  return (
    <div>
      <Alert type="info" showIcon title="Munh aur zaban kaise rakhein" description={u.how} style={{ marginBottom: 16 }} />
      {u.kind === 'pairs' && (
        <>
          <Typography.Text type="secondary">Har jodi ke dono word suniye – farq sirf ek awaaz ka hai:</Typography.Text>
          <div className="pron-pairs">
            {u.pairs.map((p) => (
              <Flex key={p.a} gap={8} align="center" className="pron-pair">
                <SpeakButton as="tag" text={p.a} opts={{ speed: 0.8 }}>{p.a}</SpeakButton>
                <Typography.Text type="secondary">vs</Typography.Text>
                <SpeakButton as="tag" text={p.b} opts={{ speed: 0.8 }}>{p.b}</SpeakButton>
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
                  {u.words.filter((w) => w.sound === k).map((w) => (
                    <SpeakButton key={w.word} as="tag" text={w.word} opts={{ speed: 0.8 }}>{w.word}</SpeakButton>
                  ))}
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
              <SpeakButton as="tag" text={w.word} opts={{ speed: 0.8 }}>{w.word}</SpeakButton>
              <Typography.Text type="secondary">/{w.say}/</Typography.Text>
            </Flex>
          ))}
        </div>
      )}
      <Typography.Title level={5} style={{ marginTop: 20 }}>Jumlon mein practice</Typography.Title>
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
        <Typography.Text>{score >= 9 ? 'Shabash! Aap ke kaan ye farq pakar lete hain.' : 'Farq abhi pakka nahi – "Seekhein" mein jodiyan dobara suniye, phir try karein.'}</Typography.Text>
        <Button type="primary" onClick={again}>Phir se (naye sawal)</Button>
      </Flex>
    )
  }
  return (
    <Flex vertical align="center" gap={16} style={{ padding: '12px 0 4px' }}>
      <Typography.Text type="secondary">Sawal {i + 1} / {qs.length} · score {score}</Typography.Text>
      <Typography.Title level={4} style={{ margin: 0 }}>
        {u.kind === 'pairs' ? 'Kaunsa word suna?' : <>“{q.show}” ka -ed kaise bola gaya?</>}
      </Typography.Title>
      <Button icon={<SoundOutlined />} onClick={() => speaker.speak(q.play, { speed: 0.85 })}>Dobara suniye</Button>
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
          <Typography.Text strong style={{ color: picked === q.answer ? '#389e0d' : '#cf1322' }}>
            {picked === q.answer ? 'Sahi!' : `Ye “${u.kind === 'pairs' ? q.answer : ED[q.answer]}” tha.`}
          </Typography.Text>
          {u.kind === 'pairs' && q.options.map((o) => <SpeakButton key={o} as="tag" text={o} opts={{ speed: 0.8 }}>{o}</SpeakButton>)}
          <Button type="primary" onClick={next}>{i === qs.length - 1 ? 'Result' : 'Agla'} <RightOutlined /></Button>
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
        return message.info('Kuch sunai nahi diya – dobara try karein.')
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
    ok: { type: 'success', title: `Bilkul sahi! AI ne “${word}” suna.` },
    other: { type: 'warning', title: `AI ne “${res.partner}” suna, “${word}” nahi.`, desc: 'Seekhein tab mein dono suniye aur munh ki position dobara dekhein.' },
    extra: { type: 'warning', title: `AI ne “${res.heard}” suna – shuru mein extra awaaz aa gayi.`, desc: `“${word}” seedha pehli awaaz se shuru karein, pehle koi i/a nahi.` },
    unclear: { type: 'info', title: `AI ne suna: “${res.heard}”`, desc: 'Saaf nahi suna – thora dheere aur poora jumla boliye.' },
  }[res.result]

  return (
    <Flex vertical align="center" gap={14} style={{ padding: '8px 0' }}>
      <Typography.Text type="secondary">Ye poora jumla boliye (sirf akela word AI theek se nahi sun pata):</Typography.Text>
      <Typography.Title level={2} style={{ margin: 0 }}>The word is <span className="pron-target">{word}</span>.</Typography.Title>
      {info?.say && <Typography.Text type="secondary">/{info.say}/</Typography.Text>}
      <Flex gap={14} align="center">
        <SpeakButton text={sayLine(word)} opts={{ speed: 0.85 }} size="large" type="default">Pehle suniye</SpeakButton>
        <MicButton state={voice.state} level={voice.level} onStart={record} onStop={voice.stop} />
      </Flex>
      {verdict && (
        <Alert style={{ width: '100%' }} type={verdict.type} showIcon title={verdict.title} description={verdict.desc}
          action={<Flex vertical gap={6}><VoiceClip url={clip} /><SpeakButton text={sayLine(word)} opts={{ speed: 0.85 }} size="small" type="default">AI</SpeakButton></Flex>} />
      )}
      <Button onClick={next}>Agla word <RightOutlined /></Button>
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
          <Tag color={p.quiz_best >= 90 ? 'green' : p.quiz_best != null ? 'gold' : 'default'}>Kaan: {p.quiz_best != null ? `${p.quiz_best}%` : '–'}</Tag>
        )}
        {p.to_say > 0 && <Tag color={p.said === p.to_say ? 'green' : p.said ? 'gold' : 'default'}>Bole: {p.said}/{p.to_say}</Tag>}
      </Flex>
    </Card>
  )
}

export default function Pronunciation() {
  const { data, error, reload } = useLoad(api.pronunciation)
  const [openId, setOpenId] = useState(null)
  useEffect(() => () => speaker.stop(), [])

  if (error) {
    return <div className="page"><Alert type="error" showIcon title="Load nahi hua" description={error}
      action={<Button onClick={reload}>Retry</Button>} /></div>
  }
  if (!data) return <Flex justify="center" style={{ padding: 80 }}><Spin size="large" /></Flex>
  const u = data.find((x) => x.id === openId)

  if (!u) {
    return (
      <div className="page">
        <Typography.Title level={2} style={{ marginTop: 0 }}>Pronunciation</Typography.Title>
        <Typography.Paragraph type="secondary">
          Woh awazein jo Urdu bolne walon ke liye mushkil hoti hain. Har topic mein 3 qadam:
          <b> Seekhein</b> (munh kaise rakhein, aur suniye) → <b>Kaan</b> (suno aur pehchano – jo farq sunai na de wo bola bhi nahi jata)
          → <b>Bolein</b> (AI batata hai usne kya suna). Roz 1 topic, 5 minute.
        </Typography.Paragraph>
        <Row gutter={[12, 12]}>
          {data.map((x) => <Col xs={12} md={8} key={x.id}><UnitCard u={x} onOpen={() => setOpenId(x.id)} /></Col>)}
        </Row>
      </div>
    )
  }

  const tabs = [
    { key: 'learn', label: '1. Seekhein', children: <Learn u={u} /> },
    u.kind !== 'words' && { key: 'quiz', label: '2. Kaan – suno aur pehchano', children: <Quiz key={u.id} u={u} onSaved={reload} /> },
    u.progress.to_say > 0 && { key: 'speak', label: `${u.kind === 'words' ? '2' : '3'}. Bolein`, children: <Speak key={u.id} u={u} onSaved={reload} /> },
  ].filter(Boolean)

  return (
    <div className="page">
      <Button type="link" icon={<ArrowLeftOutlined />} style={{ paddingLeft: 0 }} onClick={() => { speaker.stop(); setOpenId(null) }}>Sab topics</Button>
      <Typography.Title level={2} style={{ marginTop: 4 }}>{u.title}</Typography.Title>
      <Card><Tabs items={tabs} destroyOnHidden /></Card>
      <Typography.Paragraph type="secondary" style={{ marginTop: 12, fontSize: 13 }}>
        “Bolein” mein AI sirf ye batata hai ke usne kaunsa word suna – ye pakka imtihan nahi. Asal farq apni recording aur AI ki awaaz ko
        baari baari sun kar pakrein.
      </Typography.Paragraph>
    </div>
  )
}

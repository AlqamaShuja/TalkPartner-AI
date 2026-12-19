import { CheckCircleFilled } from '@ant-design/icons'
import { Alert, App, Button, Card, Collapse, Flex, Segmented, Spin, Tag, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { speaker } from '../audio'
import MicButton from '../components/MicButton'
import SpeakButton from '../components/SpeakButton'
import VoiceClip from '../components/VoiceClip'
import { useLoad, useVoiceInput } from '../hooks'

const STEPS = [
  { name: 'Slow', speed: 0.75 },
  { name: 'Normal', speed: 0.95 },
  { name: 'Fast', speed: 1.3 },
]
const LEVEL_COLOR = { Easy: 'green', Medium: 'gold', Hard: 'red' }
const passed = (t, i) => (t.best[i] ?? 0) >= t.pass

function Guide() {
  return (
    <Collapse style={{ marginBottom: 16 }} items={[{
      key: 'g',
      label: <b>Practice kaise karein? (roz 5 minute)</b>,
      children: (
        <ol style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
          <li><b>Suniye:</b> Slow par 2 dafa, aur dhyan dein ke hont aur zaban kahan hain.</li>
          <li><b>Slow boliye:</b> har lafz alag aur poora. Munh zyada kholein, jaldi na karein.</li>
          <li><b>3 dafa saaf</b> bol lein to Normal, phir Fast par jayein. Lafz milne lagein to wapas Slow.</li>
          <li><b>Apni recording suniye</b> aur AI ki awaaz se milayein. Asal farq yahin pata chalta hai.</li>
          <li>Roz sirf <b>2–3 twisters</b> karein, aur wo sound chunein jo aap ko mushkil lagti hai.</li>
        </ol>
      ),
    }]} />
  )
}

function TwisterCard({ t, onResult }) {
  const { message } = App.useApp()
  const voice = useVoiceInput()
  const firstOpen = STEPS.findIndex((_, i) => !passed(t, i))
  const [step, setStep] = useState(firstOpen === -1 ? 2 : firstOpen)
  const [result, setResult] = useState(null)
  const [clip, setClip] = useState(null)

  const changeStep = (i) => { speaker.stop(); setStep(i); setResult(null) }

  const speak = async () => {
    setResult(null)
    try {
      // no hint: telling the recogniser the answer would hide mistakes
      const { text, url } = await voice.listen({ source: 'twister', maxMs: 60000 })
      if (!text) {
        api.deleteRecording(url)
        return message.info('Kuch sunai nahi diya – dobara try karein.')
      }
      if (clip?.url && clip.url !== url) api.deleteRecording(clip.url)
      setClip({ url, text })
      const r = await api.checkTwister(t.id, step, text)
      setResult(r)
      onResult(t.id, step, r.accuracy)
    } catch (e) {
      message.error(e.name === 'NotAllowedError' ? 'Mic ki permission dein (browser address bar mein mic icon).' : e.message)
    }
  }

  const words = result ? result.tokens : t.text.split(' ').map((text) => ({ text }))
  return (
    <Card style={{ marginBottom: 14 }} styles={{ body: { padding: 18 } }}>
      <Flex gap={6} wrap align="center">
        <Tag color="geekblue">{t.sound}</Tag>
        <Tag color={LEVEL_COLOR[t.level]}>{t.level}</Tag>
        {t.tries > 0 && <Typography.Text type="secondary" style={{ fontSize: 13 }}>{t.tries} dafa practice</Typography.Text>}
      </Flex>
      <div className="twister-text">
        {words.map((w, i) => (
          <span key={i}><span className={w.ok == null ? '' : w.ok ? 'rw ok-read' : 'rw missed'}>{w.text}</span>{' '}</span>
        ))}
      </div>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 14 }}>{t.tip}{t.hard_to_hear && ' Is twister par AI saaf awaaz ko bhi ghalat sun leta hai, is liye apni recording sun kar khud faisla karein.'}</Typography.Paragraph>

      <Flex gap={16} align="center" wrap>
        <Segmented value={step} onChange={changeStep} disabled={voice.state !== 'idle'}
          options={STEPS.map((s, i) => ({
            value: i,
            label: <span>{passed(t, i) && <CheckCircleFilled style={{ color: '#389e0d' }} />} {s.name}</span>,
          }))} />
        <SpeakButton text={t.text} opts={{ speed: STEPS[step].speed }} size="large" type="default">Listen</SpeakButton>
        <MicButton state={voice.state} level={voice.level} onStart={speak} onStop={voice.stop} />
      </Flex>

      {clip && (
        <Flex gap={10} align="center" wrap style={{ marginTop: 12, background: '#f6f8ff', borderRadius: 8, padding: '8px 12px' }}>
          <VoiceClip url={clip.url} />
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>AI ne suna:</Typography.Text>
          <Typography.Text>“{clip.text}”</Typography.Text>
        </Flex>
      )}
      {result && (
        <Alert style={{ marginTop: 12 }} showIcon type={result.passed ? 'success' : 'warning'}
          title={`${result.accuracy}% lafz saaf sunai diye`}
          description={result.passed
            ? step < 2 ? `${STEPS[step].name} ho gaya. Ab ${STEPS[step + 1].name} par try karein.` : 'Teeno speeds poori ho gayin!'
            : 'Laal lafz dobara dheere boliye, phir poora jumla.'}
          action={result.passed && step < 2 && <Button size="small" type="primary" onClick={() => changeStep(step + 1)}>{STEPS[step + 1].name} →</Button>} />
      )}
    </Card>
  )
}

export default function Twisters() {
  const { data, setData, error, reload } = useLoad(api.twisters)
  const [sound, setSound] = useState('all')
  useEffect(() => () => speaker.stop(), [])

  if (error) {
    return <div className="page"><Alert type="error" showIcon title="Twisters load nahi hue" description={error}
      action={<Button onClick={reload}>Retry</Button>} /></div>
  }
  if (!data) return <Flex justify="center" style={{ padding: 80 }}><Spin size="large" /></Flex>

  const onResult = (id, step, accuracy) => setData((all) => all.map((t) => (t.id === id
    ? { ...t, tries: t.tries + 1, best: t.best.map((b, i) => (i === step ? Math.max(b ?? 0, accuracy) : b)) }
    : t)))
  const sounds = [...new Set(data.map((t) => t.sound))]
  const mastered = data.filter((t) => STEPS.every((_, i) => passed(t, i))).length

  return (
    <div className="page">
      <Flex justify="space-between" align="center" wrap gap={12} style={{ marginBottom: 12 }}>
        <Typography.Title level={2} style={{ margin: 0 }}>Tongue twisters</Typography.Title>
        <Typography.Text type="secondary">{mastered} / {data.length} teeno speeds par poore</Typography.Text>
      </Flex>
      <Guide />
      <Flex gap={8} wrap style={{ marginBottom: 16 }}>
        {['all', ...sounds].map((s) => (
          <Button key={s} size="small" type={sound === s ? 'primary' : 'default'} onClick={() => setSound(s)}>
            {s === 'all' ? `Sab (${data.length})` : s}
          </Button>
        ))}
      </Flex>
      {data.filter((t) => sound === 'all' || t.sound === sound).map((t) => <TwisterCard key={t.id} t={t} onResult={onResult} />)}
    </div>
  )
}

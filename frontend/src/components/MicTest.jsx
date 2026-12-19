import { AudioOutlined, CheckCircleFilled, WarningFilled } from '@ant-design/icons'
import { Alert, App, Button, Card, Flex, Select, Typography } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { currentMicLabel, listMics, Recorder, setMic, speaker } from '../audio'

const SECONDS = 5
const SAMPLE = 'Hello! I want to improve my English, so I practise every day.'

/** Records 5 s, plays it back and shows what speech recognition heard, so mic vs. recognition problems are clear. */
export default function MicTest() {
  const { message } = App.useApp()
  const [mics, setMics] = useState([])
  const [micId, setMicId] = useState(localStorage.getItem('tp-mic') || '')
  const [label, setLabel] = useState('')
  const [phase, setPhase] = useState('idle') // idle | recording | thinking | done
  const [level, setLevel] = useState(0)
  const [left, setLeft] = useState(SECONDS)
  const [result, setResult] = useState(null)
  const urlRef = useRef(null)

  const loadMics = async () => {
    try {
      setMics(await listMics())
      setLabel(currentMicLabel())
    } catch (e) {
      message.error(e.name === 'NotAllowedError' ? 'Browser ne mic ki permission nahi di. Address bar mein 🔒/mic icon se Allow karein.' : e.message)
    }
  }

  useEffect(() => {
    loadMics()
    return () => urlRef.current && URL.revokeObjectURL(urlRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const changeMic = async (id) => {
    setMicId(id)
    setMic(id)
    setResult(null)
    await loadMics()
  }

  const test = async () => {
    speaker.stop()
    setResult(null)
    setPhase('recording')
    setLeft(SECONDS)
    const timer = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000)
    let stats = null
    try {
      const blob = await new Recorder().record({
        maxMs: SECONDS * 1000, silenceMs: 1e9, noSpeechMs: 1e9, keepAll: true,
        onLevel: setLevel, onStats: (s) => { stats = s },
      })
      clearInterval(timer)
      setLabel(currentMicLabel())
      if (urlRef.current) URL.revokeObjectURL(urlRef.current)
      urlRef.current = URL.createObjectURL(blob)
      setPhase('thinking')
      const { text } = await api.stt(blob, '', 'mictest')
      setResult({ url: urlRef.current, text, ...stats })
    } catch (e) {
      message.error(e.message)
    } finally {
      clearInterval(timer)
      setLevel(0)
      setPhase('done')
    }
  }

  const quiet = result && result.peak < 0.02
  const noSpeech = result && result.speechMs < 300

  return (
    <Card title={<><AudioOutlined /> Mic test</>} style={{ marginTop: 16 }}>
      <Typography.Paragraph type="secondary" style={{ marginTop: 0 }}>
        "Test" dabayein aur {SECONDS} second tak normal awaz mein yeh bolein:{' '}
        <Typography.Text strong>“{SAMPLE}”</Typography.Text>
      </Typography.Paragraph>

      <Flex gap={8} align="center" wrap style={{ marginBottom: 12 }}>
        <Typography.Text>Microphone:</Typography.Text>
        <Select
          style={{ minWidth: 320, flex: 1 }}
          value={micId}
          onChange={changeMic}
          options={[{ value: '', label: 'System default' },
            ...mics.filter((m) => m.deviceId && m.deviceId !== 'default')
              .map((m) => ({ value: m.deviceId, label: m.label || 'Microphone' }))]}
        />
      </Flex>
      {label && <Typography.Text type="secondary" style={{ fontSize: 13 }}>In use: {label}</Typography.Text>}

      <Flex gap={16} align="center" style={{ margin: '14px 0' }}>
        <Button type="primary" danger={phase === 'recording'} size="large" icon={<AudioOutlined />}
          loading={phase === 'thinking'} disabled={phase === 'recording'} onClick={test}>
          {phase === 'recording' ? `Recording… ${left}s` : phase === 'thinking' ? 'Checking…' : 'Test'}
        </Button>
        {phase === 'recording' && (
          <div className="level-meter" style={{ width: 220, height: 10 }}>
            <div style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
        )}
      </Flex>

      {result && (
        <Flex vertical gap={10}>
          <div>
            <Typography.Text strong>1. Apni recording suniye:</Typography.Text>
            <div><audio controls src={result.url} style={{ marginTop: 6, width: '100%', maxWidth: 420 }} /></div>
          </div>
          <div>
            <Typography.Text strong>2. AI ne yeh suna:</Typography.Text>
            <div style={{ fontSize: 17, marginTop: 4 }}>
              {result.text ? `“${result.text}”` : <Typography.Text type="danger">(kuch nahi)</Typography.Text>}
            </div>
          </div>
          {quiet ? (
            <Alert type="error" showIcon icon={<WarningFilled />} title="Mic se awaz bahut kam aa rahi hai"
              description="Upar se doosra microphone chunein, ya Windows Settings → System → Sound → Input mein sahi mic select karke uska volume barhayein. Recording mein apni awaz saaf aani chahiye." />
          ) : noSpeech ? (
            <Alert type="warning" showIcon title="Awaz aayi, lekin bolne ki awaz pehchani nahi gayi"
              description="Mic ke thora qareeb ho kar, normal se thora unchi awaz mein bolein. Background noise (pankha, AC) kam karein." />
          ) : result.text ? (
            <Alert type="success" showIcon icon={<CheckCircleFilled />} title="Mic theek kaam kar raha hai"
              description="Agar recording saaf hai lekin AI ka text ghalat hai, to masla recognition ka hai. Words ko thora saaf aur ruk ruk kar bolein. Settings mein zyada accurate model bhi lagaya ja sakta hai (medium.en)." />
          ) : (
            <Alert type="warning" showIcon title="AI kuch samajh nahi saka"
              description="Recording suniye. Agar awaz saaf hai to dobara try karein aur English mein bolein." />
          )}
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Mic level: peak {(result.peak * 100).toFixed(1)} · speech {Math.round(result.speechMs / 100) / 10}s
          </Typography.Text>
        </Flex>
      )}
    </Card>
  )
}

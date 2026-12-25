import { BulbOutlined, DeleteOutlined, PauseCircleOutlined, ReloadOutlined, SendOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Collapse, Flex, Input, Spin, Switch, Tag, Tooltip, Typography } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { speaker } from '../audio'
import MicButton from '../components/MicButton'
import TopicPicker from '../components/TopicPicker'
import VoiceClip from '../components/VoiceClip'
import { useSpeaking, useVoiceInput } from '../hooks'
import SpeakButton from '../components/SpeakButton'

const TITLES = {
  topic: 'Topic Talk',
  roleplay: 'Daily Life Roleplay',
  free: 'Free Talk',
}

function Intro({ mode, today, onChange }) {
  const change = (e) => { e.stopPropagation(); onChange() }
  if (mode === 'topic' && today?.topic) {
    const t = today.topic
    return (
      <Collapse
        defaultActiveKey={['g']}
        items={[{
          key: 'g',
          label: <span>{today.past ? 'Topic' : "Today's topic"}: <b>{t.title}</b> <Tag color="geekblue">{t.level}</Tag></span>,
          extra: !today.past && <Button size="small" icon={<BulbOutlined />} onClick={change}>Change topic</Button>,
          children: (
            <div>
              <Typography.Paragraph style={{ marginBottom: 8 }}><b>Guideline:</b> {t.guideline}</Typography.Paragraph>
              {t.points && (
                <div style={{ marginBottom: 8 }}>
                  <b>Your points (the AI asks about each):</b>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
                    {t.points.split('|').filter(Boolean).map((p) => <li key={p}>{p}</li>)}
                  </ul>
                </div>
              )}
              <b>Useful phrases:</b>
              <Flex wrap gap={6} style={{ marginTop: 6 }}>
                {t.phrases.split('|').map((p) => (
                  <SpeakButton key={p} as="tag" text={p.trim()} opts={{ speed: 0.9 }}>{p.trim()}</SpeakButton>
                ))}
              </Flex>
            </div>
          ),
        }]}
      />
    )
  }
  if (mode === 'roleplay' && today?.roleplay) {
    const r = today.roleplay
    return (
      <Collapse
        defaultActiveKey={['g']}
        items={[{
          key: 'g',
          label: <span>Roleplay: <b>{r.title}</b> <Tag color="geekblue">{r.level}</Tag></span>,
          extra: !today.past && <Button size="small" icon={<BulbOutlined />} onClick={change}>Change situation</Button>,
          children: (
            <div>
              <Typography.Paragraph style={{ marginBottom: 6 }}><b>Situation:</b> {r.scenario}</Typography.Paragraph>
              <Typography.Paragraph style={{ marginBottom: 6 }}>
                <b>You:</b> {r.user_role} &nbsp;·&nbsp; <b>AI:</b> {r.ai_role}
              </Typography.Paragraph>
              <Typography.Paragraph style={{ marginBottom: 8 }}><b>Goal:</b> {r.goal}</Typography.Paragraph>
              {r.points && (
                <div style={{ marginBottom: 8 }}>
                  <b>Your details:</b>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>
                    {r.points.split('|').filter(Boolean).map((p) => <li key={p}>{p}</li>)}
                  </ul>
                </div>
              )}
              <b>Useful phrases:</b>
              <Flex wrap gap={6} style={{ marginTop: 6 }}>
                {r.phrases.split('|').map((p) => (
                  <SpeakButton key={p} as="tag" text={p.trim()} opts={{ speed: 0.9 }}>{p.trim()}</SpeakButton>
                ))}
              </Flex>
            </div>
          ),
        }]}
      />
    )
  }
  return (
    <Alert type="info" showIcon title="Talk about anything – your day, work, plans, movies, cricket… whatever you like." />
  )
}

export default function Conversation({ mode, today, settings, go, refresh }) {
  const [picker, setPicker] = useState(false)
  const { message } = App.useApp()
  const contextId = mode === 'topic' ? today?.topic?.id : mode === 'roleplay' ? today?.roleplay?.id : null
  const storeKey = `tp-chat-${today?.started || today?.day}${today?.round ? `-r${today.round}` : ''}-${mode}-${contextId ?? ''}`
  const [msgs, setMsgs] = useState(() => JSON.parse(localStorage.getItem(storeKey) || '[]'))
  const inputMode = settings.input_mode || 'speak'
  const canSpeak = inputMode !== 'type'
  const canType = inputMode !== 'speak'
  const [text, setText] = useState('')
  const [thinking, setThinking] = useState(false)
  const [handsFree, setHandsFree] = useState(() => localStorage.getItem('tp-handsfree') !== '0')
  const voice = useVoiceInput()
  const speaking = useSpeaking()
  const scrollRef = useRef(null)
  const alive = useRef(true)
  const msgsRef = useRef(msgs)
  msgsRef.current = msgs

  // keep links to recordings saved on the server; temporary browser-only links die on reload
  useEffect(() => {
    localStorage.setItem(storeKey, JSON.stringify(msgs.map((m) => (m.audio?.startsWith('blob:') ? { ...m, audio: '' } : m))))
  }, [msgs, storeKey])
  useEffect(() => { scrollRef.current?.scrollTo({ top: 1e9, behavior: 'smooth' }) }, [msgs, thinking])
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; speaker.stop(); voice.stop() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const listenLoop = useRef(null)

  const send = useCallback(async (userText, audio = '', base = null) => {
    const history = (base || msgsRef.current).filter((m) => !m.failed).map(({ role, content }) => ({ role, content }))
    if (userText) setMsgs((m) => [...(base || m), { role: 'user', content: userText, audio }])
    setThinking(true)
    try {
      const r = await api.chat(mode, contextId, history, userText || null, today?.day)
      if (!alive.current) return
      setMsgs((m) => {
        const copy = [...m]
        if (userText && (r.better || r.correction)) {
          copy[copy.length - 1] = { ...copy[copy.length - 1], better: r.better, correction: r.correction }
        }
        return [...copy, { role: 'assistant', content: r.reply }]
      })
      setThinking(false)
      await speaker.speak(r.reply)
      if (alive.current && canSpeak && localStorage.getItem('tp-handsfree') !== '0' && !speaker.speaking) listenLoop.current?.()
    } catch (e) {
      message.error(e.message)
      // keep what the learner said: mark it so they can resend it without speaking again
      if (userText && alive.current) {
        setMsgs((m) => {
          const copy = [...m]
          copy[copy.length - 1] = { ...copy[copy.length - 1], failed: true }
          return copy
        })
      }
    } finally {
      if (alive.current) setThinking(false)
    }
  }, [mode, contextId, message, canSpeak, today?.day])

  const retry = (i) => {
    const m = msgsRef.current[i]
    send(m.content, m.audio, msgsRef.current.slice(0, i))
  }

  const talk = useCallback(async () => {
    try {
      const lastAi = [...msgsRef.current].reverse().find((m) => m.role === 'assistant')
      const { text: said, url } = await voice.listen({ source: mode, hint: lastAi?.content || '' })
      if (!alive.current) return
      if (said) await send(said, url)
      else message.info('Nothing was heard. To check your mic: Settings → Mic test')
    } catch (e) {
      message.error(e.name === 'NotAllowedError' ? 'Allow the microphone (mic icon in the browser address bar).' : e.message)
    }
  }, [voice, send, message])
  listenLoop.current = talk

  const start = () => send(null)
  const reset = () => {
    speaker.stop()
    setMsgs([])
  }
  const sendTyped = () => {
    const t = text.trim()
    if (!t) return
    setText('')
    send(t)
  }

  const persona = settings.persona
  const started = msgs.length > 0

  return (
    <div className="page">
      <Flex justify="space-between" align="center" wrap gap={8}>
        <Typography.Title level={2} style={{ margin: 0 }}>{TITLES[mode]}</Typography.Title>
        <Flex gap={12} align="center">
          {canSpeak && <Tooltip title="On: the mic turns on by itself after the AI speaks. Speak, then press ■ to send.">
            <Flex gap={6} align="center">
              <Switch checked={handsFree} onChange={(v) => { setHandsFree(v); localStorage.setItem('tp-handsfree', v ? '1' : '0') }} />
              <Typography.Text>Hands-free</Typography.Text>
            </Flex>
          </Tooltip>}
          {started && <Button icon={<DeleteOutlined />} onClick={reset}>New chat</Button>}
        </Flex>
      </Flex>

      <div style={{ margin: '12px 0' }}><Intro mode={mode} today={today} onChange={() => setPicker(true)} /></div>
      {mode !== 'free' && (
        <TopicPicker kind={mode} open={picker} onClose={() => setPicker(false)}
          onPicked={() => { setPicker(false); speaker.stop(); refresh() }} />
      )}

      <Card styles={{ body: { padding: 12 } }}>
        <div className="chat-scroll" ref={scrollRef}>
          {!started && (
            <Flex vertical align="center" justify="center" gap={14} style={{ height: '100%', minHeight: 240 }}>
              <Typography.Text type="secondary">{persona} is ready to talk with you.</Typography.Text>
              <Button type="primary" size="large" onClick={start} loading={thinking}>Start conversation</Button>
            </Flex>
          )}
          {msgs.map((m, i) => (
            <div key={i}>
              <div className={`bubble-row ${m.role}`}>
                <div className={`bubble ${m.role}`}>
                  {m.role === 'assistant' && (
                    <Typography.Text strong style={{ display: 'block', fontSize: 12, color: 'var(--tp-primary)' }}>{persona}</Typography.Text>
                  )}
                  {m.content}
                  {m.role === 'assistant' && (
                    <SpeakButton text={m.content} style={{ marginLeft: 4 }} />
                  )}
                  {m.role === 'user' && m.audio && (
                    <div style={{ marginTop: 6 }}><VoiceClip url={m.audio} light /></div>
                  )}
                </div>
              </div>
              {m.failed && (
                <div className="bubble-row user">
                  <Flex gap={8} align="center" className="send-failed">
                    <Typography.Text type="danger" style={{ fontSize: 13 }}>No reply</Typography.Text>
                    <Button size="small" type="primary" icon={<ReloadOutlined />} disabled={thinking}
                      onClick={() => retry(i)}>Send again</Button>
                  </Flex>
                </div>
              )}
              {m.better && (
                <div className="correction">
                  ✏️ <b>Better:</b> {m.better}
                  <SpeakButton text={m.better} opts={{ speed: 0.9 }} />
                  {m.correction && <div style={{ color: 'var(--tp-warn-ink)' }}>{m.correction}</div>}
                </div>
              )}
            </div>
          ))}
          {thinking && started && (
            <div className="bubble-row assistant"><div className="bubble assistant"><Spin size="small" /> &nbsp;{persona} is thinking…</div></div>
          )}
        </div>

        <Flex gap={12} align="center" style={{ borderTop: '1px solid var(--tp-border-soft)', paddingTop: 12 }}>
          {canSpeak && <MicButton state={voice.state} level={voice.level} onStart={talk} onStop={voice.stop} disabled={!started || thinking} />}
          {speaking && <Button icon={<PauseCircleOutlined />} onClick={() => speaker.stop()}>Stop voice</Button>}
          {canType && <><Input
            size="large"
            value={text}
            disabled={!started}
            onChange={(e) => setText(e.target.value)}
            onPressEnter={sendTyped}
            placeholder={canSpeak ? '…or type here' : 'Type here…'}
          />
          <Button size="large" type="primary" icon={<SendOutlined />} onClick={sendTyped} disabled={!started || thinking} /></>}
        </Flex>
      </Card>

      {mode !== 'free' && (
        <Flex justify="end" style={{ marginTop: 16 }}>
          <Button type="primary" onClick={() => go(mode === 'topic' ? 'roleplay' : today?.past ? 'dashboard' : 'feedback')}>
            {mode === 'topic' ? 'Next: Daily Life →' : today?.past ? 'Done: Dashboard →' : 'Next: Feedback →'}
          </Button>
        </Flex>
      )}
    </div>
  )
}

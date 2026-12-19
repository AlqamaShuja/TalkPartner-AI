import { SoundOutlined } from '@ant-design/icons'
import { Button, Card, Flex, Form, Input, Radio, Select, Slider, Typography } from 'antd'
import { useState } from 'react'
import { api } from '../api'
import { speaker } from '../audio'
import { useSpeakerState } from '../hooks'

const LEVEL_HELP = {
  A1: 'Bilkul shuru se – basic words aur simple sentences',
  A2: 'Thori English aati hai, simple baat kar lete hain',
  B1: 'Rozmarra ki baat kar lete hain, lekin atakte hain',
  B2: 'Achhi English, ab fluency aur naturalness chahiye',
  C1: 'Advanced – native jaisi fluency chahiye',
}

export default function Onboarding({ settings, onDone }) {
  const [saving, setSaving] = useState(false)
  const [form] = Form.useForm()
  const sp = useSpeakerState()

  const submit = async (v) => {
    setSaving(true)
    try {
      // fresh start: drop chats/timers the browser kept from an earlier database
      Object.keys(localStorage).filter((k) => k.startsWith('tp-') && k !== 'tp-handsfree')
        .forEach((k) => localStorage.removeItem(k))
      await api.saveSettings({ ...v, onboarded: true })
      await onDone()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Flex justify="center" style={{ padding: '48px 16px', minHeight: '100vh' }}>
      <Card style={{ maxWidth: 560, width: '100%' }}>
        <Typography.Title level={2} style={{ marginTop: 0 }}>Welcome to TalkPartner 👋</Typography.Title>
        <Typography.Paragraph type="secondary">
          Aapka personal English speaking partner – sab kuch aapke PC par, bilkul private.
          Pehle thori si setting kar lete hain.
        </Typography.Paragraph>
        <Form form={form} layout="vertical" onFinish={submit}
          initialValues={{ name: settings.name, level: settings.level, daily_words: Number(settings.daily_words), voice: settings.voice }}>
          <Form.Item label="Aapka naam (AI aapko is naam se bulayega)" name="name">
            <Input placeholder="e.g. Ali" />
          </Form.Item>
          <Form.Item label="Aapki English abhi kaisi hai?" name="level">
            <Radio.Group style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {settings.levels.map((l) => (
                <Radio key={l.code} value={l.code}>
                  <b>{l.code} – {l.name}</b> <Typography.Text type="secondary">· {LEVEL_HELP[l.code]}</Typography.Text>
                </Radio>
              ))}
            </Radio.Group>
          </Form.Item>
          <Form.Item label="Roz kitne naye words?" name="daily_words">
            <Slider min={5} max={20} marks={{ 5: '5', 10: '10', 15: '15', 20: '20' }} />
          </Form.Item>
          <Form.Item label="AI partner ki awaz">
            <Flex gap={8}>
              <Form.Item name="voice" noStyle>
                <Select style={{ flex: 1 }} options={settings.voices.map((v) => ({ value: v.id, label: v.name }))} />
              </Form.Item>
              <Button icon={<SoundOutlined />} loading={sp.text === "Hi! I'm your English partner. Let's practise together every day." && sp.status === 'loading'} onClick={() =>
                speaker.speak("Hi! I'm your English partner. Let's practise together every day.", { voice: form.getFieldValue('voice') })}>
                Test
              </Button>
            </Flex>
          </Form.Item>
          <Button type="primary" htmlType="submit" size="large" block loading={saving}>Start learning</Button>
        </Form>
      </Card>
    </Flex>
  )
}

import { SoundOutlined } from '@ant-design/icons'
import { App, Button, Card, Flex, Form, Input, Popconfirm, Radio, Select, Slider, Switch, Typography } from 'antd'
import { useState } from 'react'
import { api } from '../api'
import { speaker } from '../audio'
import { useSpeakerState } from '../hooks'
import MicTest from '../components/MicTest'

export default function Settings({ settings, onSaved }) {
  const { message } = App.useApp()
  const [form] = Form.useForm()
  const sp = useSpeakerState()
  const [saving, setSaving] = useState(false)

  const save = async (v) => {
    setSaving(true)
    try {
      const levelChanged = v.level !== settings.level
      await api.saveSettings(v)
      speaker.clearCache()
      if (levelChanged) await api.resetToday()
      message.success(levelChanged ? 'Saved – today\'s lesson was rebuilt for the new level' : 'Saved')
      onSaved()
    } catch (e) {
      message.error(e.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page">
      <Typography.Title level={2} style={{ marginTop: 0 }}>Settings</Typography.Title>
      <Card>
        <Form form={form} layout="vertical" onFinish={save} initialValues={{
          name: settings.name, level: settings.level, daily_words: Number(settings.daily_words),
          voice: settings.voice, speed: Number(settings.speed), stt_model: settings.stt_model, input_mode: settings.input_mode || 'speak',
          word_level: settings.word_level || 'auto', carry_over: settings.carry_over !== '0',
        }}>
          <Form.Item label="Your name" name="name"><Input /></Form.Item>
          <Form.Item label="Level" name="level" extra="The app also raises your level by itself when your scores are good">
            <Select options={settings.levels.map((l) => ({ value: l.code, label: `${l.code} – ${l.name}` }))} />
          </Form.Item>
          <Form.Item label="Level of new words" name="word_level"
            extra="'My level' = the level above. When that level's words run out, the AI writes new words at the same level – it never jumps to a harder one.">
            <Select options={[{ value: 'auto', label: 'My level' }, ...settings.levels.map((l) => ({ value: l.code, label: `${l.code} – ${l.name}` }))]} />
          </Form.Item>
          <Form.Item label="Continue an unfinished lesson the next day" name="carry_over" valuePropName="checked"
            extra="On: if a lesson is not finished, the same lesson opens the next day (or days later) where you left off, instead of a new one.">
            <Switch />
          </Form.Item>
          <Form.Item label="New words per day" name="daily_words" extra="Applies from the next new lesson">
            <Slider min={5} max={20} marks={{ 5: '5', 10: '10', 15: '15', 20: '20' }} />
          </Form.Item>
          <Form.Item label="Partner voice">
            <Flex gap={8}>
              <Form.Item name="voice" noStyle>
                <Select style={{ flex: 1 }} options={settings.voices.map((v) => ({ value: v.id, label: v.name }))} />
              </Form.Item>
              <Button icon={<SoundOutlined />} loading={sp.text === 'Hello! How was your day today?' && sp.status === 'loading'} onClick={() => speaker.speak('Hello! How was your day today?', {
                voice: form.getFieldValue('voice'), speed: form.getFieldValue('speed'),
              })}>Test</Button>
            </Flex>
          </Form.Item>
          <Form.Item label="How to answer (on all pages)" name="input_mode"
            extra="Used on New Words, Sentence Patterns, Topic Talk, Daily Life and Free Talk. Reading is always spoken.">
            <Radio.Group optionType="button" buttonStyle="solid" options={[
              { value: 'speak', label: '🎤 Speak' },
              { value: 'type', label: '⌨️ Type' },
              { value: 'both', label: 'Both' },
            ]} />
          </Form.Item>
          <Form.Item label="Speech recognition (understanding your voice)" name="stt_model"
            extra="If noise or accent gives wrong text, try 'Accurate'. After saving, the model takes a moment to load (or download) the first time.">
            <Select options={settings.stt_models.map((m) => ({ value: m.id, label: m.name }))} />
          </Form.Item>
          <Form.Item label="Speaking speed" name="speed">
            <Slider min={0.6} max={1.3} step={0.05} marks={{ 0.7: 'slow', 1: 'normal', 1.25: 'fast' }} />
          </Form.Item>
          <Flex gap={8}>
            <Button type="primary" htmlType="submit" loading={saving}>Save</Button>
            <Popconfirm title="Make new words, topic and reading for today?" onConfirm={async () => {
              await api.resetToday(); message.success('New lesson ready'); onSaved()
            }}>
              <Button>New lesson for today</Button>
            </Popconfirm>
          </Flex>
        </Form>
      </Card>
      <MicTest />
    </div>
  )
}

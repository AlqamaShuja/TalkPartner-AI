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
      message.success(levelChanged ? 'Saved – aaj ka lesson naye level ke hisaab se ban gaya' : 'Saved')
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
          <Form.Item label="Level" name="level" extra="App khud bhi level badhati hai jab aapka score achha ho">
            <Select options={settings.levels.map((l) => ({ value: l.code, label: `${l.code} – ${l.name}` }))} />
          </Form.Item>
          <Form.Item label="New words ka level" name="word_level"
            extra="'Mera level' = upar wala level. Us level ke words khatam hon to AI usi level ke naye words banata hai – mushkil level par nahi jata.">
            <Select options={[{ value: 'auto', label: 'Mera level' }, ...settings.levels.map((l) => ({ value: l.code, label: `${l.code} – ${l.name}` }))]} />
          </Form.Item>
          <Form.Item label="Adhoora lesson agle din jaari rakhein" name="carry_over" valuePropName="checked"
            extra="On: lesson poora na ho to agle din (ya kuch din baad) wahi lesson wahin se khulega, naya nahi banega.">
            <Switch />
          </Form.Item>
          <Form.Item label="New words per day" name="daily_words" extra="Kal ke lesson se lagoo hoga">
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
          <Form.Item label="Jawab kaise dein (sab pages par)" name="input_mode"
            extra="New Words, Topic Talk, Daily Life aur Free Talk par lagega. Reading hamesha bol kar hoti hai.">
            <Radio.Group optionType="button" buttonStyle="solid" options={[
              { value: 'speak', label: '🎤 Speak' },
              { value: 'type', label: '⌨️ Type' },
              { value: 'both', label: 'Dono' },
            ]} />
          </Form.Item>
          <Form.Item label="Speech recognition (aapki awaz samajhna)" name="stt_model"
            extra="Noise ya accent ki wajah se ghalat text aaye to 'Accurate' try karein. Save ke baad pehli dafa model load/download hone mein thora waqt lagega.">
            <Select options={settings.stt_models.map((m) => ({ value: m.id, label: m.name }))} />
          </Form.Item>
          <Form.Item label="Speaking speed" name="speed">
            <Slider min={0.6} max={1.3} step={0.05} marks={{ 0.7: 'slow', 1: 'normal', 1.25: 'fast' }} />
          </Form.Item>
          <Flex gap={8}>
            <Button type="primary" htmlType="submit" loading={saving}>Save</Button>
            <Popconfirm title="Aaj ke words, topic aur reading dobara banayein?" onConfirm={async () => {
              await api.resetToday(); message.success('Naya lesson tayyar'); onSaved()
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

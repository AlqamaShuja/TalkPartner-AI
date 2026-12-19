import { BulbOutlined, ReloadOutlined, SendOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Col, Empty, Flex, Input, Modal, Row, Spin, Tag, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { api } from '../api'

const TEXT = {
  topic: {
    title: 'Choose a topic',
    hint: 'AI ne aapke level aur pasand ke hisaab se topics suggest kiye hain. Jo pick karenge wo save ho jayega, aur aage ki suggestions usi se related hongi.',
    own: 'Ya apna topic likhein, jaise "cricket", "my first job", "Ramadan in Karachi"…',
  },
  roleplay: {
    title: 'Choose a situation',
    hint: 'AI ne rozmarra ki situations suggest ki hain. Jo pick karenge wo save ho jayegi, aur aage isi se related situations aayengi.',
    own: 'Ya apni situation likhein, jaise "calling a plumber", "asking my boss for a raise"…',
  },
}

/** Modal with AI suggestions + "your own idea". Calls onPicked(row) after saving the choice. */
export default function TopicPicker({ kind, open, onClose, onPicked }) {
  const { message } = App.useApp()
  const [items, setItems] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)
  const [idea, setIdea] = useState('')

  const load = async (refresh = false) => {
    setLoading(true)
    setError(null)
    try {
      setItems(await api.suggestions(kind, refresh))
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (open) load(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind])

  const choose = async (payload, key) => {
    setBusy(key)
    try {
      const row = await api.pick(kind, payload)
      message.success(`“${row.title}” selected`)
      setIdea('')
      setItems(null)
      onPicked(row)
    } catch (e) {
      message.error(e.message)
    } finally {
      setBusy(null)
    }
  }

  const t = TEXT[kind]
  return (
    <Modal open={open} onCancel={onClose} footer={null} width={760} title={<><BulbOutlined /> {t.title}</>}>
      <Typography.Paragraph type="secondary">{t.hint}</Typography.Paragraph>

      <Flex gap={8} style={{ marginBottom: 16 }}>
        <Input
          size="large"
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          onPressEnter={() => idea.trim() && choose({ idea }, 'idea')}
          placeholder={t.own}
        />
        <Button size="large" type="primary" icon={<SendOutlined />} loading={busy === 'idea'}
          disabled={!idea.trim() || !!busy} onClick={() => choose({ idea }, 'idea')}>
          Use
        </Button>
      </Flex>

      <Flex justify="space-between" align="center" style={{ marginBottom: 8 }}>
        <Typography.Text strong>Suggestions</Typography.Text>
        <Button size="small" icon={<ReloadOutlined />} onClick={() => load(true)} disabled={loading || !!busy}>
          New ideas
        </Button>
      </Flex>

      {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 12 }} />}
      {loading ? (
        <Flex vertical align="center" gap={10} style={{ padding: 40 }}>
          <Spin />
          <Typography.Text type="secondary">AI naye ideas soch raha hai…</Typography.Text>
        </Flex>
      ) : !items?.length ? (
        !error && <Empty description="Koi suggestion nahi" />
      ) : (
        <Row gutter={[12, 12]}>
          {items.map((it, i) => (
            <Col xs={24} md={12} key={it.title}>
              <Card size="small" hoverable style={{ height: '100%' }}
                title={it.title}
                extra={it.related_to ? <Tag color="purple">like: {it.related_to}</Tag> : <Tag color="green">new</Tag>}>
                <Typography.Paragraph style={{ fontSize: 13.5, marginBottom: 10 }}>
                  {kind === 'topic' ? it.guideline : <>{it.scenario} <br /><b>Aap:</b> {it.user_role} · <b>AI:</b> {it.ai_role}</>}
                </Typography.Paragraph>
                <Button type="primary" ghost block loading={busy === i} disabled={!!busy && busy !== i}
                  onClick={() => choose({ item: it }, i)}>
                  Pick this
                </Button>
              </Card>
            </Col>
          ))}
        </Row>
      )}
    </Modal>
  )
}

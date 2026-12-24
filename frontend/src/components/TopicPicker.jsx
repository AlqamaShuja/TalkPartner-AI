import { BulbOutlined, ReloadOutlined, SendOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Col, Empty, Flex, Input, Modal, Row, Spin, Tag, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { api } from '../api'

const TEXT = {
  topic: {
    title: 'Choose a topic',
    hint: 'Write your own topic (and your points, if you like), pick a suggestion, or let the AI choose.',
    own: 'Your topic, e.g. "my job", "cricket", "Ramadan in Karachi"…',
    points: 'Your points (optional, one per line) – the AI will ask about each one, e.g.\nI work as a React developer\nMy team has 5 people\nI want to learn Node.js this year',
    ownTitle: 'Your own topic',
  },
  roleplay: {
    title: 'Choose a situation',
    hint: 'Write your own situation (and its details, if you like), pick a suggestion, or let the AI choose.',
    own: 'Your situation, e.g. "calling a plumber", "asking my boss for a raise"…',
    points: 'Details (optional, one per line), e.g.\nThe kitchen tap is leaking since Monday\nI can pay up to 3000 rupees\nI am free after 5 pm',
    ownTitle: 'Your own situation',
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
  const [points, setPoints] = useState('')
  const own = () => (idea.trim() || points.trim()) && choose({ idea, points }, 'idea')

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
      setPoints('')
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

      <Card size="small" title={t.ownTitle} style={{ marginBottom: 16 }}>
        <Flex vertical gap={8}>
          <Input size="large" value={idea} onChange={(e) => setIdea(e.target.value)} placeholder={t.own} />
          <Input.TextArea value={points} onChange={(e) => setPoints(e.target.value)} placeholder={t.points}
            autoSize={{ minRows: 3, maxRows: 8 }} />
          <Flex justify="end">
            <Button type="primary" icon={<SendOutlined />} loading={busy === 'idea'}
              disabled={!(idea.trim() || points.trim()) || !!busy} onClick={own}>
              Use my {kind === 'topic' ? 'topic' : 'situation'}
            </Button>
          </Flex>
        </Flex>
      </Card>

      <Flex justify="space-between" align="center" style={{ marginBottom: 8 }} wrap gap={8}>
        <Typography.Text strong>No idea? Pick one of these</Typography.Text>
        <Flex gap={8}>
          <Button size="small" type="primary" ghost icon={<ThunderboltOutlined />} disabled={loading || !!busy || !items?.length}
            loading={busy === 'auto'}
            onClick={() => choose({ item: items[Math.floor(Math.random() * items.length)] }, 'auto')}>
            Choose for me
          </Button>
          <Button size="small" icon={<ReloadOutlined />} onClick={() => load(true)} disabled={loading || !!busy}>
            New ideas
          </Button>
        </Flex>
      </Flex>

      {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 12 }} />}
      {loading ? (
        <Flex vertical align="center" gap={10} style={{ padding: 40 }}>
          <Spin />
          <Typography.Text type="secondary">The AI is thinking of new ideas…</Typography.Text>
        </Flex>
      ) : !items?.length ? (
        !error && <Empty description="No suggestions" />
      ) : (
        <Row gutter={[12, 12]}>
          {items.map((it, i) => (
            <Col xs={24} md={12} key={it.title}>
              <Card size="small" hoverable style={{ height: '100%' }}
                title={it.title}
                extra={it.related_to ? <Tag color="purple">like: {it.related_to}</Tag> : <Tag color="green">new</Tag>}>
                <Typography.Paragraph style={{ fontSize: 13.5, marginBottom: 10 }}>
                  {kind === 'topic' ? it.guideline : <>{it.scenario} <br /><b>You:</b> {it.user_role} · <b>AI:</b> {it.ai_role}</>}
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

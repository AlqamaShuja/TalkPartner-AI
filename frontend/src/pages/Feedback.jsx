import { RiseOutlined } from '@ant-design/icons'
import { Alert, App, Button, Card, Col, Flex, Progress, Result, Row, Table, Typography } from 'antd'
import { useState } from 'react'
import { api } from '../api'
import { speaker } from '../audio'
import SpeakButton from '../components/SpeakButton'

export default function Feedback({ today, refresh, go }) {
  const { message } = App.useApp()
  const [loading, setLoading] = useState(false)
  const [fb, setFb] = useState(today?.session?.feedback || null)

  const finish = async () => {
    setLoading(true)
    try {
      const r = await api.finish()
      setFb(r)
      speaker.speak(r.spoken_summary)
      refresh()
    } catch (e) {
      message.error(e.message)
    } finally {
      setLoading(false)
    }
  }

  if (!fb) {
    return (
      <div className="page">
        <Result
          icon={<RiseOutlined style={{ color: 'var(--tp-primary)' }} />}
          title="Finish today's practice?"
          subTitle="The AI looks at everything you said today and gives a score, your mistakes and tips for tomorrow."
          extra={<Button type="primary" size="large" loading={loading} onClick={finish}>Get my feedback</Button>}
        />
      </div>
    )
  }

  return (
    <div className="page">
      <Typography.Title level={2} style={{ marginTop: 0 }}>Today's feedback</Typography.Title>
      {fb.level_up && (
        <Alert type="success" showIcon style={{ marginBottom: 16 }}
          title={`🎉 Level up! You are now at level ${fb.level_up}.`}
          description="From tomorrow, words, topics and conversations will be a bit harder." />
      )}
      <Row gutter={16}>
        <Col xs={24} md={8}>
          <Card style={{ textAlign: 'center', height: '100%' }}>
            <Progress type="circle" percent={fb.score * 10} format={() => `${fb.score}/10`} size={130} />
            <Typography.Paragraph style={{ marginTop: 14 }}>{fb.summary_ur}</Typography.Paragraph>
            <SpeakButton text={fb.spoken_summary} size="middle" type="default">Listen</SpeakButton>
          </Card>
        </Col>
        <Col xs={24} md={16}>
          <Card title="👍 What went well" style={{ marginBottom: 16 }}>
            <ul style={{ margin: 0, paddingLeft: 18 }}>{fb.strengths?.map((s) => <li key={s}>{s}</li>)}</ul>
          </Card>
          <Card title="🎯 Practise tomorrow">
            <ul style={{ margin: 0, paddingLeft: 18 }}>{fb.tips?.map((s) => <li key={s}>{s}</li>)}</ul>
          </Card>
        </Col>
      </Row>
      {fb.mistakes?.length > 0 && (
        <Card title="✏️ Mistakes to fix" style={{ marginTop: 16 }}>
          <Table
            size="small"
            pagination={false}
            rowKey={(r) => r.you_said}
            dataSource={fb.mistakes}
            columns={[
              { title: 'You said', dataIndex: 'you_said', render: (t) => <Typography.Text type="danger">{t}</Typography.Text> },
              {
                title: 'Better', dataIndex: 'better',
                render: (t) => <SpeakButton as="link" text={t} opts={{ speed: 0.9 }}>{t}</SpeakButton>,
              },
              { title: 'Why', dataIndex: 'why' },
            ]}
          />
        </Card>
      )}
      <Flex justify="end" gap={8} style={{ marginTop: 16 }}>
        <Button onClick={finish} loading={loading}>Re-check after more practice</Button>
        <Button type="primary" onClick={() => go('free')}>Free Talk</Button>
      </Flex>
    </div>
  )
}

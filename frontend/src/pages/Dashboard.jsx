import { Alert, Button, Card, Col, Flex, Row, Segmented, Spin, Statistic, Table, Typography } from 'antd'
import { useState } from 'react'
import { api } from '../api'
import BarChart from '../components/BarChart'
import PendingLessons from '../components/PendingLessons'
import { shortDay, weekday } from '../dates'
import { useLoad } from '../hooks'

const avg = (xs) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null)
const sum = (xs) => xs.reduce((a, b) => a + b, 0)

export default function Dashboard({ openLesson, go }) {
  const [days, setDays] = useState(14)
  const { data, error, loading, reload } = useLoad(() => api.dashboard(days), [days])

  if (error) {
    return <div className="page"><Alert type="error" showIcon title="Dashboard load nahi hua" description={error}
      action={<Button onClick={reload}>Retry</Button>} /></div>
  }
  if (!data) return <Flex justify="center" style={{ padding: 80 }}><Spin size="large" /></Flex>

  const { daily, pending, today } = data
  const active = daily.filter((d) => d.words || d.replies || d.reading != null)
  const score = avg(daily.filter((d) => d.score != null).map((d) => d.score))

  return (
    <div className="page">
      <Flex justify="space-between" align="center" wrap gap={12} style={{ marginBottom: 16 }}>
        <Typography.Title level={2} style={{ margin: 0 }}>Dashboard</Typography.Title>
        <Button type="primary" onClick={() => go('home')}>Aaj ka lesson</Button>
      </Flex>

      <PendingLessons pending={pending} today={today} openLesson={openLesson} />

      <Segmented value={days} onChange={setDays} style={{ marginBottom: 16 }}
        options={[7, 14, 30].map((n) => ({ value: n, label: `Last ${n} days` }))} />

      <div style={{ opacity: loading ? 0.5 : 1 }}>
        <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
          <Col xs={12} md={6}><Card size="small"><Statistic title="Days practised" value={active.length} suffix={`/ ${daily.length}`} /></Card></Col>
          <Col xs={12} md={6}><Card size="small"><Statistic title="Words practised" value={sum(daily.map((d) => d.words))} /></Card></Col>
          <Col xs={12} md={6}><Card size="small"><Statistic title="Replies spoken" value={sum(daily.map((d) => d.replies))} /></Card></Col>
          <Col xs={12} md={6}><Card size="small"><Statistic title="Average score" value={score ?? '–'} suffix={score == null ? '' : '/ 10'} /></Card></Col>
        </Row>

        <Row gutter={[16, 16]}>
          <Col xs={24} md={12}><BarChart title="Words" note="Sahi sentence banaye gaye words, har din" data={daily} field="words" /></Col>
          <Col xs={24} md={12}><BarChart title="Conversation" note="Aap ke jawab, har din" data={daily} field="replies" /></Col>
          <Col xs={24} md={12}><BarChart title="Reading accuracy" note="Us din ki sab se achhi reading" data={daily} field="reading" unit="%" max={100} /></Col>
          <Col xs={24} md={12}><BarChart title="Feedback score" note="10 mein se, jis din Feedback liya" data={daily} field="score" max={10} /></Col>
        </Row>

        <Card title="Din ba din" style={{ marginTop: 16 }}>
          <Table
            size="small" rowKey="day" dataSource={[...active].reverse()} scroll={{ x: 'max-content' }}
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            locale={{ emptyText: 'Is arse mein koi practice nahi hui' }}
            columns={[
              { title: 'Day', dataIndex: 'day', render: (d) => `${weekday(d)}, ${shortDay(d)}` },
              { title: 'Words', dataIndex: 'words', align: 'right' },
              { title: 'Replies', dataIndex: 'replies', align: 'right' },
              { title: 'Reading', dataIndex: 'reading', align: 'right', render: (v) => (v == null ? '–' : `${v}%`) },
              { title: 'Score', dataIndex: 'score', align: 'right', render: (v) => (v == null ? '–' : `${v}/10`) },
            ]}
          />
        </Card>
      </div>
    </div>
  )
}

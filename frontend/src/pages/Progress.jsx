import { DownloadOutlined } from '@ant-design/icons'
import { Button, Card, Col, Empty, Flex, Progress, Row, Spin, Statistic, Table, Tag, Typography } from 'antd'
import { useEffect } from 'react'
import MyWords from '../components/MyWords'

export default function ProgressPage({ stats, reload }) {
  useEffect(() => { reload() }, [reload])
  if (!stats) return <Flex justify="center" style={{ padding: 80 }}><Spin size="large" /></Flex>

  return (
    <div className="page">
      <Typography.Title level={2} style={{ marginTop: 0 }}>My progress</Typography.Title>
      <Row gutter={[16, 16]}>
        <Col xs={12} md={6}><Card><Statistic title="Level" value={`${stats.level}`} suffix={stats.level_name} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="Streak" value={stats.streak} suffix="days" /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="Words learned" value={stats.words_learned} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="Words seen" value={stats.words_seen} /></Card></Col>
      </Row>

      <MyWords />

      <Card title="Daily scores" style={{ marginTop: 16 }}
        extra={<Typography.Text type="secondary">5 sessions ka average 7.5+ ho to level up</Typography.Text>}>
        {stats.sessions.length === 0 ? <Empty description="Abhi koi session complete nahi hua" /> : (
          <Table
            size="small"
            pagination={false}
            rowKey="day"
            dataSource={stats.sessions}
            columns={[
              { title: 'Day', dataIndex: 'day', width: 130 },
              { title: 'Level', dataIndex: 'level', width: 80, render: (l) => <Tag color="geekblue">{l}</Tag> },
              {
                title: 'Score', dataIndex: 'score',
                render: (s) => <Progress percent={s * 10} format={() => `${s}/10`} size="small" />,
              },
            ]}
          />
        )}
      </Card>

      <Card title="Export your data (CSV / Excel)" style={{ marginTop: 16 }}>
        <Flex gap={8} wrap>
          <Button icon={<DownloadOutlined />} href="/api/export/words.csv">Words</Button>
          <Button icon={<DownloadOutlined />} href="/api/export/sessions.csv">Sessions</Button>
          <Button icon={<DownloadOutlined />} href="/api/export/messages.csv">Conversations</Button>
        </Flex>
      </Card>
    </div>
  )
}

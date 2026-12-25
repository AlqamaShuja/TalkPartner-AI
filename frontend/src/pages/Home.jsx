import { CheckCircleFilled } from '@ant-design/icons'
import { Alert, App, Button, Card, Col, Flex, Popconfirm, Row, Spin, Statistic, Steps, Typography } from 'antd'
import { agoLabel, shortDay } from '../dates'
import { api } from '../api'
import PendingLessons from '../components/PendingLessons'
import { useLoad } from '../hooks'

export default function Home({ settings, today, todayLoading, todayError, stats, minutes, goal, go, openLesson, refresh }) {
  const dash = useLoad(() => api.dashboard(7))
  const { message } = App.useApp()
  if (todayError) {
    return (
      <div className="page">
        <Alert type="error" showIcon title="Could not load today's lesson" description={todayError}
          action={<Button onClick={refresh}>Retry</Button>} />
      </div>
    )
  }
  if (todayLoading && !today) {
    return <Flex justify="center" style={{ padding: 80 }}><Spin size="large" tip="Preparing today's lesson…"><div /></Spin></Flex>
  }

  const allWords = [...(today?.new_words || []), ...(today?.review_words || [])]
  const wordsDone = allWords.filter((w) => w.done_today).length
  const steps = [
    { key: 'words', title: 'New Words', description: `${wordsDone}/${allWords.length} words practised · ~4 min`, done: allWords.length > 0 && wordsDone === allWords.length },
    { key: 'reading', title: 'Reading Aloud', description: 'Read a paragraph aloud · ~4 min', done: today?.steps?.reading.complete },
    { key: 'topic', title: 'Topic Talk', description: today?.topic ? `“${today.topic.title}” · ~6 min` : '~6 min', done: today?.steps?.topic.complete },
    { key: 'roleplay', title: 'Daily Life Roleplay', description: today?.roleplay ? `${today.roleplay.title} · ~4 min` : '~4 min', done: today?.steps?.roleplay.complete },
    { key: 'feedback', title: 'Feedback', description: 'Today\'s mistakes and tomorrow\'s focus · 1 min', done: today?.finished },
  ]
  const current = steps.findIndex((s) => !s.done)
  const allDone = !today?.past && (today?.finished || current === -1)
  const newLesson = async () => {
    try { await api.resetToday(); message.success('New lesson ready – new words, reading, topic and situation'); refresh() } catch (e) { message.error(e.message) }
  }

  return (
    <div className="page">
      <Typography.Title level={2} style={{ marginTop: 0 }}>
        {today?.finished ? 'Great job today! 🎉' : "Today's practice"}
      </Typography.Title>
      {today?.started && today.started !== today.day && !allDone && (
        <Alert type="info" showIcon style={{ marginBottom: 16 }}
          title={`This is your unfinished lesson from ${shortDay(today.started)} (${agoLabel(today.started, today.day)}) – continue where you left off`}
          description="A new lesson starts only when this one is finished. Words, reading, topic and chat are all kept."
          action={(
            <Popconfirm title="Start a new lesson?" description="This unfinished lesson stays in the Dashboard – you can finish it later."
              okText="Yes, new lesson" cancelText="No" onConfirm={async () => {
                newLesson()
              }}>
              <Button size="small">Start a new lesson</Button>
            </Popconfirm>
          )} />
      )}
      {allDone && (
        <Alert type="success" showIcon style={{ marginBottom: 16 }}
          title="Today's lesson is done. Want to keep going?"
          description="Start another lesson now: new words, a new paragraph, a new topic and a new situation. What you did is kept."
          action={(
            <Popconfirm title="Start another lesson?" description="You get new words, reading, topic and situation."
              okText="Yes, start" cancelText="No" onConfirm={newLesson}>
              <Button type="primary">Start another lesson</Button>
            </Popconfirm>
          )} />
      )}
      <Typography.Paragraph type="secondary">
        {goal} minutes a day. Click any step, or go through them in order. Your AI partner{' '}
        <b>{settings.persona}</b> is waiting for you.
      </Typography.Paragraph>

      <Row gutter={[16, 16]} style={{ marginBottom: 20 }}>
        <Col xs={12} md={6}><Card><Statistic title="Today" value={minutes} suffix={`/ ${goal} min`} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="Streak" value={stats?.streak || 0} suffix="days" /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="Words learned" value={stats?.words_learned || 0} /></Card></Col>
        <Col xs={12} md={6}><Card><Statistic title="Level" value={settings.level} /></Card></Col>
      </Row>

      <Card>
        <Steps
          orientation="vertical"
          current={current === -1 ? steps.length : current}
          items={steps.map((s) => ({
            title: <a onClick={() => go(s.key)}>{s.title}</a>,
            content: s.description,
            icon: s.done ? <CheckCircleFilled style={{ color: 'var(--tp-green)' }} /> : undefined,
          }))}
        />
        <Button type="primary" size="large" onClick={() => go(steps[current === -1 ? 0 : current].key)}>
          {current === 0 && !wordsDone ? 'Start' : current === -1 ? 'Practice more' : 'Continue'}
        </Button>
      </Card>

      <div style={{ marginTop: 20 }}>
        <PendingLessons pending={dash.data?.pending} today={dash.data?.today} openLesson={openLesson} limit={2} onMore={() => go('dashboard')} />
      </div>

      {today?.finished && today.session && (
        <Card style={{ marginTop: 16 }}>
          <Typography.Text strong>Today's score: {today.session.score}/10</Typography.Text>
          <Typography.Paragraph style={{ marginTop: 8, marginBottom: 0 }}>{today.session.feedback.summary_ur}</Typography.Paragraph>
        </Card>
      )}
    </div>
  )
}

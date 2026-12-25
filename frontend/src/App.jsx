import {
  BarChartOutlined, BookOutlined, CommentOutlined, CoffeeOutlined, DashboardOutlined, FireOutlined, HomeOutlined,
  BlockOutlined,
  AudioOutlined,
  ProfileOutlined,
  SoundOutlined,
  ReadOutlined, SettingOutlined, StarOutlined, TrophyOutlined, WechatOutlined, MoonOutlined, SunOutlined,
} from '@ant-design/icons'
import { Alert, Button, Flex, Layout, Menu, Progress, Spin, Switch, Tag, Tooltip, Typography } from 'antd'
import { useTheme } from './theme'
import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { agoLabel, shortDay } from './dates'
import { useLoad } from './hooks'
import { SelectionToBank } from './components/AddToBank'
import HelpChat from './components/HelpChat'
import Conversation from './pages/Conversation'
import Dashboard from './pages/Dashboard'
import Feedback from './pages/Feedback'
import Home from './pages/Home'
import Onboarding from './pages/Onboarding'
import ProgressPage from './pages/Progress'
import Reading from './pages/Reading'
import Settings from './pages/Settings'
import Patterns from './pages/Patterns'
import Pronunciation from './pages/Pronunciation'
import Twisters from './pages/Twisters'
import WordBank from './pages/WordBank'
import Words from './pages/Words'

const { Sider, Header, Content } = Layout
const DAILY_GOAL_MIN = 20
const PRACTICE_PAGES = new Set(['words', 'reading', 'topic', 'roleplay', 'free', 'twisters', 'pronunciation', 'patterns'])
const LESSON_PAGES = new Set(['words', 'reading', 'topic', 'roleplay'])  // can also open an earlier day's lesson

/** Page (and earlier lesson day) live in the address, so a browser refresh stays where you were: #words@2026-12-17 */
function readHash() {
  const [page, day] = window.location.hash.slice(1).split('@')
  const known = MENU.some((m) => m.key === page)
  return { page: known ? page : 'home', day: LESSON_PAGES.has(page) && /^\d{4}-\d\d-\d\d$/.test(day || '') ? day : null }
}

const MENU = [
  { key: 'home', icon: <HomeOutlined />, label: 'Today' },
  { key: 'dashboard', icon: <DashboardOutlined />, label: 'Dashboard' },
  { type: 'divider' },
  { key: 'words', icon: <StarOutlined />, label: '1. New Words' },
  { key: 'reading', icon: <ReadOutlined />, label: '2. Reading' },
  { key: 'topic', icon: <CommentOutlined />, label: '3. Topic Talk' },
  { key: 'roleplay', icon: <CoffeeOutlined />, label: '4. Daily Life' },
  { key: 'feedback', icon: <TrophyOutlined />, label: '5. Feedback' },
  { type: 'divider' },
  { key: 'free', icon: <WechatOutlined />, label: 'Free Talk' },
  { key: 'patterns', icon: <BlockOutlined />, label: 'Sentence Patterns' },
  { key: 'wordbank', icon: <ProfileOutlined />, label: 'Word Bank' },
  { key: 'pronunciation', icon: <AudioOutlined />, label: 'Pronunciation' },
  { key: 'twisters', icon: <SoundOutlined />, label: 'Tongue Twisters' },
  { key: 'progress', icon: <BarChartOutlined />, label: 'My Progress' },
  { key: 'settings', icon: <SettingOutlined />, label: 'Settings' },
]

function usePracticeTimer(day, active) {
  const key = `tp-time-${day}`
  const [secs, setSecs] = useState(() => Number(localStorage.getItem(key) || 0))
  useEffect(() => { setSecs(Number(localStorage.getItem(key) || 0)) }, [key])
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      setSecs((s) => {
        localStorage.setItem(key, String(s + 1))
        return s + 1
      })
    }, 1000)
    return () => clearInterval(t)
  }, [active, key])
  return secs
}

export default function App() {
  const [{ page, day: pastDay }, setView] = useState(readHash)
  const { dark, toggle: toggleTheme } = useTheme()
  const settings = useLoad(api.settings)
  const today = useLoad(api.today)
  const status = useLoad(api.status)
  const stats = useLoad(api.stats)
  const past = useLoad(async () => (pastDay ? api.lesson(pastDay) : null), [pastDay])

  const day = today.data?.day || new Date().toISOString().slice(0, 10)
  const secs = usePracticeTimer(day, PRACTICE_PAGES.has(page))
  const minutes = Math.floor(secs / 60)

  const refresh = useCallback(() => {
    today.reload()
    stats.reload()
    settings.reload()
    past.reload()
  }, [today, stats, settings, past])

  useEffect(() => {
    const onHash = () => setView(readHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const open = (key, lessonDay = null) => {
    window.location.hash = lessonDay ? `${key}@${lessonDay}` : key
    if (key === 'home') { today.reload(); stats.reload() }  // show what was just finished
  }
  // inside an earlier lesson its own steps stay on that day; every other page goes back to today
  const go = (key) => open(key, LESSON_PAGES.has(key) ? pastDay : null)

  if (settings.loading && !settings.data) {
    return <Flex align="center" justify="center" style={{ height: '100vh' }}><Spin size="large" /></Flex>
  }
  if (settings.error) {
    return (
      <div className="page">
        <Alert type="error" showIcon title="Cannot reach the TalkPartner server"
          description="Start it with start.bat, then refresh this page." />
      </div>
    )
  }

  const s = settings.data
  if (s.onboarded !== '1') {
    return <Onboarding settings={s} onDone={async () => { await api.resetToday(); refresh() }} />
  }

  const llm = status.data?.llm
  const problems = []
  if (status.data && !llm?.running) problems.push('Ollama is not running. Open the Ollama app (it starts from the Start menu).')
  else if (status.data && !llm?.model_ready) problems.push(`AI model missing. In a terminal run:  ollama pull ${llm.model}`)
  if (status.data && !status.data.tts_ready) problems.push('Voice model missing. Run setup.bat once.')

  const common = { settings: s, today: today.data, todayLoading: today.loading, todayError: today.error, refresh, go, openLesson: (d, key) => open(key, d) }
  const pastLesson = past.data?.day === pastDay ? past.data : null
  const lesson = { ...common, today: pastDay ? pastLesson : today.data }
  const lessonKey = `${pastDay || 'today'}`
  const pages = {
    home: <Home {...common} stats={stats.data} minutes={minutes} goal={DAILY_GOAL_MIN} />,
    dashboard: <Dashboard {...common} />,
    words: <Words key={lessonKey} {...lesson} />,
    reading: <Reading key={lessonKey} {...lesson} />,
    topic: <Conversation key={`topic-${lessonKey}-${lesson.today?.topic?.id}`} mode="topic" {...lesson} />,
    roleplay: <Conversation key={`roleplay-${lessonKey}-${lesson.today?.roleplay?.id}`} mode="roleplay" {...lesson} />,
    free: <Conversation key="free" mode="free" {...common} />,
    pronunciation: <Pronunciation />,
    patterns: <Patterns settings={s} />,
    twisters: <Twisters />,
    wordbank: <WordBank />,
    feedback: <Feedback {...common} />,
    progress: <ProgressPage stats={stats.data} reload={stats.reload} />,
    settings: <Settings settings={s} onSaved={refresh} />,
  }

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider theme="light" width={220} breakpoint="lg" collapsedWidth={0}
        style={{ borderRight: '1px solid var(--tp-border)', position: 'sticky', top: 0, height: '100vh', overflowY: 'auto', zIndex: 20 }}>
        <Flex align="center" gap={8} style={{ padding: '18px 20px' }}>
          <BookOutlined style={{ fontSize: 22, color: 'var(--tp-primary)' }} />
          <Typography.Title level={4} style={{ margin: 0 }}>TalkPartner</Typography.Title>
        </Flex>
        <Menu mode="inline" selectedKeys={[page]} items={MENU} onClick={(e) => go(e.key)} style={{ borderInlineEnd: 0 }} />
      </Sider>
      <Layout>
        <Header style={{ background: 'var(--tp-surface)', borderBottom: '1px solid var(--tp-border)', padding: '0 24px', height: 60, position: 'sticky', top: 0, zIndex: 10 }}>
          <Flex align="center" justify="space-between" style={{ height: '100%' }}>
            <Flex align="center" gap={10}>
              <Typography.Text strong>Hi{s.name ? `, ${s.name}` : ''}!</Typography.Text>
              <Tag color="blue">{s.level} · {s.levels.find((l) => l.code === s.level)?.name}</Tag>
              {stats.data?.streak > 0 && <Tag icon={<FireOutlined />} color="orange">{stats.data.streak} day streak</Tag>}
            </Flex>
            <Flex align="center" gap={18}>
            <Tooltip title={dark ? 'Switch to light theme' : 'Switch to dark theme'}>
              <Switch className="theme-switch" checked={dark} onChange={toggleTheme} aria-label="Dark theme"
                checkedChildren={<MoonOutlined />} unCheckedChildren={<SunOutlined />} />
            </Tooltip>
            <Flex align="center" gap={10} style={{ width: 230 }}>
              <Typography.Text type="secondary" style={{ whiteSpace: 'nowrap', fontSize: 13 }}>
                {minutes} / {DAILY_GOAL_MIN} min
              </Typography.Text>
              <Progress percent={Math.min(100, Math.round((secs / 60 / DAILY_GOAL_MIN) * 100))} size="small" showInfo={false} />
            </Flex>
            </Flex>
          </Flex>
        </Header>
        <Content>
          <SelectionToBank />
          <HelpChat page={String(MENU.find((m) => m.key === page)?.label || '').replace(/^\d+\.\s*/, '')}
            lifted={page === 'reading'} />
          {problems.length > 0 && (
            <div style={{ maxWidth: 920, margin: '16px auto 0', padding: '0 20px' }}>
              <Alert type="warning" showIcon title="Setup needed"
                description={<ul style={{ margin: 0, paddingLeft: 18 }}>{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
                action={<a onClick={status.reload}>Re-check</a>} />
            </div>
          )}
          {pastDay && (
            <div style={{ maxWidth: 920, margin: '16px auto 0', padding: '0 20px' }}>
              <Alert type="info" showIcon
                title={`You are doing the lesson of ${shortDay(pastDay)}${today.data ? ` (${agoLabel(pastDay, today.data.day)})` : ''}`}
                action={<Button size="small" onClick={() => open(page)}>Go to today's lesson</Button>} />
            </div>
          )}
          {!LESSON_PAGES.has(page) || lesson.today ? pages[page]
            : (pastDay ? past.error : today.error) ? (
              <div className="page"><Alert type="error" showIcon title="Could not load the lesson" description={pastDay ? past.error : today.error}
                action={<Button onClick={refresh}>Retry</Button>} /></div>
            ) : <Flex justify="center" style={{ padding: 80 }}><Spin size="large" /></Flex>}
        </Content>
      </Layout>
    </Layout>
  )
}

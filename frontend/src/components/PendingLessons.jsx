import { CheckCircleFilled, RightOutlined } from '@ant-design/icons'
import { Button, Card, Flex, Typography } from 'antd'
import { useState } from 'react'
import { agoLabel, shortDay, weekday } from '../dates'

const PARTS = [
  ['words', 'Words', (s) => `${s.done}/${s.total}`],
  ['reading', 'Reading', () => ''],
  ['topic', 'Topic Talk', (s) => (s.done ? `${s.done}/${s.total}` : '')],
  ['roleplay', 'Daily Life', (s) => (s.done ? `${s.done}/${s.total}` : '')],
]

/** Earlier lessons with something left. Each part opens that day's lesson right there. */
export default function PendingLessons({ pending, today, openLesson, limit = 3, onMore }) {
  const [all, setAll] = useState(false)
  if (!pending?.length) return null
  const shown = all ? pending : pending.slice(0, limit)
  return (
    <Card title="Adhoora kaam – jahan chhora tha wahin se shuru karein" style={{ marginBottom: 20 }}
      extra={<Typography.Text type="secondary">{pending.length} din</Typography.Text>}>
      {shown.map((p) => {
        const next = PARTS.find(([k]) => !p.steps[k].complete)[0]
        return (
          <Flex key={p.day} className="pending-row" align="center" justify="space-between" gap={12} wrap>
            <div style={{ minWidth: 120 }}>
              <Typography.Text strong>{agoLabel(p.day, today)}</Typography.Text>
              <div><Typography.Text type="secondary" style={{ fontSize: 13 }}>{weekday(p.day)}, {shortDay(p.day)}</Typography.Text></div>
            </div>
            <Flex gap={6} wrap style={{ flex: 1 }}>
              {PARTS.map(([k, label, detail]) => {
                const s = p.steps[k]
                return (
                  <Button key={k} size="small" type={s.complete ? 'text' : 'default'} title={p[k] || undefined}
                    icon={s.complete ? <CheckCircleFilled style={{ color: '#389e0d' }} /> : undefined}
                    onClick={() => openLesson(p.day, k)}>
                    {label} {detail(s)}
                  </Button>
                )
              })}
            </Flex>
            <Button type="primary" onClick={() => openLesson(p.day, next)}>Continue <RightOutlined /></Button>
          </Flex>
        )
      })}
      {pending.length > limit && (
        <Button type="link" style={{ paddingLeft: 0, marginTop: 8 }} onClick={onMore || (() => setAll(!all))}>
          {all ? 'Kam dikhayein' : `Sab ${pending.length} din dekhein`}
        </Button>
      )}
    </Card>
  )
}

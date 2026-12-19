import { Card, Tooltip, Typography } from 'antd'
import { shortDay } from '../dates'

/** Round axis top that splits into two whole steps. */
function niceMax(v) {
  for (const m of [4, 10, 20, 30, 40, 60, 80, 100]) if (v <= m) return m
  return Math.ceil(v / 100) * 100
}

/** One value per day as thin columns. `null` = nothing recorded that day. */
export default function BarChart({ title, note, data, field, unit = '', max }) {
  const values = data.map((d) => d[field])
  const top = max || niceMax(Math.max(0, ...values.map((v) => v || 0)))
  const any = values.some((v) => v)
  const last = values.findLastIndex((v) => v)          // label only the latest value
  const every = Math.ceil(data.length / 5)             // ~5 date labels, always including today
  return (
    <Card size="small" className="viz" styles={{ body: { padding: 16 } }}>
      <Typography.Text strong>{title}</Typography.Text>
      <div className="viz-note">{note}</div>
      <div className="viz-plot">
        {[top, top / 2, 0].map((t) => (
          <div key={t} className="viz-grid" style={{ bottom: `${(t / top) * 100}%` }}><span>{t}</span></div>
        ))}
        {!any && <div className="viz-empty">Is arse mein abhi data nahi</div>}
        <div className="viz-cols">
          {data.map((d, i) => {
            const v = d[field]
            const label = v == null ? 'nahi kiya' : `${v}${unit}`
            return (
              <Tooltip key={d.day} title={<><b>{label}</b><br />{shortDay(d.day)}</>}>
                <div className="viz-col" tabIndex={0} role="img" aria-label={`${title}, ${shortDay(d.day)}: ${label}`}>
                  {v > 0 && (
                    <div className="viz-bar" style={{ height: `${Math.min(100, (v / top) * 100)}%` }}>
                      {i === last && <span className="viz-val">{v}{unit}</span>}
                    </div>
                  )}
                </div>
              </Tooltip>
            )
          })}
        </div>
      </div>
      <div className="viz-x">
        {data.map((d, i) => <div key={d.day}>{(data.length - 1 - i) % every === 0 && <span>{shortDay(d.day)}</span>}</div>)}
      </div>
    </Card>
  )
}

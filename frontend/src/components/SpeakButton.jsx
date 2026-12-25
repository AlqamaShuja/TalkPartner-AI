import { LoadingOutlined, PauseCircleFilled, SoundOutlined } from '@ant-design/icons'
import { Button, Tag, Tooltip } from 'antd'
import { speaker } from '../audio'
import { useSpeakerState } from '../hooks'

/**
 * Play button for any text. Shows a spinner while the voice is being prepared, a pause icon while playing
 * (click again to stop).
 * as: 'button' (default) | 'link' | 'tag'
 */
export default function SpeakButton({ text, opts, as = 'button', children, size = 'small', type = 'text', style, ...rest }) {
  const state = useSpeakerState()
  const mine = state.text === text && state.status !== 'idle'
  const loading = mine && state.status === 'loading'
  const playing = mine && state.status === 'playing'
  const icon = loading ? <LoadingOutlined /> : playing ? <PauseCircleFilled style={{ color: 'var(--tp-primary)' }} /> : <SoundOutlined />
  const onClick = (e) => {
    e.stopPropagation()
    speaker.toggle(text, opts)
  }
  const tip = loading ? 'Loading voice…' : playing ? 'Stop' : 'Listen'

  if (as === 'link') {
    return <a onClick={onClick} style={style}>{icon} {children}</a>
  }
  if (as === 'tag') {
    return (
      <Tag onClick={onClick} color={mine ? 'blue' : undefined}
        style={{ cursor: 'pointer', fontSize: 14, padding: '2px 8px', ...style }}>
        {icon} {children}
      </Tag>
    )
  }
  return (
    <Tooltip title={tip}>
      <Button size={size} type={type} icon={icon} onClick={onClick} style={style} {...rest}>{children}</Button>
    </Tooltip>
  )
}

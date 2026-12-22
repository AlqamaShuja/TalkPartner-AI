import { PauseCircleFilled, PlayCircleFilled } from '@ant-design/icons'
import { Button, Tooltip } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { speaker } from '../audio'

let current = null // only one clip plays at a time

/** Small "▶ My voice" button that plays the learner's own recording. */
export default function VoiceClip({ url, label = 'My voice', light = false }) {
  const audio = useRef(null)
  const [playing, setPlaying] = useState(false)

  // new recording -> drop the old player so ▶ always plays the latest clip
  useEffect(() => {
    setPlaying(false)
    return () => {
      audio.current?.pause()
      audio.current = null
    }
  }, [url])
  if (!url) return null

  const toggle = (e) => {
    e.stopPropagation()
    if (!audio.current) {
      audio.current = new Audio(url)
      audio.current.onended = () => setPlaying(false)
      audio.current.onpause = () => setPlaying(false)
      audio.current.onplay = () => setPlaying(true)
      audio.current.onerror = () => setPlaying(false)
    }
    if (playing) return audio.current.pause()
    speaker.stop()
    if (current && current !== audio.current) current.pause()
    current = audio.current
    audio.current.currentTime = 0
    audio.current.play().catch(() => setPlaying(false))
  }

  return (
    <Tooltip title="Listen to your recording">
      <Button
        size="small"
        type={light ? 'text' : 'default'}
        icon={playing ? <PauseCircleFilled /> : <PlayCircleFilled />}
        onClick={toggle}
        style={light ? { color: '#fff', background: 'rgba(255,255,255,0.18)' } : undefined}
      >
        {label}
      </Button>
    </Tooltip>
  )
}

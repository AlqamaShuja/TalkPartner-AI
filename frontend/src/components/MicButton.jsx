import { AudioOutlined, LoadingOutlined, StopOutlined } from '@ant-design/icons'
import { Button, Flex, Tooltip, Typography } from 'antd'

/** Big mic button with a live loudness bar. state comes from useVoiceInput(). */
export default function MicButton({ state, level, onStart, onStop, size = 'large', label = true, disabled }) {
  const listening = state === 'listening'
  const thinking = state === 'thinking'
  return (
    <Flex align="center" gap={12}>
      <Tooltip title={listening ? 'Click to stop & send' : 'Click and speak'}>
        <Button
          type="primary"
          danger={listening}
          shape="circle"
          size={size}
          className={listening ? 'mic-pulse' : ''}
          style={size === 'large' ? { width: 56, height: 56, fontSize: 22 } : undefined}
          icon={thinking ? <LoadingOutlined /> : listening ? <StopOutlined /> : <AudioOutlined />}
          disabled={disabled || thinking}
          onClick={listening ? onStop : onStart}
        />
      </Tooltip>
      {label && (
        <Flex vertical gap={4}>
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            {listening ? 'Listening… click ■ when you finish' : thinking ? 'Understanding…' : 'Tap to speak'}
          </Typography.Text>
          {listening && (
            <div className="level-meter"><div style={{ width: `${Math.round(level * 100)}%` }} /></div>
          )}
        </Flex>
      )}
    </Flex>
  )
}

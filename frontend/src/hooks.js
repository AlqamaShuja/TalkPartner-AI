import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { Recorder, speaker } from './audio'

/** { status: 'idle' | 'loading' | 'playing', text } of the AI voice */
export function useSpeakerState() {
  const [state, setState] = useState(speaker.state)
  useEffect(() => speaker.onChange(setState), [])
  return state
}

/** true while the AI voice is loading or playing */
export function useSpeaking() {
  return useSpeakerState().status !== 'idle'
}

/**
 * Mic input: listen() records until you pause, then returns the transcribed text ('' if nothing heard).
 * state: 'idle' | 'listening' | 'thinking'
 */
export function useVoiceInput() {
  const rec = useRef(null)
  const [state, setState] = useState('idle')
  const [level, setLevel] = useState(0)

  /**
   * Records until the learner clicks stop (manual) and transcribes.
   * Returns { text, url } – url plays back the learner's own recording ('' text if nothing heard).
   * opts.hint: what the learner is probably talking about – improves recognition.
   */
  const listen = useCallback(async ({ hint = '', source = '', manual = true, ...opts } = {}) => {
    speaker.stop()
    rec.current = new Recorder()
    setState('listening')
    try {
      const blob = await rec.current.record({ ...opts, manual, onLevel: setLevel })
      if (!blob) return { text: '', url: '' }
      setState('thinking')
      let r
      try {
        r = await api.stt(blob, hint, source)
      } catch {
        r = await api.stt(blob, hint, source) // one retry: the recording is still in memory
      }
      const { text, audio_url } = r
      // audio_url: saved copy on the server (survives refresh); blob url as fallback
      return { text: text || '', url: audio_url || URL.createObjectURL(blob) }
    } finally {
      setState('idle')
      setLevel(0)
    }
  }, [])

  const stop = useCallback(() => rec.current?.stop(), [])

  useEffect(() => () => rec.current?.stop(), [])
  return { state, level, listen, stop }
}

/** load data once with loading / error / reload */
export function useLoad(fn, deps = []) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setData(await fn())
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => { reload() }, [reload])
  return { data, setData, error, loading, reload }
}

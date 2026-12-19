import { api } from './api'

/* ------------------------------------------------------------------ Recorder
 * Records from the mic and stops by itself after a pause in speech (simple voice-activity detection).
 */
let stream = null

async function getStream() {
  if (stream && stream.active) return stream
  const deviceId = localStorage.getItem('tp-mic') || undefined
  stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: true, noiseSuppression: true, autoGainControl: true,
    },
  }).catch((e) => {
    if (deviceId && e.name === 'OverconstrainedError') { // saved mic unplugged -> default mic
      localStorage.removeItem('tp-mic')
      return navigator.mediaDevices.getUserMedia({ audio: true })
    }
    throw e
  })
  return stream
}

/** All microphones (labels appear after mic permission is given). */
export async function listMics() {
  await getStream()
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.filter((d) => d.kind === 'audioinput')
}

/** Name of the mic in use right now. */
export function currentMicLabel() {
  return stream?.getAudioTracks()[0]?.label || ''
}

/** Switch microphone (deviceId '' = system default). */
export function setMic(deviceId) {
  if (deviceId) localStorage.setItem('tp-mic', deviceId)
  else localStorage.removeItem('tp-mic')
  stream?.getTracks().forEach((t) => t.stop())
  stream = null
}

export class Recorder {
  constructor() {
    this.active = false
    this._stopRequested = false
  }

  /**
   * @returns {Promise<Blob|null>} recorded audio, or null if nothing was said.
   * options: silenceMs (pause that ends the turn), maxMs, noSpeechMs, onLevel(0..1), onSpeech()
   *          manual: true = never stop by itself; only stop() (or maxMs) ends the recording
   */
  async record({ silenceMs = 1400, maxMs, noSpeechMs = 9000, onLevel, onSpeech, keepAll = false, onStats, manual = false } = {}) {
    maxMs = maxMs ?? (manual ? 300000 : 45000)
    const s = await getStream()
    const ctx = new AudioContext()
    const src = ctx.createMediaStreamSource(s)
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    src.connect(analyser)
    const buf = new Float32Array(analyser.fftSize)

    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : ''
    const rec = new MediaRecorder(s, mime ? { mimeType: mime } : undefined)
    const chunks = []
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)

    this.active = true
    this._stopRequested = false
    const started = performance.now()
    let noiseFloor = 0.008
    let speaking = false
    let speechMs = 0
    let lastVoice = started
    let peak = 0

    return new Promise((resolve) => {
      const finish = () => {
        clearInterval(timer)
        if (rec.state !== 'inactive') rec.stop()
      }
      rec.onstop = () => {
        ctx.close()
        this.active = false
        onLevel?.(0)
        onStats?.({ peak, speechMs, threshold: Math.max(0.015, noiseFloor * 2.2) })
        const hadSpeech = speechMs > 250 || (this._stopRequested && chunks.length)
        resolve(hadSpeech || keepAll ? new Blob(chunks, { type: rec.mimeType || 'audio/webm' }) : null)
      }
      rec.start(250)

      const timer = setInterval(() => {
        analyser.getFloatTimeDomainData(buf)
        let sum = 0
        for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i]
        const rms = Math.sqrt(sum / buf.length)
        const now = performance.now()
        peak = Math.max(peak, rms)
        onLevel?.(Math.min(1, rms * 12))

        // learn the background noise during the first moments / quiet parts
        if (!speaking && now - started < 600) noiseFloor = Math.max(noiseFloor, rms * 0.9)
        const threshold = Math.max(0.015, noiseFloor * 2.2)

        if (rms > threshold) {
          if (!speaking) onSpeech?.()
          speaking = true
          speechMs += 50
          lastVoice = now
        }
        if (this._stopRequested) return finish()
        if (!manual && speaking && now - lastVoice > silenceMs && speechMs > 250) return finish()
        if (!manual && !speaking && now - started > noSpeechMs) return finish()
        if (now - started > maxMs) return finish()
      }, 50)
    })
  }

  stop() {
    this._stopRequested = true
  }
}

/* ------------------------------------------------------------------ Speaker
 * Speaks text with the local Kokoro voice. Long text is split into sentences so playback starts quickly.
 */
function splitSentences(text) {
  const parts = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [text]
  const out = []
  for (const p of parts.map((x) => x.trim()).filter(Boolean)) {
    // join very short pieces with the previous one ("Mr." / "Oh!")
    if (out.length && (p.length < 12 || out[out.length - 1].length < 12)) out[out.length - 1] += ' ' + p
    else out.push(p)
  }
  return out
}

const IDLE = { status: 'idle', text: null } // status: idle | loading | playing

class Speaker {
  constructor() {
    this.audio = new Audio()
    this.token = 0
    this.listeners = new Set()
    this.state = IDLE
    this.cache = new Map() // "sentence|voice|speed" -> Promise<Blob>, so replays are instant
  }

  get speaking() {
    return this.state.status !== 'idle'
  }

  onChange(fn) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  _set(status, text = null) {
    this.state = status === 'idle' ? IDLE : { status, text }
    this.listeners.forEach((fn) => fn(this.state))
  }

  _fetch(sentence, opts) {
    const key = `${sentence}|${opts.voice || ''}|${opts.speed || ''}`
    let p = this.cache.get(key)
    if (!p) {
      p = api.tts(sentence, opts)
      p.catch(() => this.cache.delete(key))
      this.cache.set(key, p)
      if (this.cache.size > 300) this.cache.delete(this.cache.keys().next().value)
    }
    return p.catch(() => null)
  }

  clearCache() {
    this.cache.clear()
  }

  /** true if this exact text is currently loading or playing */
  isActive(text) {
    return this.speaking && this.state.text === text
  }

  /** Speak, or stop if this same text is already being spoken. */
  toggle(text, opts = {}) {
    if (this.isActive(text)) return this.stop()
    return this.speak(text, opts)
  }

  async speak(text, opts = {}) {
    this.stop()
    const my = ++this.token
    const sentences = splitSentences(text || '')
    if (!sentences.length) return
    this._set('loading', text)
    // start all requests now; the server works through them in order
    const blobs = sentences.map((s) => this._fetch(s, opts))
    try {
      for (const p of blobs) {
        if (this.state.status !== 'playing') this._set('loading', text)
        const blob = await p
        if (my !== this.token) return
        if (!blob) continue
        const url = URL.createObjectURL(blob)
        await new Promise((resolve) => {
          this.audio.src = url
          this.audio.onended = resolve
          this.audio.onerror = resolve
          this.audio.onpause = resolve
          this.audio.onplaying = () => my === this.token && this._set('playing', text)
          this.audio.play().catch(resolve)
        })
        URL.revokeObjectURL(url)
        if (my !== this.token) return
      }
    } finally {
      if (my === this.token) this._set('idle')
    }
  }

  stop() {
    this.token++
    this.audio.pause()
    if (this.state.status !== 'idle') this._set('idle')
  }
}

export const speaker = new Speaker()

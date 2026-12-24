async function request(path, { method = 'GET', body, form, timeout = 200000 } = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeout)
  const opts = { method, signal: ctrl.signal }
  if (form) {
    opts.body = form
  } else if (body !== undefined) {
    opts.headers = { 'Content-Type': 'application/json' }
    opts.body = JSON.stringify(body)
  }
  let res
  try {
    res = await fetch(path, opts)
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('The server did not answer in time. Your text is safe – press Retry.')
    throw new Error('Could not reach the server. Is the app (start.bat) running? Press Retry.')
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`
    try {
      const j = await res.json()
      if (j.detail) detail = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail)
    } catch { /* not json */ }
    throw new Error(detail)
  }
  const type = res.headers.get('content-type') || ''
  return type.includes('application/json') ? res.json() : res
}

export const api = {
  status: () => request('/api/status'),
  settings: () => request('/api/settings'),
  saveSettings: (s) => request('/api/settings', { method: 'POST', body: s }),
  stats: () => request('/api/stats'),
  myWords: () => request('/api/my-words'),
  markRead: (kind, items, read = true) => request(`/api/read/${kind}`, { method: 'POST', body: { items: items.map(String), read } }),
  addWord: (word) => request('/api/words/mine', { method: 'POST', body: { word } }),
  deleteWord: (id) => request(`/api/words/mine/${id}`, { method: 'DELETE' }),
  wordExamples: (id, n, more = false) => request(`/api/words/${id}/examples?n=${n}${more ? '&more=1' : ''}`),
  wordForms: (id, retry = false) => request(`/api/words/${id}/forms${retry ? '?retry=1' : ''}`),
  upgradeWord: (word, sentence) => request('/api/words/upgrade', { method: 'POST', body: { word, sentence } }),
  today: () => request('/api/today'),
  resetToday: () => request('/api/today/reset', { method: 'POST' }),
  setWordLevel: (level) => request('/api/today/word-level', { method: 'POST', body: { level } }),
  pronunciation: () => request('/api/pronunciation'),
  checkPron: (unit, word, spoken) => request('/api/pronunciation/check', { method: 'POST', body: { unit, word, spoken } }),
  savePronQuiz: (unit, score, total) => request('/api/pronunciation/quiz', { method: 'POST', body: { unit, score, total } }),
  patterns: () => request('/api/patterns'),
  patternExamples: (id, n) => request(`/api/patterns/${id}/examples?n=${n}`),
  checkPattern: (id, sentence) => request('/api/patterns/check', { method: 'POST', body: { id, sentence } }),
  twisters: () => request('/api/twisters'),
  checkTwister: (id, step, spoken) => request('/api/twisters/check', { method: 'POST', body: { id, step, spoken } }),
  dashboard: (days) => request(`/api/dashboard?days=${days}`),
  lesson: (day) => request(`/api/lesson/${day}`),
  reading: (day) => request(`/api/reading${day ? `?day=${day}` : ''}`),
  newReading: (day) => request(`/api/reading/new${day ? `?day=${day}` : ''}`, { method: 'POST' }),
  checkReading: (text, spoken, plan_day) => request('/api/reading/check', { method: 'POST', body: { text, spoken, plan_day } }),
  checkWord: (word_id, sentence) => request('/api/words/check', { method: 'POST', body: { word_id, sentence } }),
  define: (word, context = '') => request('/api/define', { method: 'POST', body: { word, context } }),
  chat: (mode, context_id, history, text, plan_day) =>
    request('/api/chat', { method: 'POST', body: { mode, context_id, history, text, plan_day } }),
  suggestions: (kind, refresh = false) => request(`/api/suggestions/${kind}${refresh ? '?refresh=true' : ''}`),
  pick: (kind, payload) => request(`/api/pick/${kind}`, { method: 'POST', body: payload }),
  finish: () => request('/api/session/finish', { method: 'POST' }),
  stt: (blob, hint = '', source = '') => {
    const form = new FormData()
    form.append('audio', blob, 'speech.webm')
    if (hint) form.append('hint', hint)
    if (source) form.append('source', source)
    return request('/api/stt', { method: 'POST', form })
  },
  deleteRecording: (url) =>
    url?.startsWith('/api/recordings/') ? request(url, { method: 'DELETE' }).catch(() => {}) : Promise.resolve(),
  tts: async (text, opts = {}) => {
    const res = await request('/api/tts', { method: 'POST', body: { text, ...opts } })
    return res.blob()
  },
}

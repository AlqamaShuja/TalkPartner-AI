import { StrictMode, useCallback, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App as AntApp, ConfigProvider, theme as antTheme } from 'antd'
import './index.css'
import App from './App.jsx'
import { THEME_KEY, ThemeContext, initialDark } from './theme'

function Root() {
  const [dark, setDark] = useState(initialDark)
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  }, [dark])
  const toggle = useCallback(() => setDark((d) => {
    localStorage.setItem(THEME_KEY, d ? 'light' : 'dark')
    return !d
  }), [])
  const ctx = useMemo(() => ({ dark, toggle }), [dark, toggle])
  return (
    <ThemeContext.Provider value={ctx}>
      <ConfigProvider
        theme={{
          algorithm: dark ? antTheme.darkAlgorithm : antTheme.defaultAlgorithm,
          token: {
            colorPrimary: dark ? '#5c7cfa' : '#3b5bdb',
            borderRadius: 10,
            fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif",
            fontSize: 15,
            ...(dark ? { colorBgLayout: '#0f1320', colorBgContainer: '#171c2b', colorBgElevated: '#1d2335' } : {}),
          },
        }}
      >
        <AntApp>
          <App />
        </AntApp>
      </ConfigProvider>
    </ThemeContext.Provider>
  )
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)

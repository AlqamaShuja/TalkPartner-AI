import { createContext, useContext } from 'react'

export const ThemeContext = createContext({ dark: false, toggle: () => {} })
export const useTheme = () => useContext(ThemeContext)
export const THEME_KEY = 'tp-theme'

/** saved choice, else the computer's own setting */
export function initialDark() {
  const saved = localStorage.getItem(THEME_KEY)
  if (saved) return saved === 'dark'
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches || false
}

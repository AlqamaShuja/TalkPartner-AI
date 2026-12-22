const at = (day) => new Date(`${day}T00:00:00`)

/** "17 Dec" */
export const shortDay = (day) => at(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** "Yesterday", "2 days ago", ... counted from `today` */
export const agoLabel = (day, today) => {
  const n = Math.round((at(today) - at(day)) / 86400000)
  return n === 1 ? 'Yesterday' : `${n} days ago`
}

export const weekday = (day) => at(day).toLocaleDateString('en-GB', { weekday: 'long' })

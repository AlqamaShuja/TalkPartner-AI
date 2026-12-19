const at = (day) => new Date(`${day}T00:00:00`)

/** "17 Dec" */
export const shortDay = (day) => at(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** "Kal", "Parson" or "4 din pehle", counted from `today` */
export const agoLabel = (day, today) => {
  const n = Math.round((at(today) - at(day)) / 86400000)
  return n === 1 ? 'Kal' : n === 2 ? 'Parson' : `${n} din pehle`
}

export const weekday = (day) => at(day).toLocaleDateString('en-GB', { weekday: 'long' })

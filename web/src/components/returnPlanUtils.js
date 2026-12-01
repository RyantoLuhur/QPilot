export const CAMPUS_LOCATIONS = [
  { pattern: /\b(?:d6|block\s*d6?)\b/i, label: 'Block D6', walkMinutes: 6 },
  { pattern: /\b(?:library|lib)\b/i, label: 'XMUM Library', walkMinutes: 7 },
  { pattern: /\b(?:b1|block\s*b1?|canteen)\b/i, label: 'Block B1', walkMinutes: 8 },
  { pattern: /\b(?:a3|block\s*a3?)\b/i, label: 'Block A3', walkMinutes: 8 },
  { pattern: /\b(?:block\s*c|blk\s*c)\b/i, label: 'Block C', walkMinutes: 10 },
  { pattern: /\b(?:ly|hostel|dorm)\b/i, label: 'Hostel (LY)', walkMinutes: 12 },
  { pattern: /\b(?:sports|gym|pool)\b/i, label: 'Sports Complex', walkMinutes: 11 },
]

export function formatClockMinutes(totalMins) {
  const normalized = ((totalMins % (24 * 60)) + 24 * 60) % (24 * 60)
  const hour24 = Math.floor(normalized / 60)
  const period = hour24 >= 12 ? 'PM' : 'AM'
  const hour12 = hour24 % 12 || 12
  const min = String(normalized % 60).padStart(2, '0')
  return `${hour12}:${min} ${period}`
}

export function getNowTotalMins() {
  const now = new Date()
  return now.getHours() * 60 + now.getMinutes()
}

export function extractTimeMinutes(text) {
  const nowMins = getNowTotalMins()
  if (/\b(?:now|right now|already free|free now)\b/i.test(text)) {
    return { mins: nowMins, label: `Now (${formatClockMinutes(nowMins)})` }
  }

  const relativeMatch = text.match(/\bin\s+(\d{1,3})\s*(?:min|mins|minute|minutes)\b/i)
  if (relativeMatch) {
    const offset = Number.parseInt(relativeMatch[1], 10)
    const target = nowMins + offset
    return { mins: target, label: formatClockMinutes(target) }
  }

  const clockMatch = text.match(/\b(\d{1,2})[:.](\d{2})(?:\s*(am|pm))?\b/i)
  if (clockMatch) {
    let hour = Number.parseInt(clockMatch[1], 10)
    const min = Number.parseInt(clockMatch[2], 10)
    const explicitPeriod = clockMatch[3]?.toLowerCase()
    if (min > 59 || hour > 23) return null

    if (explicitPeriod === 'pm' && hour < 12) hour += 12
    else if (explicitPeriod === 'am' && hour === 12) hour = 0
    else if (!explicitPeriod && hour >= 1 && hour <= 11 && nowMins >= 12 * 60) hour += 12

    const total = hour * 60 + min
    return { mins: total, label: formatClockMinutes(total) }
  }

  return null
}

export function extractWalkContext(text) {
  const explicitWalk = text.match(/(\d{1,2})\s*(?:min|mins|minute|minutes)\s*(?:walk|away|to walk)?/i)
  const isRelativeOnly = /\bin\s+\d{1,3}\s*(?:min|mins|minute|minutes)\b/i.test(text)
  const matchedLocation = CAMPUS_LOCATIONS.find((loc) => loc.pattern.test(text))

  if (explicitWalk && !isRelativeOnly) {
    return {
      walkMinutes: Number.parseInt(explicitWalk[1], 10),
      locationLabel: matchedLocation ? matchedLocation.label : null,
      fromLocationDefault: false,
    }
  }

  if (matchedLocation) {
    return {
      walkMinutes: matchedLocation.walkMinutes,
      locationLabel: matchedLocation.label,
      fromLocationDefault: true,
    }
  }

  return null
}

export function buildReturnPlanFromParts({ availableTotalMins, availableText, walkMinutes, locationLabel }) {
  const bufferMinutes = 5
  const safeTotalMins = getNowTotalMins() + 25
  const departTotalMins = safeTotalMins - (walkMinutes + bufferMinutes)
  const leaveByText = formatClockMinutes(departTotalMins)
  const safeArrivalText = formatClockMinutes(safeTotalMins)

  const hasConflict = availableTotalMins !== null && availableTotalMins > departTotalMins
  const earlyMinutes = hasConflict ? availableTotalMins - departTotalMins : 0
  const estimatedArrivalText = hasConflict ? formatClockMinutes(availableTotalMins + walkMinutes) : null

  return {
    ok: true,
    availableTotalMins,
    availableText: availableText || 'Now',
    walkMinutes,
    locationLabel: locationLabel || null,
    bufferMinutes,
    leaveByText,
    safeArrivalText,
    hasConflict,
    earlyMinutes,
    estimatedArrivalText,
    conflictState: hasConflict ? 'negotiating' : 'none',
  }
}

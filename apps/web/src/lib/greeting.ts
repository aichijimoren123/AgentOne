/** A new chat's greeting: the time of day, and the person's name when they have set one. */
export function greetingFor(now: Date, name?: string | null) {
  const hour = now.getHours()
  const part = hour >= 5 && hour < 12 ? 'Morning' : hour >= 12 && hour < 18 ? 'Afternoon' : 'Evening'
  const called = name?.trim()
  return called ? `${part}, ${called}` : `Good ${part.toLowerCase()}`
}

import { useAppStore } from '@/lib/store'

export function getAuthHeaders(): Record<string, string> {
  const token = useAppStore.getState().token
  if (token) {
    return { Authorization: `Bearer ${token}` }
  }
  return {}
}

const TAXI_IDS_KEY = 'dt_taxi_ids'

/**
 * Ids of taxi inquiries this browser created while logged out. The server only
 * returns unowned rows whose ids we can prove, so guest inquiries still show up
 * after login without leaking everyone else's.
 */
export function getKnownTaxiIds(): string {
  try {
    const ids = JSON.parse(localStorage.getItem(TAXI_IDS_KEY) || '[]')
    if (Array.isArray(ids) && ids.length) return `&known=${encodeURIComponent(ids.join(','))}`
  } catch {
    /* ignore */
  }
  return ''
}

export function rememberTaxiId(id: string) {
  try {
    const prev = JSON.parse(localStorage.getItem(TAXI_IDS_KEY) || '[]')
    if (Array.isArray(prev) && !prev.includes(id)) {
      localStorage.setItem(TAXI_IDS_KEY, JSON.stringify([...prev, id].slice(-50)))
    }
  } catch {
    /* ignore */
  }
}

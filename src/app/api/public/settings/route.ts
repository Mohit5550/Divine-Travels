import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { publicJson } from '@/lib/cache'

// SECURITY: only these keys are meant for the public site. Returning the whole
// SiteSetting table exposed every internal/admin-only key (FAQs JSON, feature
// flags, future secrets) to unauthenticated callers.
const PUBLIC_KEYS = new Set([
  'siteName',
  'tagline',
  'seasonAdvisory',
  'whatsapp',
  'phone',
  'email',
  'address',
  'facebook',
  'instagram',
  'youtube',
])

export async function GET() {
  try {
    const all = await db.siteSetting.findMany({
      where: { key: { in: [...PUBLIC_KEYS] } },
    })
    const settings: Record<string, string> = {}
    for (const s of all) {
      settings[s.key] = s.value
    }
    return publicJson(settings)
  } catch {
    return NextResponse.json({ error: 'Failed to fetch settings' }, { status: 500 })
  }
}

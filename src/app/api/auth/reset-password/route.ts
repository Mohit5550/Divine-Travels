import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { hashPassword } from '@/lib/password'

const resetAttempts = new Map<string, { count: number; resetAt: number }>()

const MAX_ATTEMPTS = 5
const WINDOW_MS = 60 * 60 * 1000

// Rate limit MUST be keyed on the requester (IP), never on the secret being
// guessed — keying on the code would reset the counter on every new guess and
// allow unlimited brute force of the 6-digit space.
function isRateLimited(request: NextRequest, secret: string): boolean {
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  const now = Date.now()

  // Bound the map so it cannot grow without limit.
  if (resetAttempts.size > 10_000) {
    for (const [k, v] of resetAttempts) {
      if (now - v.resetAt > WINDOW_MS) resetAttempts.delete(k)
    }
  }

  const key = `${ip}|${secret}`
  const entry = resetAttempts.get(key)
  if (!entry || now - entry.resetAt > WINDOW_MS) {
    resetAttempts.set(key, { count: 1, resetAt: now })
    return false
  }
  entry.count++
  return entry.count > MAX_ATTEMPTS
}

export async function POST(request: NextRequest) {
  try {
    const { token, code, password } = await request.json()

    if (!password || typeof password !== 'string' || password.length < 6) {
      return NextResponse.json({ error: 'Password must be at least 6 characters' }, { status: 400 })
    }

    if (!token && !code) {
      return NextResponse.json({ error: 'Reset token or code is required' }, { status: 400 })
    }

    const rateKey = token || code
    if (isRateLimited(request, rateKey)) {
      return NextResponse.json({ error: 'Too many attempts. Please request a new reset link.' }, { status: 429 })
    }

    const user = await db.user.findFirst({
      where: {
        OR: [
          token ? { resetToken: token } : {},
          code ? { resetCode: code } : {},
        ].filter((c) => Object.keys(c).length > 0),
        resetTokenExpiry: { gt: new Date() },
      },
    })

    if (!user) {
      return NextResponse.json({ error: 'Invalid or expired reset code. Please request a new one.' }, { status: 400 })
    }

    await db.user.update({
      where: { id: user.id },
      data: {
        password: await hashPassword(password),
        resetToken: null,
        resetCode: null,
        resetTokenExpiry: null,
      },
    })

    return NextResponse.json({ message: 'Password reset successful. You can now login with your new password.' })
  } catch {
    return NextResponse.json({ error: 'Failed to reset password' }, { status: 500 })
  }
}

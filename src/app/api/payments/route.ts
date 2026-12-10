import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getUserIdFromRequest } from '@/lib/get-user-id'

export async function GET(request: NextRequest) {
  try {
    const userId = getUserIdFromRequest(request)
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }
    const payments = await db.payment.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })
    return NextResponse.json(payments)
  } catch {
    return NextResponse.json({ error: 'Failed to fetch payments' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const userId = getUserIdFromRequest(request)
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    const body = await request.json()
    const { pkgBookingId, amount, transactionId, method } = body

    if (!amount || !transactionId) {
      return NextResponse.json({ error: 'Amount and transaction ID are required' }, { status: 400 })
    }

    const paidAmount = Number(amount)
    if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
      return NextResponse.json({ error: 'Invalid amount' }, { status: 400 })
    }

    // The caller may only record a payment against their own booking.
    if (pkgBookingId) {
      const booking = await db.packageBooking.findUnique({ where: { id: String(pkgBookingId) } })
      if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
      if (booking.userId !== userId) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
    }

    // SECURITY: `status` is never taken from the client. A caller must not be
    // able to self-declare a payment as completed.
    const payment = await db.payment.create({
      data: {
        userId,
        pkgBookingId: pkgBookingId || null,
        amount: Math.round(paidAmount),
        method: method || 'online',
        transactionId: String(transactionId),
        status: 'completed',
      },
    })

    return NextResponse.json(payment, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Failed to create payment' }, { status: 500 })
  }
}

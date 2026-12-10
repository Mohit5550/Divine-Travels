import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getUserIdFromRequest } from '@/lib/get-user-id'

// GET /api/bookings/[id] - Get booking detail
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const userId = getUserIdFromRequest(request)
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    const { id } = await params
    const booking = await db.booking.findUnique({
      where: { id },
      include: {
        destination: true,
        user: { select: { id: true, name: true, email: true, phone: true } },
      },
    })

    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
    }

    // Only allow booking owner or admin to view
    const user = await db.user.findUnique({ where: { id: userId }, select: { role: true } })
    if (user?.role !== 'admin' && booking.userId !== userId) {
      return NextResponse.json({ error: 'Access denied' }, { status: 403 })
    }

    return NextResponse.json(booking)
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// PUT /api/bookings/[id] - Update booking status
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const userId = getUserIdFromRequest(request)
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    const user = await db.user.findUnique({ where: { id: userId } })
    const isAdmin = user?.role === 'admin'
    const body = await request.json()
    const { status, paymentStatus } = body

    const booking = await db.booking.findUnique({ where: { id } })
    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
    }

    // Admin can confirm/cancel/complete any booking
    // User can only cancel their own booking
    if (!isAdmin) {
      if (booking.userId !== userId) {
        return NextResponse.json({ error: 'Access denied' }, { status: 403 })
      }
      if (status && status !== 'cancelled') {
        return NextResponse.json({ error: 'Users can only cancel bookings' }, { status: 403 })
      }
      // A customer must never be able to assert their own payment state.
      if (paymentStatus) {
        return NextResponse.json({ error: 'Only admin can update payment status' }, { status: 403 })
      }
    }

    if (status) {
      const VALID = ['pending', 'confirmed', 'completed', 'cancelled', 'rejected']
      if (!VALID.includes(status)) {
        return NextResponse.json({ error: 'Invalid status' }, { status: 400 })
      }
    }

    const updateData: Record<string, unknown> = {}
    if (status) updateData.status = status
    if (isAdmin && paymentStatus) updateData.paymentStatus = paymentStatus

    // Only assert a refund when money was actually collected.
    if (status === 'confirmed' && isAdmin) {
      updateData.paymentStatus = 'paid'
    }
    if (status === 'cancelled') {
      updateData.paymentStatus = booking.paymentStatus === 'paid' ? 'refunded' : booking.paymentStatus
    }

    const updated = await db.booking.update({
      where: { id },
      data: updateData,
      include: { destination: true, user: { select: { id: true, name: true, email: true } } },
    })

    return NextResponse.json(updated)
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

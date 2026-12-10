import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { checkPaymentStatus } from '@/lib/kwikupi'
import { getUserIdFromRequest } from '@/lib/get-user-id'
import {
  isValidBookingType,
  fetchBooking,
  computeSummary,
  bookingOwnerId,
  notifyUser,
  notifyAdmin,
} from '@/lib/booking-service'

async function getUser(req: Request) {
  const userId = getUserIdFromRequest(req)
  if (!userId) return null
  return db.user.findUnique({ where: { id: userId } })
}

export async function POST(req: Request, { params }: { params: Promise<{ type: string; id: string }> }) {
  try {
    const { type, id } = await params
    if (!isValidBookingType(type)) return NextResponse.json({ error: 'Invalid booking type' }, { status: 400 })

    const user = await getUser(req)
    if (!user) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

    const body = await req.json()
    const paymentId = body.paymentId
    const payType = body.payType || 'balance'
    if (!paymentId) return NextResponse.json({ error: 'paymentId required' }, { status: 400 })

    const ownerId = await bookingOwnerId(type as any, id)
    if (user.role !== 'admin' && ownerId !== user.id) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

    let status = ''
    let amount = 0
    let orderId = ''
    try {
      const info = await checkPaymentStatus(paymentId)
      status = info.status
      amount = Number(info.amount)
      orderId = info.order_id || ''
    } catch {
      return NextResponse.json({ error: 'Could not verify payment' }, { status: 502 })
    }

    // PENDING is not captured money — only treat real success states as paid.
    const ok = ['TXN_SUCCESS', 'SUCCESS', 'COMPLETED', 'CAPTURED'].includes((status || '').toUpperCase())
    if (!ok) return NextResponse.json({ error: 'Payment not successful', status }, { status: 400 })

    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: 'Invalid payment amount' }, { status: 400 })
    }

    const booking = await fetchBooking(type as any, id)

    // Bind the gateway transaction to THIS booking so a payment made for some
    // other order (or replayed later) cannot be credited here.
    const expectedOrder = (booking as any).paymentOrderId
    if (expectedOrder && orderId && orderId !== expectedOrder) {
      return NextResponse.json({ error: 'Payment does not match this booking' }, { status: 400 })
    }

    // Reject replayed transactions.
    const alreadyRecorded = await db.paymentReceipt.findFirst({
      where: { txnId: paymentId, bookingType: type, bookingId: id },
    })
    if (alreadyRecorded) {
      return NextResponse.json({ error: 'This payment was already recorded' }, { status: 409 })
    }

    const summary = await computeSummary(type as any, booking)

    // Amount actually recorded: respect requested payType but never exceed what
    // is actually outstanding (never fall back to the full total when nothing
    // is due — that would re-charge a fully paid booking).
    let recordAmount = amount
    if (payType === 'advance') recordAmount = Math.min(amount, Math.max(0, summary.advanceDue))
    else if (payType === 'balance' || payType === 'full') recordAmount = Math.min(amount, Math.max(0, summary.balanceDue))
    if (recordAmount <= 0) {
      return NextResponse.json({ error: 'Nothing due for this payment' }, { status: 400 })
    }
    recordAmount = Math.round(recordAmount)

    const receipt = await db.paymentReceipt.create({
      data: {
        userId: ownerId || user.id,
        bookingType: type,
        bookingId: id,
        amount: recordAmount,
        method: 'gateway',
        type: payType,
        txnId: paymentId,
        addedBy: 'user',
        note: null,
        status: 'completed',
      },
    })

    const newSummary = await computeSummary(type as any, booking)
    await (await import('@/lib/booking-service')).getBookingDelegate(type as any).update({
      where: { id },
      data: {
        paymentStatus: newSummary.fullyPaid ? 'completed' : newSummary.advancePaid ? 'advance_paid' : 'partial',
        paymentAmount: newSummary.paid,
        paymentCompletedAt: newSummary.advancePaid ? new Date() : null,
      },
    })

    await notifyAdmin('Payment Received', `${booking.name} paid ₹${recordAmount} (${payType}) for a booking`, 'payment', '/admin')
    if (ownerId) {
      await notifyUser(ownerId, 'Payment Received', `We received your payment of ₹${recordAmount}. Balance due: ₹${newSummary.balanceDue}`, 'payment', '/?view=user-dashboard')
    }

    return NextResponse.json({ receipt, summary: newSummary, status })
  } catch (error: any) {
    console.error('Payment verification failed:', error)
    return NextResponse.json({ error: 'Verification failed' }, { status: 500 })
  }
}

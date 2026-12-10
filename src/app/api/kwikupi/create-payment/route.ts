import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { createPayment, generateOrderId } from '@/lib/kwikupi'
import { getUserIdFromRequest } from '@/lib/get-user-id'

const SERVICE_ALIASES: Record<string, string[]> = {
  'bike-rental': ['bike-rental', 'bike'],
  'taxi-booking': ['taxi-booking', 'taxi'],
  'stay-hotel': ['stay-hotel', 'stay'],
  'stay-camping': ['stay-camping', 'stay'],
  'domestic-tours': ['domestic-tours', 'tour-packages'],
  'spiritual-tours': ['spiritual-tours', 'tour-packages'],
  'international-tours': ['international-tours', 'tour-packages'],
}

// SECURITY: the amount sent to the payment gateway is always recomputed here
// from the package row + date availability + coupon. A client-supplied `amount`
// is never trusted — otherwise anyone could open a ₹1 checkout and have the
// booking marked as paid.
async function quoteAmount(opts: {
  packageId: string
  numberOfPeople: number
  preferredDate: string
  couponCode?: string
  userId: string
}): Promise<{ amount: number } | { error: string; status: number }> {
  const { packageId, numberOfPeople, preferredDate, couponCode, userId } = opts

  const pkg = await db.package.findUnique({ where: { id: String(packageId) } })
  if (!pkg || !pkg.active) return { error: 'Package not found or inactive', status: 404 }

  const people = Math.floor(Number(numberOfPeople))
  if (!Number.isFinite(people) || people < 1 || people > 50) {
    return { error: 'Invalid number of travellers', status: 400 }
  }

  const dateStr = new Date(preferredDate).toISOString().split('T')[0]

  // Unit price allowlist: package price, its original price, or a date-based
  // availability price for this service/date — same rules as booking creation.
  const allowed: number[] = [pkg.price]
  if (pkg.originalPrice && pkg.originalPrice > 0) allowed.push(pkg.originalPrice)
  try {
    const service = pkg.category || ''
    const records = await db.dateAvailability.findMany({
      where: { service: { in: SERVICE_ALIASES[service] || [service] } },
    })
    for (const r of records) {
      const inRange = r.dateTo ? dateStr >= r.date && dateStr <= r.dateTo : r.date === dateStr
      if (inRange && typeof r.price === 'number') allowed.push(r.price)
    }
  } catch {
    // availability is advisory; package price still applies
  }

  const baseTotal = allowed[0] * people

  // Coupon: validate only. usedCount is incremented when the booking row is
  // created (same single point of truth as /api/package-bookings).
  let discount = 0
  const code = typeof couponCode === 'string' ? couponCode.trim().toUpperCase() : ''
  if (code) {
    const coupon = await db.coupon.findUnique({ where: { code } })
    if (!coupon) return { error: 'Invalid coupon code', status: 400 }
    if (!coupon.active) return { error: 'Coupon is no longer active', status: 400 }
    if (coupon.expiresAt && new Date(coupon.expiresAt) < new Date()) {
      return { error: 'Coupon has expired', status: 400 }
    }
    if (coupon.maxUses && coupon.usedCount >= coupon.maxUses) {
      return { error: 'Coupon usage limit reached', status: 400 }
    }
    if (coupon.minAmount && baseTotal < coupon.minAmount) {
      return { error: `Minimum order amount of ₹${coupon.minAmount} required`, status: 400 }
    }
    const c = coupon as any
    if (c.applicableCategory && c.applicableCategory !== 'all' && pkg.category) {
      if (c.applicableCategory.toLowerCase() !== pkg.category.toLowerCase()) {
        return { error: `This coupon code is valid only on ${c.applicableCategory.toUpperCase()} packages`, status: 400 }
      }
    }
    discount = Math.round(baseTotal * (coupon.discountPct / 100))
    if (coupon.maxDiscount && discount > coupon.maxDiscount) discount = coupon.maxDiscount
  }

  return { amount: Math.max(1, Math.round(baseTotal - discount)) }
}

export async function POST(request: NextRequest) {
  try {
    const userId = getUserIdFromRequest(request)
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    const body = await request.json()
    const { customer_name, customer_email, booking_id, service, packageId, numberOfPeople, preferredDate, couponCode } = body

    if (!packageId || !preferredDate) {
      return NextResponse.json({ error: 'packageId and preferredDate are required' }, { status: 400 })
    }

    const quote = await quoteAmount({
      packageId: String(packageId),
      numberOfPeople,
      preferredDate: String(preferredDate),
      couponCode,
      userId,
    })
    if ('error' in quote) {
      return NextResponse.json({ error: quote.error }, { status: quote.status })
    }
    const amount = quote.amount

    const redirectUrl = `${process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3002'}/payment/return?booking_id=${encodeURIComponent(booking_id || '')}&service=${encodeURIComponent(service || 'package')}`

    const orderId = generateOrderId()

    const payData = await createPayment({
      amount,
      order_id: orderId,
      customer_name,
      customer_email,
      redirect_url: redirectUrl,
    })

    return NextResponse.json({
      payment_id: payData.payment_id,
      payment_page: payData.payment_page,
      order_id: orderId,
      amount,
    })
  } catch (error: any) {
    console.error('Payment creation error:', error)
    return NextResponse.json({ error: 'Failed to create payment' }, { status: 500 })
  }
}

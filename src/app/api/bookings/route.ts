import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { notifyAdmin } from '@/lib/notify'
import { getUserIdFromRequest } from '@/lib/get-user-id'

// GET /api/bookings - List bookings
export async function GET(request: NextRequest) {
  try {
    const userId = getUserIdFromRequest(request)
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const all = searchParams.get('all')
    const page = parseInt(searchParams.get('page') || '1')
    const limit = parseInt(searchParams.get('limit') || '20')
    const paginate = searchParams.has('page')
    const skip = (page - 1) * limit

    const user = await db.user.findUnique({ where: { id: userId } })

    let where: Record<string, unknown> = {}
    if (all === 'true' && user?.role === 'admin') {
      // Admin sees all
    } else {
      where.userId = userId
    }

    const [bookings, total] = await Promise.all([
      db.booking.findMany({
        where,
        include: {
          destination: true,
          user: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
        ...(paginate ? { take: limit, skip } : {}),
      }),
      paginate ? db.booking.count({ where }) : Promise.resolve(0),
    ])

    if (paginate) {
      return NextResponse.json({ data: bookings, total, page, totalPages: Math.ceil(total / limit) })
    }
    return NextResponse.json(bookings)
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// POST /api/bookings - Create booking
export async function POST(request: NextRequest) {
  try {
    const userId = getUserIdFromRequest(request)
    if (!userId) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
    }

    const body = await request.json()
    const { destinationId, checkIn, checkOut, guests, phone, specialReqs } = body

    if (!destinationId || !checkIn || !checkOut || !guests) {
      return NextResponse.json({ error: 'Required fields missing' }, { status: 400 })
    }

    const destination = await db.destination.findUnique({ where: { id: String(destinationId) } })
    if (!destination) {
      return NextResponse.json({ error: 'Destination not found' }, { status: 404 })
    }

    const inDate = new Date(checkIn)
    const outDate = new Date(checkOut)
    if (Number.isNaN(inDate.getTime()) || Number.isNaN(outDate.getTime())) {
      return NextResponse.json({ error: 'Invalid dates' }, { status: 400 })
    }
    if (outDate.getTime() <= inDate.getTime()) {
      return NextResponse.json({ error: 'Check-out must be after check-in' }, { status: 400 })
    }
    const heads = Math.floor(Number(guests))
    if (!Number.isFinite(heads) || heads < 1 || heads > 100) {
      return NextResponse.json({ error: 'Invalid guest count' }, { status: 400 })
    }

    // Price is ALWAYS recomputed from the DB row (price × guests × nights).
    // The client's totalPrice is never trusted.
    const nights = Math.max(1, Math.ceil((outDate.getTime() - inDate.getTime()) / 86_400_000))
    const totalPrice = Math.round(Number(destination.price || 0) * heads * nights)

    const booking = await db.booking.create({
      data: {
        userId,
        destinationId: destination.id,
        checkIn: inDate,
        checkOut: outDate,
        guests: heads,
        totalPrice,
        phone: phone || null,
        specialReqs: specialReqs || null,
        status: 'pending',
        paymentStatus: 'pending',
      },
      include: { destination: true },
    })

    const user = await db.user.findUnique({ where: { id: userId } })
    notifyAdmin('New Destination Booking', `${user?.name || 'Someone'} booked ${booking.destination?.name || 'a destination'}`, 'booking', `/admin?tab=bookings`)

    return NextResponse.json(booking, { status: 201 })
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

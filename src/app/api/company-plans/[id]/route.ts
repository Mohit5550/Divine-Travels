import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { getUserIdFromRequest } from '@/lib/get-user-id'

async function requireAdmin(request: NextRequest): Promise<boolean> {
  const userId = getUserIdFromRequest(request)
  if (!userId) return false
  const user = await db.user.findUnique({ where: { id: userId }, select: { role: true } })
  return user?.role === 'admin'
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await requireAdmin(request))) {
      return NextResponse.json({ error: 'Admin only' }, { status: 403 })
    }
    const { id } = await params
    const body = await request.json()
    const plan = await db.companyPlan.update({
      where: { id },
      data: {
        name: body.name,
        description: body.description,
        price: body.price !== undefined ? Number(body.price) : undefined,
        image: body.image,
        category: body.category,
        duration: body.duration,
        highlights: body.highlights ? JSON.stringify(body.highlights) : undefined,
        packageSlug: body.packageSlug !== undefined ? (body.packageSlug || null) : undefined,
        companyId: body.companyId,
        active: body.active,
        order: body.order,
      },
    })
    return NextResponse.json(plan)
  } catch (error) {
    console.error('Error updating plan:', error)
    return NextResponse.json({ error: 'Failed to update plan' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!(await requireAdmin(request))) {
      return NextResponse.json({ error: 'Admin only' }, { status: 403 })
    }
    const { id } = await params
    await db.companyPlan.delete({ where: { id } })
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Error deleting plan:', error)
    return NextResponse.json({ error: 'Failed to delete plan' }, { status: 500 })
  }
}

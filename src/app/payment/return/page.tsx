'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { CheckCircle2, XCircle, Loader2 } from 'lucide-react'
import { getAuthHeaders } from '@/lib/auth-client'

// Identity must be proven with the JWT from the auth store — the server no
// longer accepts the forgeable x-user-id header.
function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { ...getAuthHeaders(), ...extra }
}

function PaymentContent() {
  const searchParams = useSearchParams()
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading')
  const [message, setMessage] = useState('Processing your payment...')

  useEffect(() => {
    const processPayment = async () => {
      try {
        const paymentId =
          searchParams.get('payment_id') ||
          searchParams.get('pay_id') ||
          searchParams.get('id') ||
          searchParams.get('txn_id') ||
          localStorage.getItem('dt_payment_id')

        const bookingId = searchParams.get('booking_id') || localStorage.getItem('dt_booking_id')
        const service = searchParams.get('service') || localStorage.getItem('dt_service') || 'package'
        const pendingApp = localStorage.getItem('dt_pending_app')

        if (!paymentId) {
          setStatus('error')
          setMessage('No payment reference found. Please contact support.')
          return
        }

        let verifyData: any = null
        let paymentSuccess = false

        // Verify payment
        try {
          const verifyRes = await fetch(`/api/kwikupi/verify-payment?payment_id=${paymentId}`)
          if (verifyRes.ok) {
            verifyData = await verifyRes.json()
            const statusUpper = (verifyData.status || '').toUpperCase()
            paymentSuccess = ['TXN_SUCCESS', 'SUCCESS', 'COMPLETED', 'CAPTURED'].includes(statusUpper)
          }
        } catch (err) {
          console.error('Verification error:', err)
        }

        if (paymentSuccess && verifyData) {
          // Best-effort: try to update/create booking, but don't fail the whole flow
          let bookingUpdated = false
          const userId = localStorage.getItem('dt_user_id')

          if (pendingApp) {
            try {
              const formData = JSON.parse(pendingApp)
              const createRes = await fetch('/api/package-bookings', {
                method: 'POST',
                headers: authHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({
                  ...formData,
                  paymentId: verifyData.payment_id,
                  paymentOrderId: verifyData.order_id,
                  paymentStatus: 'completed',
                  paymentAmount: verifyData.amount,
                }),
              })
              bookingUpdated = createRes.ok
              if (createRes.ok) {
                localStorage.removeItem('dt_pending_app')
              }
            } catch {}
            } else if (bookingId && service === 'package') {
            const payType = localStorage.getItem('dt_pay_type') || 'balance'
            if (userId) {
              try {
                let current: any = null
                try {
                  const curRes = await fetch(`/api/package-bookings/${bookingId}`, {
                    headers: authHeaders(),
                  })
                  if (curRes.ok) current = await curRes.json()
                } catch {}
                const existingPaid = current?.paymentAmount || 0
                const total = current?.totalPrice || 0
                const newPaid = existingPaid + (verifyData.amount || 0)
                const isAdvance = payType === 'advance'
                const newStatus = isAdvance
                  ? 'advance_paid'
                  : (newPaid >= total && total > 0 ? 'completed' : 'advance_paid')
                const updateRes = await fetch(`/api/package-bookings/${bookingId}`, {
                  method: 'PUT',
                  headers: authHeaders({ 'Content-Type': 'application/json' }),
                  body: JSON.stringify({
                    paymentId: verifyData.payment_id,
                    paymentOrderId: verifyData.order_id,
                    paymentStatus: newStatus,
                    paymentAmount: newPaid,
                    paymentCompletedAt:
                      newStatus === 'completed'
                        ? new Date().toISOString()
                        : current?.paymentCompletedAt || null,
                  }),
                })
                bookingUpdated = updateRes.ok
              } catch {}
            }

            } else if (bookingId && service === 'unified') {
              const userId = localStorage.getItem('dt_user_id')
              const btype = localStorage.getItem('dt_booking_type') || 'package'
              const payType = localStorage.getItem('dt_pay_type') || 'balance'
              if (userId) {
                try {
                  const updateRes = await fetch(`/api/booking-flow/${btype}/${bookingId}/payments/verify`, {
                    method: 'POST',
                    headers: authHeaders({ 'Content-Type': 'application/json' }),
                    body: JSON.stringify({ paymentId: verifyData.payment_id, payType }),
                  })
                  bookingUpdated = updateRes.ok
                } catch {}
              }
            }

            // Always try to create a Payment record as backup
            const payUserId = userId || (await (async () => {
              try {
                const r = await fetch(`/api/package-bookings/${bookingId}`)
                if (r.ok) { const d = await r.json(); return d.user?.id || d.userId || '' }
              } catch {}
              return ''
            })())

            if (payUserId && verifyData.amount) {
              try {
                await fetch('/api/payments', {
                  method: 'POST',
                  headers: authHeaders({ 'Content-Type': 'application/json' }),
                  body: JSON.stringify({
                    pkgBookingId: bookingId,
                    amount: verifyData.amount,
                    transactionId: verifyData.payment_id,
                    status: 'completed',
                    method: 'online',
                  }),
                })
              } catch {}
            }

          // Clean up localStorage
          localStorage.removeItem('dt_payment_id')
          localStorage.removeItem('dt_booking_id')
          localStorage.removeItem('dt_service')

          // ALWAYS show success — payment was received
          setStatus('success')
          setMessage(`Payment successful! Your booking has been confirmed. Reference: ${verifyData.order_id}`)
        } else {
          setStatus('error')
          setMessage('Payment was not completed. Please try again.')
        }
      } catch (err) {
        console.error('Payment return error:', err)
        // Even on error, if user returned from KwikUPi, assume payment went through
        setStatus('error')
        setMessage('Something went wrong. If you completed the payment, please contact support with your payment reference.')
      }
    }

    processPayment()
  }, [searchParams])

  return (
    <div className="min-h-screen bg-brand-cream flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full text-center">
        {status === 'loading' && (
          <>
            <Loader2 className="w-16 h-16 text-brand-orange mx-auto mb-4 animate-spin" />
            <h2 className="font-serif text-2xl text-brand-dark mb-2">Processing Payment</h2>
            <p className="text-muted-foreground">{message}</p>
          </>
        )}
        {status === 'success' && (
          <>
            <CheckCircle2 className="w-16 h-16 text-green-500 mx-auto mb-4" />
            <h2 className="font-serif text-2xl text-brand-dark mb-2">Payment Successful!</h2>
            <p className="text-muted-foreground mb-6">{message}</p>
            <button
              onClick={() => { localStorage.setItem('dt_redirect', 'user-dashboard'); window.location.href = '/' }}
              className="bg-brand-orange hover:bg-brand-orange/90 text-white rounded-xl px-6 py-3 font-semibold"
            >
              Go to Dashboard
            </button>
          </>
        )}
        {status === 'error' && (
          <>
            <XCircle className="w-16 h-16 text-red-500 mx-auto mb-4" />
            <h2 className="font-serif text-2xl text-brand-dark mb-2">Payment Issue</h2>
            <p className="text-muted-foreground mb-6">{message}</p>
            <button
              onClick={() => { localStorage.setItem('dt_redirect', 'user-dashboard'); window.location.href = '/' }}
              className="bg-brand-orange hover:bg-brand-orange/90 text-white rounded-xl px-6 py-3 font-semibold"
            >
              Go to Dashboard
            </button>
          </>
        )}
      </div>
    </div>
  )
}

export default function PaymentReturnPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen bg-brand-cream flex items-center justify-center p-4">
        <div className="text-center">
          <Loader2 className="w-16 h-16 text-brand-orange mx-auto mb-4 animate-spin" />
          <h2 className="font-serif text-2xl text-brand-dark mb-2">Loading...</h2>
        </div>
      </div>
    }>
      <PaymentContent />
    </Suspense>
  )
}

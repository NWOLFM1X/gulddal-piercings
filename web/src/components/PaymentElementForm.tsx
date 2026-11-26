'use client'

import { useState, useEffect } from 'react'
import {
  Elements,
  PaymentElement,
  useStripe,
  useElements,
} from '@stripe/react-stripe-js'
import type { Stripe, StripeElementsOptions } from '@stripe/stripe-js'
import { getStripe } from '@/lib/stripe-client'

type PaymentFormProps = {
  clientSecret: string
  amount: number
  tax: number
  onSuccess?: () => void
  onError?: (error: string) => void
}

/**
 * Inner form component that uses Stripe Elements
 */
function PaymentForm({
  clientSecret,
  amount,
  tax,
  onSuccess,
  onError,
}: PaymentFormProps) {
  const stripe = useStripe()
  const elements = useElements()
  const [isLoading, setIsLoading] = useState(false)
  const [refundTermsAccepted, setRefundTermsAccepted] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!stripe || !elements) {
      setErrorMessage('Betalingssystem er ikke klar. Prøv at genindlæse siden.')
      return
    }

    setIsLoading(true)
    setErrorMessage(null)
    setStatusMessage(null)

    try {
      const { error: submitError } = await elements.submit()
      if (submitError) {
        setErrorMessage(submitError.message || 'Der opstod en fejl')
        setIsLoading(false)
        return
      }

      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        clientSecret,
        redirect: 'if_required',
      })

      if (error) {
        setErrorMessage(error.message || 'Betalingen blev afvist')
        onError?.(error.message || 'Betalingen blev afvist')
      } else if (paymentIntent?.status === 'succeeded') {
        onSuccess?.()
      } else {
        setStatusMessage('Betalingen afventer stadig bekræftelse. Vent venligst.')
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Der opstod en uventet fejl'
      setErrorMessage(message)
      onError?.(message)
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Price Breakdown */}
      <div className="rounded-lg bg-gray-50 p-4 dark:bg-gray-900">
        <div className="space-y-2 text-sm">
          <div className="flex justify-between">
            <span>Forudbetaling:</span>
            <span>{amount.toFixed(2)} kr</span>
          </div>
          {tax > 0 && (
            <div className="flex justify-between text-gray-600 dark:text-gray-400">
              <span>Moms:</span>
              <span>{tax.toFixed(2)} kr</span>
            </div>
          )}
          <div className="border-t border-gray-200 pt-2 dark:border-gray-700">
            <div className="flex justify-between font-semibold">
              <span>I alt:</span>
              <span className="text-pink-600">{(amount + tax).toFixed(2)} kr</span>
            </div>
          </div>
        </div>
      </div>

      <section
        aria-labelledby="refund-policy-heading"
        className="rounded-lg border-2 border-red-300 bg-red-50 p-4 text-red-950"
      >
        <h3 id="refund-policy-heading" className="font-bold">
          Vigtigt: Afbestilling og refundering
        </h3>
        <p className="mt-2 text-sm">
          Du får forudbetalingen refunderet, hvis du aflyser mere end 24 timer før
          din booking. Når der er 24 timer eller mindre til aftalen, refunderes
          forudbetalingen ikke, og vi beholder beløbet. Eksempel: Har du en tid
          kl. 13.30, skal du aflyse senest kl. 13.29 dagen før for at få pengene
          tilbage.
        </p>
        <label className="mt-3 flex cursor-pointer items-start gap-3 text-sm font-semibold">
          <input
            type="checkbox"
            required
            checked={refundTermsAccepted}
            onChange={(event) => setRefundTermsAccepted(event.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-pink-600"
          />
          <span>Jeg har læst og accepterer afbestillings- og refunderingsvilkårene.</span>
        </label>
      </section>

      {/* Stripe Payment Element */}
      <div className="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
        <PaymentElement />
      </div>

      {/* Error Message */}
      {errorMessage && (
        <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          {statusMessage}
        </div>
      )}

      {/* Submit Button */}
      <button
        type="submit"
        disabled={!stripe || isLoading || !refundTermsAccepted}
        className="w-full rounded-lg bg-pink-600 px-4 py-3 font-semibold text-white transition-colors hover:bg-pink-700 disabled:opacity-50 disabled:cursor-not-allowed dark:bg-pink-700 dark:hover:bg-pink-600"
      >
        {isLoading ? 'Behandler betaling...' : `Betal ${(amount + tax).toFixed(2)} kr`}
      </button>

      <p className="text-center text-xs text-gray-600 dark:text-gray-400">
        Sikker betaling via Stripe
      </p>
    </form>
  )
}

type PaymentElementFormProps = {
  clientSecret: string
  amount: number
  tax: number
  onSuccess?: () => void
  onError?: (error: string) => void
  isLoading?: boolean
}

/**
 * PaymentElementForm - Wrapper component that loads Stripe and provides Elements provider
 */
export function PaymentElementForm({
  clientSecret,
  amount,
  tax,
  onSuccess,
  onError,
}: PaymentElementFormProps) {
  const [stripePromise, setStripePromise] = useState<Promise<Stripe | null> | null>(null)
  const [isReady, setIsReady] = useState(false)

  useEffect(() => {
    getStripe()
      .then(() => {
        setIsReady(true)
        setStripePromise(getStripe())
      })
      .catch((err) => {
        console.error('Failed to load Stripe:', err)
        onError?.('Kunne ikke indlæse betalingssystem')
      })
  }, [onError])

  if (!isReady || !stripePromise) {
    return (
      <div className="flex items-center justify-center rounded-lg border border-gray-200 p-8">
        <div className="text-sm text-gray-600">Indlæser betalingsformular...</div>
      </div>
    )
  }

  const options: StripeElementsOptions = {
    clientSecret,
    appearance: {
      theme: 'flat' as const,
      variables: {
        colorPrimary: '#ec4899',
        colorText: '#7c2d12',
        fontFamily: 'system-ui, sans-serif',
      },
    },
  }

  return (
    <Elements stripe={stripePromise} options={options}>
      <PaymentForm
        clientSecret={clientSecret}
        amount={amount}
        tax={tax}
        onSuccess={onSuccess}
        onError={onError}
      />
    </Elements>
  )
}



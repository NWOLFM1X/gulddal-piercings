'use client'

import { useState, useCallback } from 'react'
import type { Piercing, Slot, SiteSettings } from '@/types'
import { PaymentElementForm } from './PaymentElementForm'

type BookingFormProps = {
  piercings: Piercing[]
  slots: Slot[]
  helpText?: string
  siteSettings?: SiteSettings
}

type FormStep = 'piercings' | 'slot' | 'details' | 'payment' | 'success'

type FormData = {
  selectedPiercingIds: Set<string>
  selectedSlotId: string | null
  name: string
  email: string
  phone: string
  message: string
}

type PaymentState = {
  clientSecret: string | null
  paymentIntentId: string | null
  customerId: string | null
  amountDKK: number
  taxDKK: number
  totalDKK: number
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_RE = /^[+\d\s-()]+$/

export function BookingForm({
  piercings,
  slots,
  helpText,
  siteSettings,
}: BookingFormProps) {
  const [currentStep, setCurrentStep] = useState<FormStep>('piercings')
  const [formData, setFormData] = useState<FormData>({
    selectedPiercingIds: new Set(),
    selectedSlotId: null,
    name: '',
    email: '',
    phone: '',
    message: '',
  })
  const [paymentState, setPaymentState] = useState<PaymentState>({
    clientSecret: null,
    paymentIntentId: null,
    customerId: null,
    amountDKK: 0,
    taxDKK: 0,
    totalDKK: 0,
  })
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  const prepaymentPercentage = siteSettings?.paymentSettings?.prepaymentPercentage ?? 50
  const prepaymentRequired = siteSettings?.paymentSettings?.prepaymentRequired ?? true

  // Calculate total price from selected piercings
  const selectedPiercings = piercings.filter((p) =>
    formData.selectedPiercingIds.has(p._id)
  )
  const totalPrice = selectedPiercings.reduce((sum, p) => sum + (p.price ?? 0), 0)
  const prepaymentAmount = Math.round((totalPrice * prepaymentPercentage) / 100 * 100) / 100

  const selectedSlot = slots.find((s) => s._id === formData.selectedSlotId)

  const handlePiercingToggle = (piercingId: string) => {
    const newIds = new Set(formData.selectedPiercingIds)
    if (newIds.has(piercingId)) {
      newIds.delete(piercingId)
    } else {
      newIds.add(piercingId)
    }
    setFormData((prev) => ({ ...prev, selectedPiercingIds: newIds }))
    setError(null)
  }

  const handleSlotSelect = (slotId: string) => {
    setFormData((prev) => ({ ...prev, selectedSlotId: slotId }))
    setError(null)
  }

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target
    setFormData((prev) => ({ ...prev, [name]: value }))
    setError(null)
  }

  const validateStep = useCallback(
    (step: FormStep): boolean => {
      setError(null)

      switch (step) {
        case 'piercings':
          if (formData.selectedPiercingIds.size === 0) {
            setError('Vælg mindst en piercing')
            return false
          }
          return true

        case 'slot':
          if (!formData.selectedSlotId) {
            setError('Vælg en ledig tid')
            return false
          }
          return true

        case 'details':
          if (!formData.name.trim() || formData.name.length < 2) {
            setError('Indtast dit navn')
            return false
          }
          if (!formData.email.trim() || !EMAIL_RE.test(formData.email)) {
            setError('Indtast en gyldig email')
            return false
          }
          if (!formData.phone.trim() || formData.phone.length < 6 || !PHONE_RE.test(formData.phone)) {
            setError('Indtast et gyldigt telefonnummer')
            return false
          }
          return true

        case 'payment':
          return true

        default:
          return true
      }
    },
    [formData]
  )

  const initializePayment = useCallback(async () => {
    setIsLoading(true)
    setError(null)

    try {
      const response = await fetch('/api/payments/create-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: formData.email,
          name: formData.name,
          phone: formData.phone,
          piercingIds: Array.from(formData.selectedPiercingIds),
          slotId: formData.selectedSlotId,
          amountDKK: prepaymentAmount,
          message: formData.message,
        }),
      })

      if (!response.ok) {
        const data = await response.json()
        throw new Error(data.error || 'Kunne ikke oprette betaling')
      }

      const data = await response.json()
      setPaymentState({
        clientSecret: data.clientSecret,
        paymentIntentId: data.paymentIntentId,
        customerId: data.customerId,
        amountDKK: data.amountDKK,
        taxDKK: data.taxDKK,
        totalDKK: data.totalDKK,
      })
      setCurrentStep('payment')
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Der opstod en fejl'
      setError(message)
    } finally {
      setIsLoading(false)
    }
  }, [formData, prepaymentAmount])

  const handleStepNavigation = (direction: 'next' | 'prev') => {
    const steps: FormStep[] = prepaymentRequired
      ? ['piercings', 'slot', 'details', 'payment']
      : ['piercings', 'slot', 'details']

    const currentIndex = steps.indexOf(currentStep)

    if (direction === 'next') {
      if (!validateStep(currentStep)) return

      if (currentStep === 'details' && prepaymentRequired) {
        initializePayment()
        return
      }

      if (currentIndex < steps.length - 1) {
        setCurrentStep(steps[currentIndex + 1])
      }
    } else if (direction === 'prev') {
      if (currentIndex > 0) {
        setCurrentStep(steps[currentIndex - 1])
      }
    }
  }

  const handlePaymentSuccess = async () => {
    setIsLoading(true)
    setError(null)

    try {
      // Create the booking in Sanity
      const response = await fetch('/api/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          email: formData.email,
          phone: formData.phone,
          piercingIds: Array.from(formData.selectedPiercingIds),
          slotId: formData.selectedSlotId,
          message: formData.message,
          paymentIntentId: paymentState.paymentIntentId,
        }),
      })

      if (!response.ok) {
        const data = await response.json()
        throw new Error(data.error || 'Booking oprettelse mislykkedes')
      }

      setCurrentStep('success')
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Der opstod en fejl'
      setError(message)
    } finally {
      setIsLoading(false)
    }
  }

  const handleSubmitWithoutPayment = async () => {
    if (!validateStep('details')) return

    setIsLoading(true)
    setError(null)

    try {
      const response = await fetch('/api/book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          email: formData.email,
          phone: formData.phone,
          piercingIds: Array.from(formData.selectedPiercingIds),
          slotId: formData.selectedSlotId,
          message: formData.message,
        }),
      })

      if (!response.ok) {
        const data = await response.json()
        throw new Error(data.error || 'Booking oprettelse mislykkedes')
      }

      setCurrentStep('success')
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Der opstod en fejl'
      setError(message)
    } finally {
      setIsLoading(false)
    }
  }

  // Step 1: Select Piercings
  if (currentStep === 'piercings') {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="mb-4 text-2xl font-bold text-pink-900">Vælg piercing</h2>
          {helpText && <p className="mb-4 text-pink-900/70">{helpText}</p>}
        </div>

        <div className="space-y-3">
          {piercings.map((piercing) => (
            <label
              key={piercing._id}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-pink-200 p-4 transition-all hover:bg-pink-50"
            >
              <input
                type="checkbox"
                checked={formData.selectedPiercingIds.has(piercing._id)}
                onChange={() => handlePiercingToggle(piercing._id)}
                className="mt-1 h-5 w-5 rounded border-pink-300 text-pink-600"
              />
              <div className="flex-1">
                <div className="font-semibold text-pink-900">{piercing.name}</div>
                {piercing.description && (
                  <p className="text-sm text-pink-900/70">{piercing.description}</p>
                )}
                <div className="mt-2 flex items-center gap-4 text-sm text-pink-900/70">
                  <span>{piercing.price?.toFixed(2)} kr</span>
                  <span>~{piercing.durationMinutes} min</span>
                </div>
              </div>
            </label>
          ))}
        </div>

        {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

        <div className="flex justify-end">
          <button
            onClick={() => handleStepNavigation('next')}
            disabled={isLoading}
            className="rounded-lg bg-pink-600 px-6 py-2 font-semibold text-white transition-colors hover:bg-pink-700 disabled:opacity-50"
          >
            Næste
          </button>
        </div>
      </div>
    )
  }

  // Step 2: Select Time Slot
  if (currentStep === 'slot') {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="mb-4 text-2xl font-bold text-pink-900">Vælg ledig tid</h2>
          <p className="text-sm text-pink-900/70">
            {selectedPiercings.length} piercing(er) valgt - i alt {totalPrice.toFixed(2)} kr
          </p>
        </div>

        <div className="space-y-2">
          {slots.length === 0 ? (
            <p className="rounded-lg bg-yellow-50 p-3 text-sm text-yellow-700">
              Ingen ledige tider lige nu. Prøv igen senere.
            </p>
          ) : (
            slots.map((slot) => {
              const date = new Date(slot.startsAt || '')
              const dateStr = date.toLocaleDateString('da-DK', {
                weekday: 'short',
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
              })
              const timeStr = date.toLocaleTimeString('da-DK', {
                hour: '2-digit',
                minute: '2-digit',
              })

              return (
                <label
                  key={slot._id}
                  className="flex cursor-pointer items-center gap-3 rounded-lg border border-pink-200 p-4 transition-all hover:bg-pink-50"
                >
                  <input
                    type="radio"
                    name="slot"
                    checked={formData.selectedSlotId === slot._id}
                    onChange={() => handleSlotSelect(slot._id)}
                    className="h-5 w-5 border-pink-300 text-pink-600"
                  />
                  <div className="flex-1">
                    <div className="font-semibold text-pink-900">
                      {dateStr} kl. {timeStr}
                    </div>
                    <div className="text-sm text-pink-900/70">
                      Varighed: ~{slot.durationMinutes} min
                    </div>
                  </div>
                </label>
              )
            })
          )}
        </div>

        {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

        <div className="flex justify-between">
          <button
            onClick={() => handleStepNavigation('prev')}
            className="rounded-lg border border-pink-600 px-6 py-2 font-semibold text-pink-600 transition-colors hover:bg-pink-50"
          >
            Tilbage
          </button>
          <button
            onClick={() => handleStepNavigation('next')}
            disabled={isLoading}
            className="rounded-lg bg-pink-600 px-6 py-2 font-semibold text-white transition-colors hover:bg-pink-700 disabled:opacity-50"
          >
            Næste
          </button>
        </div>
      </div>
    )
  }

  // Step 3: Enter Details
  if (currentStep === 'details') {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="mb-4 text-2xl font-bold text-pink-900">Dine oplysninger</h2>
          <div className="space-y-1 text-sm text-pink-900/70">
            <p>{selectedPiercings.map((p) => p.name).join(', ')}</p>
            {selectedSlot && (
              <p>
                {new Date(selectedSlot.startsAt || '').toLocaleDateString('da-DK', {
                  weekday: 'short',
                  day: '2-digit',
                  month: '2-digit',
                })}{' '}
                kl. {new Date(selectedSlot.startsAt || '').toLocaleTimeString('da-DK', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
            )}
            <p className="font-semibold text-pink-900">
              Pris i alt: {totalPrice.toFixed(2)} kr
              {prepaymentRequired && (
                <>
                  <br />
                  Forudbetaling ({prepaymentPercentage}%): {prepaymentAmount.toFixed(2)} kr
                </>
              )}
            </p>
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <label htmlFor="name" className="block text-sm font-medium text-pink-900">
              Navn *
            </label>
            <input
              id="name"
              type="text"
              name="name"
              value={formData.name}
              onChange={handleInputChange}
              className="mt-1 w-full rounded-lg border border-pink-200 px-4 py-2 text-pink-900 placeholder-pink-400 focus:border-pink-500 focus:outline-none"
              placeholder="Dit navn"
            />
          </div>

          <div>
            <label htmlFor="email" className="block text-sm font-medium text-pink-900">
              Email *
            </label>
            <input
              id="email"
              type="email"
              name="email"
              value={formData.email}
              onChange={handleInputChange}
              className="mt-1 w-full rounded-lg border border-pink-200 px-4 py-2 text-pink-900 placeholder-pink-400 focus:border-pink-500 focus:outline-none"
              placeholder="din@email.dk"
            />
          </div>

          <div>
            <label htmlFor="phone" className="block text-sm font-medium text-pink-900">
              Telefon *
            </label>
            <input
              id="phone"
              type="tel"
              name="phone"
              value={formData.phone}
              onChange={handleInputChange}
              className="mt-1 w-full rounded-lg border border-pink-200 px-4 py-2 text-pink-900 placeholder-pink-400 focus:border-pink-500 focus:outline-none"
              placeholder="Telefon"
            />
          </div>

          <div>
            <label htmlFor="message" className="block text-sm font-medium text-pink-900">
              Besked (valgfrit)
            </label>
            <textarea
              id="message"
              name="message"
              value={formData.message}
              onChange={handleInputChange}
              rows={4}
              className="mt-1 w-full rounded-lg border border-pink-200 px-4 py-2 text-pink-900 placeholder-pink-400 focus:border-pink-500 focus:outline-none"
              placeholder="Specielle ønsker eller spørgsmål?"
            />
          </div>
        </div>

        {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

        <div className="flex justify-between">
          <button
            onClick={() => handleStepNavigation('prev')}
            className="rounded-lg border border-pink-600 px-6 py-2 font-semibold text-pink-600 transition-colors hover:bg-pink-50"
          >
            Tilbage
          </button>
          <button
            onClick={() => {
              if (prepaymentRequired) {
                handleStepNavigation('next')
              } else {
                handleSubmitWithoutPayment()
              }
            }}
            disabled={isLoading}
            className="rounded-lg bg-pink-600 px-6 py-2 font-semibold text-white transition-colors hover:bg-pink-700 disabled:opacity-50"
          >
            {prepaymentRequired ? 'Næste' : 'Bekræft booking'}
          </button>
        </div>
      </div>
    )
  }

  // Step 4: Payment (only if prepaymentRequired)
  if (currentStep === 'payment' && paymentState.clientSecret) {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="mb-4 text-2xl font-bold text-pink-900">Betaling</h2>
          <p className="text-sm text-pink-900/70">
            Forudbetaling af {prepaymentPercentage}% af den samlede pris
          </p>
        </div>

        <PaymentElementForm
          clientSecret={paymentState.clientSecret}
          amount={paymentState.amountDKK}
          tax={paymentState.taxDKK}
          onSuccess={handlePaymentSuccess}
          onError={(err) => setError(err)}
          isLoading={isLoading}
        />

        {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

        <div className="flex justify-between">
          <button
            onClick={() => setCurrentStep('details')}
            disabled={isLoading}
            className="rounded-lg border border-pink-600 px-6 py-2 font-semibold text-pink-600 transition-colors hover:bg-pink-50 disabled:opacity-50"
          >
            Tilbage
          </button>
        </div>
      </div>
    )
  }

  // Success Step
  if (currentStep === 'success') {
    return (
      <div className="space-y-6 rounded-lg bg-green-50 p-8 text-center">
        <div className="text-4xl">✓</div>
        <div>
          <h2 className="mb-2 text-2xl font-bold text-green-900">Booking bekræftet!</h2>
          <p className="text-green-900/70">
            En bekræftelse er sendt til {formData.email}. Du kan se din booking under "Mine bookinger".
          </p>
        </div>
        <a
          href="/mine-bookinger"
          className="inline-block rounded-lg bg-green-600 px-6 py-2 font-semibold text-white transition-colors hover:bg-green-700"
        >
          Se mine bookinger
        </a>
      </div>
    )
  }

  // Fallback
  return <div>Indlæser...</div>
}

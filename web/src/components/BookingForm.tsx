'use client'

import { useState, useCallback } from 'react'
import Image from 'next/image'
import type { Piercing, Slot, SiteSettings } from '@/types'
import { urlForImage } from '@/sanity/lib/image'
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

const MAX_PIERCINGS = 2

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
      // Remove if already selected
      newIds.delete(piercingId)
      setError(null)
    } else {
      // Add only if under max limit
      if (newIds.size >= MAX_PIERCINGS) {
        setError(`Du kan maks vælge ${MAX_PIERCINGS} piercinger`)
        return
      }
      newIds.add(piercingId)
      setError(null)
    }
    
    setFormData((prev) => ({ ...prev, selectedPiercingIds: newIds }))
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
            setError('Vælg venligst et tidspunkt')
            return false
          }
          return true

        case 'details':
          if (!formData.name.trim()) {
            setError('Navn er påkrævet')
            return false
          }
          if (!formData.email.trim()) {
            setError('E-mail er påkrævet')
            return false
          }
          if (!formData.phone.trim()) {
            setError('Telefon er påkrævet')
            return false
          }
          return true

        default:
          return true
      }
    },
    [formData]
  )

  const handleStepNavigation = async (direction: 'next' | 'prev') => {
    if (direction === 'next') {
      if (!validateStep(currentStep)) {
        return
      }

      if (currentStep === 'details') {
        setIsLoading(true)
        try {
          const bookingDetails = {
            email: formData.email,
            name: formData.name,
            phone: formData.phone,
            piercingIds: Array.from(formData.selectedPiercingIds),
            slotId: formData.selectedSlotId,
            message: formData.message,
          }

          if (!prepaymentRequired) {
            const response = await fetch('/api/book', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(bookingDetails),
            })

            if (!response.ok) {
              const error = await response.json()
              throw new Error(error.error || 'Fejl ved oprettelse af booking')
            }

            setCurrentStep('success')
            return
          }

          const response = await fetch('/api/payments/create-intent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bookingDetails),
          })

          if (!response.ok) {
            const error = await response.json()
            throw new Error(error.error || 'Fejl ved oprettelse af betaling')
          }

          const data = await response.json()
          setPaymentState(data)
          setCurrentStep('payment')
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Fejl ved oprettelse af betaling')
        } finally {
          setIsLoading(false)
        }
        return
      }

      const steps: FormStep[] = ['piercings', 'slot', 'details', 'payment', 'success']
      const currentIndex = steps.indexOf(currentStep)
      if (currentIndex < steps.length - 1) {
        setCurrentStep(steps[currentIndex + 1])
      }
    } else if (direction === 'prev') {
      const steps: FormStep[] = ['piercings', 'slot', 'details', 'payment', 'success']
      const currentIndex = steps.indexOf(currentStep)
      if (currentIndex > 0) {
        setCurrentStep(steps[currentIndex - 1])
      }
    }
  }

  // Step 1: Select Piercings
  if (currentStep === 'piercings') {
    return (
      <div className="space-y-6 rounded-lg border border-pink-200 bg-white p-6 shadow-sm">
        <div>
          <h2 className="text-2xl font-bold text-pink-900">Vælg dine piercinger</h2>
          <p className="mt-1 text-sm text-pink-600">Maks {MAX_PIERCINGS} piercinger pr. booking</p>
          {helpText && <p className="mt-2 text-pink-900/70">{helpText}</p>}
        </div>

        <div className="space-y-3">
          {piercings.map((piercing) => {
            const isSelected = formData.selectedPiercingIds.has(piercing._id)
            const isDisabled = !isSelected && formData.selectedPiercingIds.size >= MAX_PIERCINGS
            
            return (
              <label
                key={piercing._id}
                className={`flex cursor-pointer items-start gap-4 rounded-lg border-2 p-4 transition-all ${
                  isDisabled
                    ? 'cursor-not-allowed border-gray-200 bg-gray-50 opacity-50'
                    : 'border-pink-200 hover:bg-pink-50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => handlePiercingToggle(piercing._id)}
                  disabled={isDisabled}
                  className="mt-1 h-5 w-5 rounded border-pink-300 text-pink-600 disabled:cursor-not-allowed"
                />
                <div className="flex flex-1 gap-4">
                  {piercing.image && (
                    <div className="relative h-20 w-20 flex-shrink-0 overflow-hidden rounded-lg">
                      <Image
                        src={urlForImage(piercing.image)
                          .width(80)
                          .height(80)
                          .fit('crop')
                          .url()}
                        alt={piercing.name || "Piercing image"}
                        fill
                        className="object-cover"
                        sizes="80px"
                      />
                    </div>
                  )}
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
                </div>
              </label>
            )
          })}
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
      <div className="space-y-6 rounded-lg border border-pink-200 bg-white p-6 shadow-sm">
        <div>
          <h2 className="text-2xl font-bold text-pink-900">Vælg tidspunkt</h2>
          <p className="mt-2 text-sm text-pink-900/70">
            Valgte piercinger: {selectedPiercings.map((p) => p.name).join(', ')}
          </p>
          <p className="text-sm text-pink-900/70">
            Samlet pris: {totalPrice.toFixed(2)} kr
            {prepaymentRequired && (
              <>
                <br />
                Forudbetaling ({prepaymentPercentage}%): {prepaymentAmount.toFixed(2)} kr
              </>
            )}
          </p>
        </div>

        <div className="grid gap-2">
          {slots.map((slot) => {
            const startsAt = slot.startsAt ? new Date(slot.startsAt) : null
            return (
              <button
                key={slot._id}
                onClick={() => handleSlotSelect(slot._id)}
                className={`rounded-lg border-2 p-4 text-left transition-all ${
                  formData.selectedSlotId === slot._id
                    ? 'border-pink-600 bg-pink-50'
                    : 'border-pink-200 hover:bg-pink-50'
                }`}
              >
                {startsAt && (
                  <>
                    <div className="font-semibold text-pink-900">
                      {startsAt.toLocaleDateString('da-DK', {
                        weekday: 'long',
                        month: 'long',
                        day: 'numeric',
                      })}
                    </div>
                    <div className="text-sm text-pink-900/70">
                      {startsAt.toLocaleTimeString('da-DK', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      {slot.durationMinutes && `(${slot.durationMinutes} min)`}
                    </div>
                  </>
                )}
              </button>
            )
          })}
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
      <div className="space-y-6 rounded-lg border border-pink-200 bg-white p-6 shadow-sm">
        <div>
          <h2 className="text-2xl font-bold text-pink-900">Dine kontaktoplysninger</h2>
          {selectedSlot && selectedSlot.startsAt && (
            <p className="mt-2 text-sm text-pink-900/70">
              Booket til:{' '}
              {new Date(selectedSlot.startsAt).toLocaleDateString('da-DK', {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
              })}{' '}
              kl.{' '}
              {new Date(selectedSlot.startsAt).toLocaleTimeString('da-DK', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </p>
          )}
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-pink-900">Navn</label>
            <input
              type="text"
              name="name"
              value={formData.name}
              onChange={handleInputChange}
              className="mt-1 w-full rounded-lg border border-pink-200 px-4 py-2 text-pink-900 placeholder-pink-400 focus:border-pink-500 focus:outline-none"
              placeholder="Dit navn"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-pink-900">E-mail</label>
            <input
              type="email"
              name="email"
              value={formData.email}
              onChange={handleInputChange}
              className="mt-1 w-full rounded-lg border border-pink-200 px-4 py-2 text-pink-900 placeholder-pink-400 focus:border-pink-500 focus:outline-none"
              placeholder="din@email.dk"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-pink-900">Telefon</label>
            <input
              type="tel"
              name="phone"
              value={formData.phone}
              onChange={handleInputChange}
              className="mt-1 w-full rounded-lg border border-pink-200 px-4 py-2 text-pink-900 placeholder-pink-400 focus:border-pink-500 focus:outline-none"
              placeholder="+45 12 34 56 78"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-pink-900">Besked (valgfrit)</label>
            <textarea
              name="message"
              value={formData.message}
              onChange={handleInputChange}
              rows={4}
              className="mt-1 w-full rounded-lg border border-pink-200 px-4 py-2 text-pink-900 placeholder-pink-400 focus:border-pink-500 focus:outline-none"
              placeholder="Noget vi skal vide?"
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
            onClick={() => handleStepNavigation('next')}
            disabled={isLoading}
            className="rounded-lg bg-pink-600 px-6 py-2 font-semibold text-white transition-colors hover:bg-pink-700 disabled:opacity-50"
          >
            {isLoading ? 'Opretter betaling...' : 'Næste'}
          </button>
        </div>
      </div>
    )
  }

  // Step 4: Payment
  if (currentStep === 'payment') {
    return (
      <div className="space-y-6 rounded-lg border border-pink-200 bg-white p-6 shadow-sm">
        <div>
          <h2 className="text-2xl font-bold text-pink-900">Betaling</h2>
        </div>

        {paymentState.clientSecret && (
          <PaymentElementForm
            clientSecret={paymentState.clientSecret}
            amount={paymentState.amountDKK}
            tax={paymentState.taxDKK}
            onSuccess={() => setCurrentStep('success')}
            onError={(err) => setError(err)}
          />
        )}

        {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

        <button
          onClick={() => handleStepNavigation('prev')}
          className="w-full rounded-lg border border-pink-600 px-6 py-2 font-semibold text-pink-600 transition-colors hover:bg-pink-50"
        >
          Tilbage
        </button>
      </div>
    )
  }

  // Step 5: Success
  if (currentStep === 'success') {
    return (
      <div className="space-y-6 rounded-lg border border-green-200 bg-green-50 p-6">
        <div className="text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-green-200">
            <svg className="h-6 w-6 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h2 className="text-2xl font-bold text-green-900">
            {prepaymentRequired ? 'Betaling modtaget!' : 'Booking modtaget!'}
          </h2>
          <p className="mt-2 text-green-900/70">
            {prepaymentRequired
              ? 'Din booking bliver bekræftet via e-mail.'
              : 'Vi har modtaget din booking, og en bekræftelse sendes til din e-mail.'}
          </p>
        </div>

        <div className="space-y-2 rounded-lg bg-white p-4 text-sm text-green-900">
          <div>
            <span className="font-semibold">Piercinger:</span> {selectedPiercings.map((p) => p.name).join(', ')}
          </div>
          {selectedSlot && selectedSlot.startsAt && (
            <div>
              <span className="font-semibold">Tidspunkt:</span>{' '}
              {new Date(selectedSlot.startsAt).toLocaleDateString('da-DK', {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
              })}{' '}
              kl.{' '}
              {new Date(selectedSlot.startsAt).toLocaleTimeString('da-DK', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </div>
          )}
          <div>
            <span className="font-semibold">Navn:</span> {formData.name}
          </div>
          <div>
            <span className="font-semibold">E-mail:</span> {formData.email}
          </div>
        </div>

        <p className="rounded-lg bg-white p-4 text-sm text-green-900/70">
          Vi glæder os til at se dig! Hvis du har spørgsmål, er du altid velkommen til at kontakte os.
        </p>
      </div>
    )
  }

  return null
}

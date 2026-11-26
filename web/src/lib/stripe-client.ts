import type { Stripe } from '@stripe/stripe-js'
/**
 * Stripe client-side utilities
 * Handles loading Stripe.js and providing the Stripe instance
 */

let stripePromise: Promise<Stripe | null> | null = null

/**
 * Load and cache the Stripe instance
 */
export const getStripe = async () => {
  if (!stripePromise) {
    const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
    if (!publishableKey) {
      throw new Error('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is not configured')
    }

    // Load Stripe.js dynamically
    const { loadStripe } = await import('@stripe/stripe-js')
    stripePromise = loadStripe(publishableKey)
  }

  return stripePromise
}

import 'server-only'
import Stripe from 'stripe'

let stripeClient: Stripe | undefined

export function getStripe(): Stripe {
  if (!stripeClient) {
    const secretKey = process.env.STRIPE_SECRET_KEY
    if (!secretKey) {
      throw new Error('STRIPE_SECRET_KEY is not set in environment variables')
    }

    stripeClient = new Stripe(secretKey, {
      appInfo: {
        name: 'Gulddal Piercings',
        version: '1.0.0',
      },
      httpClient: Stripe.createFetchHttpClient(),
    })
  }

  return stripeClient
}

/**
 * Calculate the amount in øre (smallest DKK unit, 100 øre = 1 DKK)
 * Example: 500 kr = 50000 øre
 */
export function dkkToOre(dkk: number): number {
  return Math.round(dkk * 100)
}

/**
 * Convert from øre back to DKK
 * Example: 50000 øre = 500 kr
 */
export function oreToDkk(ore: number): number {
  return ore / 100
}

/**
 * Format amount for display (e.g., "500,00 kr")
 */
export function formatDKK(ore: number): string {
  const dkk = oreToDkk(ore)
  return new Intl.NumberFormat('da-DK', {
    style: 'currency',
    currency: 'DKK',
  }).format(dkk)
}

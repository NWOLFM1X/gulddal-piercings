import { sanityFetch } from '@/sanity/lib/live'

export async function getSiteSettings() {
  const query = `*[_type == "siteSettings"][0] {
    paymentSettings {
      prepaymentPercentage,
      prepaymentRequired
    }
  }`

  const result = await sanityFetch({ query })
  return result.data
}

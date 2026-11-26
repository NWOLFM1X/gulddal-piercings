import { defineField, defineType } from 'sanity'
import { CogIcon } from '@sanity/icons'

export const siteSettings = defineType({
  name: 'siteSettings',
  title: 'Indstillinger',
  type: 'document',
  icon: CogIcon,
  fields: [
    defineField({
      name: 'title',
      title: 'Sidens navn',
      type: 'string',
      initialValue: 'Gulddal Piercings',
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'tagline',
      title: 'Slogan',
      type: 'string',
    }),
    defineField({
      name: 'description',
      title: 'Beskrivelse (til Google/SEO)',
      type: 'text',
      rows: 2,
    }),
    defineField({
      name: 'logo',
      title: 'Logo',
      type: 'image',
      options: { hotspot: true },
    }),
    defineField({
      name: 'phone',
      title: 'Telefon',
      type: 'string',
    }),
    defineField({
      name: 'email',
      title: 'Email',
      type: 'string',
    }),
    defineField({
      name: 'cvr',
      title: 'CVR-nummer',
      type: 'string',
      description: 'Vises i bunden af siden (footer).',
    }),
    defineField({
      name: 'notifyEmail',
      title: 'Besked-email (booking-notifikationer)',
      type: 'string',
      description:
        'Du får en email hertil, hver gang der kommer en ny booking. Lad stå tom for at slå fra.',
      validation: (rule) =>
        rule.email().warning('Skriv en gyldig email-adresse.'),
    }),
    defineField({
      name: 'notifyPhone',
      title: 'Besked-SMS (telefonnummer)',
      type: 'string',
      description:
        'Telefonnummer der får en SMS ved nye bookinger. Skriv med landekode, fx +4512345678. Kræver at SMS er sat op. Lad stå tom for at slå fra.',
    }),
    defineField({
      name: 'address',
      title: 'Adresse',
      type: 'text',
      rows: 2,
    }),
    defineField({
      name: 'openingHours',
      title: 'Åbningstider (tekst)',
      type: 'text',
      rows: 4,
      description: 'Fx "Man-Fre 10-18, Lør 10-14"',
    }),
    defineField({
      name: 'instagram',
      title: 'Instagram-link',
      type: 'url',
    }),
    defineField({
      name: 'facebook',
      title: 'Facebook-link',
      type: 'url',
    }),
    defineField({
      name: 'tiktok',
      title: 'TikTok-link',
      type: 'url',
    }),

    // --- Payment Settings ---
    defineField({
      name: 'paymentSettings',
      title: 'Betalingsindstillinger',
      type: 'object',
      fields: [
        defineField({
          name: 'prepaymentPercentage',
          title: 'Forudbetaling (%)',
          type: 'number',
          initialValue: 50,
          validation: (rule) =>
            rule
              .required()
              .min(0)
              .max(100)
              .error('Skal være mellem 0 og 100%'),
          description:
            'Hvor mange procent af den samlede pris skal betales forud? (0-100%). Standard: 50%',
        }),
        defineField({
          name: 'prepaymentRequired',
          title: 'Kræv forudbetaling',
          type: 'boolean',
          initialValue: true,
          description: 'Skal kunder betale forud før bookingen bekræftes?',
        }),
      ],
    }),
  ],
  preview: {
    prepare() {
      return { title: 'Indstillinger' }
    },
  },
})

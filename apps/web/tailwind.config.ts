import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#17211b',
        moss: '#2f5d46',
        leaf: '#e8f1ea',
      },
    },
  },
  plugins: [],
} satisfies Config

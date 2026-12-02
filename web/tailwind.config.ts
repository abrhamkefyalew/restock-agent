import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#0f172a',
        surface: '#f8fafc',
        line: '#e2e8f0',
        danger: '#dc2626',
        warn: '#d97706',
        ok: '#059669',
      },
    },
  },
  plugins: [],
};

export default config;

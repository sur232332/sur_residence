/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', '"Noto Sans Armenian"', 'system-ui', 'sans-serif'],
        serif: ['"Cormorant Garamond"', '"Noto Serif Armenian"', 'serif'],
      },
    },
  },
  plugins: [],
};

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class', // 改为 class 模式，以便通过 JS 控制
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        blue: require('tailwindcss/colors').violet,
        indigo: require('tailwindcss/colors').violet,
      },
      borderRadius: {
        xl: '8px',
        '2xl': '12px',
        '3xl': '16px',
      },
      screens: {
        'xs': '480px',
      },
      padding: {
        'safe-top': 'env(safe-area-inset-top)',
        'safe-bottom': 'env(safe-area-inset-bottom)',
        'safe-left': 'env(safe-area-inset-left)',
        'safe-right': 'env(safe-area-inset-right)',
      },
    },
  },
  plugins: [
    require('tailwindcss-animate'),
  ],
}

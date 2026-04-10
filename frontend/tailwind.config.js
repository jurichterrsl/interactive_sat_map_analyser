/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        mono: ["JetBrains Mono", "Fira Code", "ui-monospace", "monospace"],
      },
      colors: {
        panel: {
          900: "#0f1117",
          800: "#181c25",
          700: "#1f2433",
          600: "#2a3040",
          500: "#3a4255",
        },
        cyan: {
          400: "#22d3ee",
          500: "#06b6d4",
        },
        orange: {
          400: "#fb923c",
          500: "#f97316",
        },
      },
    },
  },
  plugins: [],
};

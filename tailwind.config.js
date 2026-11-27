/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/client/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      fontFamily: { sans: ["Manrope", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "sans-serif"] },
      colors: {
        brand: {
          50: "#f6f2ff", 100: "#ece4ff", 200: "#d9c9ff", 300: "#bd9fff", 400: "#9f70fb",
          500: "#8447f0", 600: "#7229e0", 700: "#601dc2", 800: "#501b9d", 900: "#411a7d",
        },
        ink: { DEFAULT: "#1c1830", soft: "#5b5675", mute: "#8b86a3" },
        surface: { DEFAULT: "#ffffff", alt: "#f6f5fa", line: "#e7e4f0" },
        night: { 900: "#0f0d1a", 800: "#171426", 700: "#1f1b33", 600: "#2b2644", line: "#322d4d" },
      },
    },
  },
  plugins: [],
};

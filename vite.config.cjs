// CJS build config for production deploys (vite.config.ts fails in this bun environment)
const { defineConfig } = require("vite");
const react = require("@vitejs/plugin-react");
const tailwindcss = require("@tailwindcss/vite");
const path = require("path");

module.exports = defineConfig({
  plugins: [react.default(), tailwindcss.default()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
});

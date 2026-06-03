import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true, // listen on your LAN so a phone on the same Wi-Fi can reach it
    proxy: {
      '/api': 'http://localhost:4000',
      '/sms': 'http://localhost:4000',
    },
  },
});

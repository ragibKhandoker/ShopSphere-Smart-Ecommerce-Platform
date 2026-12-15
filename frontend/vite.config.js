import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Listen on IPv4 too: on Windows "localhost" resolves to ::1 only, which the
    // Android emulator (adb reverse / 10.0.2.2) cannot reach.
    host: '127.0.0.1',
    // Forward /api calls to the Express backend during development.
    proxy: {
      '/api': 'http://localhost:3000',
      // Live notifications (Socket.IO), WebSocket included.
      '/socket.io': { target: 'http://localhost:3000', ws: true },
    },
  },
});

import { io } from 'socket.io-client'

const origin = new URL(import.meta.env.VITE_API_URL, window.location.href).origin

// WebSocket first: it skips the HTTP long-polling handshake (several extra round trips on a cross-region
// Vercel -> Render link). Polling stays as an automatic fallback for networks that block WebSockets.
export const socket = io(origin, {
  withCredentials: true,
  autoConnect: false,
  transports: ['websocket', 'polling'],
  reconnectionDelay: 250,
  reconnectionDelayMax: 3000,
  timeout: 8000,
})

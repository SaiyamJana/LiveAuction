import { io } from 'socket.io-client'

const origin = new URL(import.meta.env.VITE_API_URL, window.location.href).origin
export const socket = io(origin, { withCredentials: true, autoConnect: false })

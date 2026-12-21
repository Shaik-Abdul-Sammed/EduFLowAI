import { useEffect, useState, useRef, useCallback } from 'react'
import { io } from 'socket.io-client'
import { getApiBaseURL } from '../config/apiConfig'

function getSocketUrl() {
  const apiBase = getApiBaseURL() || 'https://eduflow-backend-jvn8.onrender.com/api'
  try {
    const url = new URL(apiBase, typeof window !== 'undefined' ? window.location.origin : 'https://eduflow-backend-jvn8.onrender.com')
    return url.origin
  } catch {
    return 'https://eduflow-backend-jvn8.onrender.com'
  }
}

export function useSocketEvents() {
  const socketRef = useRef(null)
  const [isConnected, setIsConnected] = useState(false)
  const [isFailed, setIsFailed] = useState(false)
  const [lastEvent, setLastEvent] = useState(null)
  const [recentUpdates, setRecentUpdates] = useState([])
  const [authRevision, setAuthRevision] = useState(0)

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const bump = () => setAuthRevision((r) => r + 1)
    window.addEventListener('eduflow-auth-changed', bump)
    window.addEventListener('storage', bump)
    return () => {
      window.removeEventListener('eduflow-auth-changed', bump)
      window.removeEventListener('storage', bump)
    }
  }, [])

  useEffect(() => {
    const token = (typeof localStorage !== 'undefined' && (localStorage.getItem('accessToken') || localStorage.getItem('token'))) || ''
    if (!token || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      setIsConnected(false)
      setIsFailed(false)
      return
    }

    let cancelled = false
    let socket = null
    const apiBase = getApiBaseURL()
    const socketUrl = getSocketUrl()

    async function initSocketIfHealthy() {
      // Preflight health check avoids browser WebSocket 503/429 console error noise when server is sleeping/offline
      try {
        const res = await fetch(`${apiBase}/v1/health`, { method: 'GET' })
        if (!res.ok) {
          if (!cancelled) {
            setIsConnected(false)
            setIsFailed(false)
          }
          return
        }
      } catch {
        if (!cancelled) {
          setIsConnected(false)
          setIsFailed(false)
        }
        return
      }

      if (cancelled) return
      let failedAttempts = 0

      socket = io(socketUrl, {
        auth: { token },
        transports: ['polling'],
        upgrade: false,
        reconnectionAttempts: 3,
        reconnectionDelay: 2500,
        reconnectionDelayMax: 8000,
        timeout: 8000,
      })

      socket.on('connect', () => {
        failedAttempts = 0
        setIsFailed(false)
        setIsConnected(true)
      })
      socket.on('disconnect', () => setIsConnected(false))
      socket.on('connect_error', () => {
        failedAttempts += 1
        setIsConnected(false)
        if (failedAttempts >= 3) {
          setIsFailed(true)
          socket.disconnect()
        }
      })
      socket.on('reconnect_failed', () => {
        setIsConnected(false)
        setIsFailed(true)
        socket.disconnect()
      })

      const handleGenericEvent = (eventName) => (data) => {
        const payload = { event: eventName, data, timestamp: new Date().toISOString() }
        setLastEvent(payload)
        setRecentUpdates((prev) => [payload, ...prev.slice(0, 19)])
      }

      socket.on('attendance:update', handleGenericEvent('attendance:update'))
      socket.on('fee:payment_received', handleGenericEvent('fee:payment_received'))
      socket.on('escalation:new', handleGenericEvent('escalation:new'))
      socket.on('notification:new', handleGenericEvent('notification:new'))

      socketRef.current = socket
    }

    initSocketIfHealthy()

    return () => {
      cancelled = true
      if (socket) socket.disconnect()
      socketRef.current = null
    }
  }, [authRevision])

  const emitEvent = useCallback((event, data) => {
    if (socketRef.current && socketRef.current.connected) {
      socketRef.current.emit(event, data)
      return true
    }
    return false
  }, [])

  const getSocket = useCallback(() => socketRef.current, [])

  return {
    isConnected,
    isFailed,
    lastEvent,
    recentUpdates,
    emitEvent,
    getSocket
  }
}


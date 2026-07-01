import { useEffect, useRef, useState, useCallback } from 'react';
import { io } from 'socket.io-client';
import { getToken } from '../lib/api';

export function useSocket(outletId, brandId, role) {
  const socketRef = useRef(null);
  const [connected, setConnected] = useState(false);
  const [authError, setAuthError] = useState(null);
  const listenersRef = useRef({});

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setAuthError('Login required');
      return;
    }

    const socket = io(window.location.origin, {
      transports: ['websocket', 'polling'],
      reconnection: true,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      setAuthError(null);
      socket.emit('join', { outletId, brandId, role, token });
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('auth:error', (data) => {
      setAuthError(data.error);
      setConnected(false);
    });

    const events = [
      'order:created', 'order:updated', 'order:fired', 'order:closed',
      'table:updated', 'item:status', 'payment:completed',
      'approval:requested', 'approval:resolved', 'sync:complete', 'zreport:created',
      'order:bumped',
    ];
    for (const ev of events) {
      socket.on(ev, (data) => {
        listenersRef.current[ev]?.forEach((fn) => fn(data));
      });
    }

    return () => socket.disconnect();
  }, [outletId, brandId, role]);

  const on = useCallback((event, fn) => {
    if (!listenersRef.current[event]) listenersRef.current[event] = new Set();
    listenersRef.current[event].add(fn);
    return () => listenersRef.current[event]?.delete(fn);
  }, []);

  const emit = useCallback((event, data) => {
    socketRef.current?.emit(event, data);
  }, []);

  return { connected, authError, on, emit, socket: socketRef };
}

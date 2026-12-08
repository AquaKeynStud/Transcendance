/**
 * Connexion WebSocket brute, sans React : ouverture, ping, reconnexion.
 * Le composant RealtimeProvider l'utilise et décide quoi faire de chaque événement.
 */

import { CloseCode, type ServerEvent } from '@/features/realtime/events';

export type Status = 'connecting' | 'open' | 'closed';

type Callbacks = {
  onEvent: (event: ServerEvent) => void;
  onStatus: (status: Status) => void;
  onRejected: (code: number) => void;
};

const PING_EVERY = 30_000;
const MAX_DELAY = 30_000;

/** URL du WebSocket sur le même hôte que la page (ws:// en http, wss:// en https). */
function socketUrl() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}/ws/`;
}

/**
 * Ouvre la connexion et la maintient ouverte. Renvoie une fonction qui la ferme
 * définitivement (appelée à la déconnexion ou quand le composant disparaît).
 */
export function connectRealtime({ onEvent, onStatus, onRejected }: Callbacks) {
  let socket: WebSocket | null = null;
  let pingTimer: ReturnType<typeof setInterval> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0; // échecs d'affilée, pour calculer le délai

  function open() {
    onStatus('connecting');
    // Le navigateur envoie tout seul le cookie de session et l'en-tête Origin.
    socket = new WebSocket(socketUrl());

    socket.onopen = () => {
      attempts = 0;
      onStatus('open');
      pingTimer = setInterval(() => send({ type: 'ping', data: {} }), PING_EVERY);
    };

    socket.onmessage = (message) => {
      let event: ServerEvent;
      try {
        event = JSON.parse(message.data as string) as ServerEvent;
      } catch {
        return;
      }
      onEvent(event);
    };

    socket.onclose = (close) => {
      clearInterval(pingTimer);
      socket = null;
      onStatus('closed');
      if (close.code === CloseCode.UNAUTHENTICATED || close.code === CloseCode.BANNED) {
        onRejected(close.code);
        return;
      }
      const delay = Math.min(1000 * 2 ** attempts, MAX_DELAY);
      attempts += 1;
      retryTimer = setTimeout(open, delay);
    };
  }

  function send(message: { type: 'ping'; data: object }) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  open();

  return function stop() {
    clearTimeout(retryTimer);
    clearInterval(pingTimer);
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = null;
      socket.close(1000); // 1000 = fermeture normale
      socket = null;
    }
  };
}

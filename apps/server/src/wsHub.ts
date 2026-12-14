import type { WebSocket } from 'ws';

function sendJson(socket: WebSocket, payload: unknown): void {
  if (socket.readyState === 1) {
    socket.send(JSON.stringify(payload));
  }
}

export class WsHub {
  private desktopClients = new Set<WebSocket>();
  private pendingMobileClients = new Map<string, Set<WebSocket>>();
  private sessionClients = new Map<string, Set<WebSocket>>();

  addDesktopClient(socket: WebSocket): void {
    this.desktopClients.add(socket);
    socket.on('close', () => {
      this.desktopClients.delete(socket);
    });
  }

  addPendingMobileClient(requestId: string, socket: WebSocket): void {
    let group = this.pendingMobileClients.get(requestId);
    if (!group) {
      group = new Set();
      this.pendingMobileClients.set(requestId, group);
    }
    group.add(socket);

    socket.on('close', () => {
      const current = this.pendingMobileClients.get(requestId);
      if (current) {
        current.delete(socket);
        if (current.size === 0) {
          this.pendingMobileClients.delete(requestId);
        }
      }
    });
  }

  addSessionClient(
    sessionId: string,
    socket: WebSocket,
    onPresenceChange: (online: boolean) => void,
  ): void {
    let group = this.sessionClients.get(sessionId);
    const wasOffline = !group || group.size === 0;
    if (!group) {
      group = new Set();
      this.sessionClients.set(sessionId, group);
    }
    group.add(socket);

    if (wasOffline) {
      onPresenceChange(true);
    }

    socket.on('close', () => {
      const current = this.sessionClients.get(sessionId);
      if (current) {
        current.delete(socket);
        if (current.size === 0) {
          this.sessionClients.delete(sessionId);
          onPresenceChange(false);
        }
      }
    });
  }

  broadcastToDesktop(event: string, data: unknown): void {
    for (const socket of this.desktopClients) {
      sendJson(socket, { type: event, data });
    }
  }

  broadcastToSessions(event: string, data: unknown): void {
    for (const group of this.sessionClients.values()) {
      for (const socket of group) {
        sendJson(socket, { type: event, data });
      }
    }
  }

  notifySession(sessionId: string, event: string, data: unknown): boolean {
    const group = this.sessionClients.get(sessionId);
    if (!group || group.size === 0) {
      return false;
    }
    for (const socket of group) {
      sendJson(socket, { type: event, data });
    }
    return true;
  }

  notifyPairingApproved(
    requestId: string,
    payload: { deviceId: string; sessionToken: string; desktopName: string },
  ): boolean {
    const group = this.pendingMobileClients.get(requestId);
    if (!group || group.size === 0) {
      return false;
    }
    for (const socket of group) {
      sendJson(socket, { type: 'pairing:approved', data: payload });
    }
    this.pendingMobileClients.delete(requestId);
    return true;
  }

  notifyPairingRejected(requestId: string, reason: 'rejected' | 'expired'): void {
    const group = this.pendingMobileClients.get(requestId);
    if (!group) return;
    for (const socket of group) {
      sendJson(socket, { type: 'pairing:rejected', data: { requestId, reason } });
    }
    this.pendingMobileClients.delete(requestId);
  }

  disconnectSession(sessionId: string, reason: 'revoked' | 'expired'): void {
    const group = this.sessionClients.get(sessionId);
    if (!group) return;
    for (const socket of group) {
      sendJson(socket, { type: 'session:ended', data: { reason } });
      socket.close(4001, reason);
    }
    this.sessionClients.delete(sessionId);
  }
}

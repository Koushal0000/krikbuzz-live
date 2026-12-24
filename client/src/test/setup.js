import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

// Prevent unrelated tests (e.g. auth.test.jsx) from attempting real network WebSockets
class SilentWebSocketStub {
  static OPEN = 1;
  static CLOSED = 3;
  constructor() {
    this.readyState = 0;
  }
  close() {
    this.readyState = SilentWebSocketStub.CLOSED;
  }
}

beforeEach(() => {
  window.localStorage.clear();
  if (!globalThis.WebSocket) {
    globalThis.WebSocket = SilentWebSocketStub;
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

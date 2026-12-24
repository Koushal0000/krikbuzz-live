import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MotionConfig } from 'motion/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App.jsx';
import { AuthProvider } from '../context/AuthContext.jsx';

class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this.onclose = null;
    MockWebSocket.instances.push(this);
  }

  triggerOpen() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.({});
  }

  triggerMessage(data) {
    this.onmessage?.({
      data: typeof data === 'string' ? data : JSON.stringify(data),
    });
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
  }
}

function mockJson(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const SAMPLE_MATCH = {
  id: 'demo',
  matchId: 'demo',
  tournament: 'Premier T20 Series',
  matchLabel: 'Live Simulated Fixture',
  venue: 'Bengaluru Arena',
  status: 'live_simulation',
  cycleNumber: 1,
  cycleId: 'demo-c1',
  lastSeq: 10,
  innings: 1,
  oversLimit: 20,
  totalRuns: 24,
  wickets: 1,
  legalBalls: 10,
  overs: '1.4',
  runRate: 14.4,
  battingTeam: { teamId: 'MUM', code: 'MUM', name: 'Mumbai Royals', shortName: 'Mumbai' },
  bowlingTeam: { teamId: 'BLR', code: 'BLR', name: 'Bengaluru Strikers', shortName: 'Bengaluru' },
  extras: { wides: 0, noBalls: 0, total: 0 },
  partnership: { runs: 10, balls: 5 },
  lastFiveOvers: { runs: 24, wickets: 1, oversCount: 2 },
  overHistory: [],
  currentOver: { runs: 10, wickets: 0, legalBalls: 4 },
  recentDeliveries: [],
  battingStats: [],
  bowlingStats: [],
  fallOfWickets: [],
};

function renderFanZone() {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={['/fan-zone']}>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>
    </MotionConfig>
  );
}

function seedToken() {
  localStorage.setItem('krikbuzz_auth_token', 'fake-jwt-token');
}

beforeEach(() => {
  localStorage.clear();
  MockWebSocket.instances = [];
  vi.stubGlobal('WebSocket', MockWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('FanZonePage — real-time chat, moderation feedback & safety', () => {
  it('shows empty state and sign-in prompt when logged out', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const target = String(url);
      if (target.includes('/chat')) {
        return Promise.resolve(mockJson({ matchId: 'demo', messages: [], hasOlder: false, oldestCursor: null, newestCursor: null }));
      }
      if (target.includes('/balls/recent')) return Promise.resolve(mockJson({ balls: [], latestSeq: 10 }));
      return Promise.resolve(mockJson({ match: SAMPLE_MATCH }));
    });

    renderFanZone();
    expect(await screen.findByText(/Quiet in the stands so far/i)).toBeInTheDocument();
    expect(screen.getByText(/Sign in to join the live match conversation/i)).toBeInTheDocument();
  });

  it('sends message on Enter, deduplicates HTTP + WS echo, renders XSS safely, and enforces 300-char limit', async () => {
    seedToken();
    const user = userEvent.setup();
    const msg = {
      id: 'm-1',
      matchId: 'demo',
      text: '<script>alert(1)</script> Great six!',
      sender: { id: 'u1', name: 'Asha Rao' },
      createdAt: '2026-12-23T15:00:00.000Z',
      cursor: 'cursor-1',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const target = String(url);
      if (target.includes('/api/auth/me')) {
        return Promise.resolve(mockJson({ user: { id: 'u1', name: 'Asha Rao', email: 'asha@example.com', role: 'fan' } }));
      }
      if (target.includes('/chat') && init.method === 'POST') {
        return Promise.resolve(mockJson({ message: msg, moderation: { status: 'approved', category: 'safe' } }, 201));
      }
      if (target.includes('/chat')) {
        return Promise.resolve(mockJson({ matchId: 'demo', messages: [], hasOlder: false, oldestCursor: null, newestCursor: null }));
      }
      if (target.includes('/balls/recent')) return Promise.resolve(mockJson({ balls: [], latestSeq: 10 }));
      return Promise.resolve(mockJson({ match: SAMPLE_MATCH }));
    });

    renderFanZone();
    const input = await screen.findByLabelText(/Write a message for Fan Zone/i);

    // Over 300 chars disables send button
    await user.type(input, 'a'.repeat(301));
    expect(screen.getByRole('button', { name: /Send chat message/i })).toBeDisabled();

    await user.clear(input);
    await user.type(input, '<script>alert(1)</script> Great six!{Enter}');

    expect(await screen.findByText('<script>alert(1)</script> Great six!')).toBeInTheDocument();

    // Duplicate WS echo must NOT render a second copy
    await waitFor(() => expect(MockWebSocket.instances.length).toBeGreaterThan(0));
    act(() => {
      MockWebSocket.instances[0].triggerOpen();
      MockWebSocket.instances[0].triggerMessage({ type: 'chat', matchId: 'demo', message: msg });
    });

    expect(screen.getAllByText('<script>alert(1)</script> Great six!')).toHaveLength(1);
  });

  it('preserves draft text on 422 moderation rejection, 429 rate limit, and 503 outage', async () => {
    seedToken();
    const user = userEvent.setup();
    let mode = 422;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const target = String(url);
      if (target.includes('/api/auth/me')) {
        return Promise.resolve(mockJson({ user: { id: 'u1', name: 'Asha Rao', email: 'asha@example.com', role: 'fan' } }));
      }
      if (target.includes('/chat') && init.method === 'POST') {
        if (mode === 422) return Promise.resolve(mockJson({ error: 'Targeted abusive language', code: 'MODERATION_REJECTED' }, 422));
        if (mode === 429) return Promise.resolve(mockJson({ error: 'Rate limit exceeded. Maximum 5 chat messages per 10 seconds.', code: 'CHAT_RATE_LIMITED' }, 429));
        return Promise.resolve(mockJson({ error: 'AI moderation is temporarily unavailable.', code: 'MODERATION_UNAVAILABLE' }, 503));
      }
      if (target.includes('/chat')) {
        return Promise.resolve(mockJson({ matchId: 'demo', messages: [], hasOlder: false, oldestCursor: null, newestCursor: null }));
      }
      if (target.includes('/balls/recent')) return Promise.resolve(mockJson({ balls: [], latestSeq: 10 }));
      return Promise.resolve(mockJson({ match: SAMPLE_MATCH }));
    });

    renderFanZone();
    const input = await screen.findByLabelText(/Write a message for Fan Zone/i);

    await user.type(input, 'Draft kept safe');
    await user.click(screen.getByRole('button', { name: /Send chat message/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Targeted abusive language/i);
    expect(input).toHaveValue('Draft kept safe');

    mode = 429;
    await user.click(screen.getByRole('button', { name: /Send chat message/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Maximum 5 chat messages/i);
    expect(input).toHaveValue('Draft kept safe');

    mode = 503;
    await user.click(screen.getByRole('button', { name: /Send chat message/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/temporarily unavailable/i);
    expect(input).toHaveValue('Draft kept safe');
  });

  it('loads older messages via cursor and syncs missed messages after WS reconnect', async () => {
    seedToken();
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const target = String(url);
      if (target.includes('/api/auth/me')) {
        return Promise.resolve(mockJson({ user: { id: 'u1', name: 'Asha Rao', email: 'asha@example.com', role: 'fan' } }));
      }
      if (target.includes('/chat') && target.includes('before=')) {
        return Promise.resolve(mockJson({
          matchId: 'demo',
          messages: [{ id: 'm-0', matchId: 'demo', text: 'Older toss update', sender: { id: 'u2', name: 'Dev' }, createdAt: '2026-12-23T14:58:00.000Z', cursor: 'c0' }],
          hasOlder: false,
          oldestCursor: 'c0',
          newestCursor: 'c0',
        }));
      }
      if (target.includes('/chat') && target.includes('after=')) {
        return Promise.resolve(mockJson({
          matchId: 'demo',
          messages: [{ id: 'm-2', matchId: 'demo', text: 'Missed while offline!', sender: { id: 'u2', name: 'Dev' }, createdAt: '2026-12-23T15:02:00.000Z', cursor: 'c2' }],
          hasNewer: false,
          oldestCursor: 'c2',
          newestCursor: 'c2',
        }));
      }
      if (target.includes('/chat')) {
        return Promise.resolve(mockJson({
          matchId: 'demo',
          messages: [{ id: 'm-1', matchId: 'demo', text: 'First live message', sender: { id: 'u2', name: 'Dev' }, createdAt: '2026-12-23T15:00:00.000Z', cursor: 'c1' }],
          hasOlder: true,
          oldestCursor: 'c1',
          newestCursor: 'c1',
        }));
      }
      if (target.includes('/balls/recent')) return Promise.resolve(mockJson({ balls: [], latestSeq: 10 }));
      return Promise.resolve(mockJson({ match: SAMPLE_MATCH }));
    });

    renderFanZone();
    expect(await screen.findByText('First live message')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Load older messages/i }));
    expect(await screen.findByText('Older toss update')).toBeInTheDocument();

    // Trigger WS replay_complete -> triggers `after=c1` recovery fetch
    await waitFor(() => expect(MockWebSocket.instances.length).toBeGreaterThan(0));
    act(() => {
      MockWebSocket.instances[0].triggerOpen();
      MockWebSocket.instances[0].triggerMessage({ type: 'replay_complete', lastSentSeq: 10, replayedCount: 0 });
    });

    expect(await screen.findByText('Missed while offline!')).toBeInTheDocument();
  });
});

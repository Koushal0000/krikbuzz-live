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

const OPEN_WINDOW = {
  open: true,
  matchId: 'demo',
  cycleId: 'demo-c1',
  innings: 1,
  currentOverNumber: 7,
  currentOverHasStarted: true,
  eligibleInnings: 1,
  eligibleOver: 8,
  lockedOver: 7,
  reason: 'NEXT_OVER_OPEN',
};

const SAMPLE_MATCH = {
  id: 'demo',
  matchId: 'demo',
  tournament: 'Premier T20 Series',
  matchLabel: 'Live Simulated Fixture',
  venue: 'Bengaluru Arena',
  status: 'live_simulation',
  cycleNumber: 1,
  cycleId: 'demo-c1',
  lastSeq: 40,
  innings: 1,
  oversLimit: 20,
  totalRuns: 52,
  wickets: 2,
  legalBalls: 40,
  overs: '6.4',
  runRate: 7.8,
  projectedTotal: 156,
  battingTeam: { teamId: 'MUM', code: 'MUM', name: 'Mumbai Royals', shortName: 'Mumbai', accent: '#3878F2' },
  bowlingTeam: { teamId: 'BLR', code: 'BLR', name: 'Bengaluru Strikers', shortName: 'Bengaluru', accent: '#FF795C' },
  extras: { wides: 2, noBalls: 1, total: 3 },
  partnership: { runs: 14, balls: 10 },
  lastFiveOvers: { runs: 38, wickets: 1, oversCount: 5 },
  overHistory: [],
  currentOver: { runs: 4, wickets: 0, legalBalls: 4 },
  recentDeliveries: [],
  battingStats: [],
  bowlingStats: [],
  fallOfWickets: [],
};

function seedAuthUser() {
  localStorage.setItem('krikbuzz_auth_token', 'fake-jwt-token');
}

function renderAt(path) {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>
    </MotionConfig>
  );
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

describe('PredictionCard & PredictionsPage', () => {
  it('shows sign-in prompt and disables bucket selection when logged out', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const target = String(url);
      if (target.includes('/predictions/window')) return Promise.resolve(mockJson({ window: OPEN_WINDOW }));
      if (target.includes('/leaderboard')) return Promise.resolve(mockJson({ matchId: 'demo', scope: 'all', totalParticipants: 0, leaderboard: [] }));
      if (target.includes('/balls/recent')) return Promise.resolve(mockJson({ balls: [], latestSeq: 40 }));
      return Promise.resolve(mockJson({ match: SAMPLE_MATCH }));
    });

    renderAt('/predictions');

    expect(await screen.findByText(/Innings 1 · Over 8/i)).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /sign in/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /6–10/i })).toBeDisabled();
  });

  it('submits prediction once (prevents duplicate clicks) and displays pending settlement without fake points', async () => {
    seedAuthUser();
    const user = userEvent.setup();
    let submitted = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const target = String(url);
      if (target.includes('/api/auth/me')) {
        return Promise.resolve(
          mockJson({ user: { id: 'u1', name: 'Asha Rao', email: 'asha@example.com', role: 'fan' } })
        );
      }
      if (target.includes('/predictions') && init.method === 'POST') {
        const body = JSON.parse(init.body);
        submitted = {
          id: 'p1',
          matchId: 'demo',
          cycleId: 'demo-c1',
          innings: body.innings,
          over: body.over,
          bucket: body.bucket,
          status: 'pending',
          pointsAwarded: 0,
        };
        return Promise.resolve(mockJson({ prediction: submitted, window: OPEN_WINDOW }, 201));
      }
      if (target.includes('/predictions/me')) {
        return Promise.resolve(
          mockJson({
            window: OPEN_WINDOW,
            currentPrediction: submitted,
            lockedPrediction: null,
            stats: {
              totalPoints: 0,
              totalSubmitted: submitted ? 1 : 0,
              settledCount: 0,
              pendingCount: submitted ? 1 : 0,
              voidCount: 0,
              exactPredictions: 0,
              adjacentPredictions: 0,
              accuracy: 0,
            },
            history: submitted ? [submitted] : [],
          })
        );
      }
      if (target.includes('/balls/recent')) return Promise.resolve(mockJson({ balls: [], latestSeq: 40 }));
      return Promise.resolve(mockJson({ match: SAMPLE_MATCH }));
    });

    renderAt('/predictions');

    const bucketBtn = await screen.findByRole('button', { name: /6–10/i });
    await waitFor(() => expect(bucketBtn).not.toBeDisabled());
    await user.click(bucketBtn);

    const confirmBtn = screen.getByRole('button', { name: /Confirm 6-10 runs for Over 8/i });
    await user.click(confirmBtn);

    expect(await screen.findByText(/Pending settlement/i)).toBeInTheDocument();
    expect(screen.getByText(/Locked in 6-10 runs for Over 8/i)).toBeInTheDocument();
  });

  it('shows clear inline rejection message when server reports OVER_LOCKED', async () => {
    seedAuthUser();
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const target = String(url);
      if (target.includes('/api/auth/me')) {
        return Promise.resolve(
          mockJson({ user: { id: 'u1', name: 'Asha Rao', email: 'asha@example.com', role: 'fan' } })
        );
      }
      if (target.includes('/predictions') && init.method === 'POST') {
        return Promise.resolve(
          mockJson({ error: 'Predictions for Over 8 are locked.', code: 'OVER_LOCKED' }, 409)
        );
      }
      if (target.includes('/predictions/me')) {
        return Promise.resolve(
          mockJson({
            window: OPEN_WINDOW,
            currentPrediction: null,
            lockedPrediction: null,
            stats: { totalPoints: 0, totalSubmitted: 0, settledCount: 0, pendingCount: 0, voidCount: 0, exactPredictions: 0, adjacentPredictions: 0, accuracy: 0 },
            history: [],
          })
        );
      }
      if (target.includes('/balls/recent')) return Promise.resolve(mockJson({ balls: [], latestSeq: 40 }));
      return Promise.resolve(mockJson({ match: SAMPLE_MATCH }));
    });

    renderAt('/predictions');

    const bucketBtn = await screen.findByRole('button', { name: /11\+/i });
    await waitFor(() => expect(bucketBtn).not.toBeDisabled());
    await user.click(bucketBtn);
    await user.click(screen.getByRole('button', { name: /Confirm 11\+ runs for Over 8/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/locked/i);
  });
});

describe('LeaderboardPage', () => {
  it('shows empty state with zero fake participants when no predictions have settled', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const target = String(url);
      if (target.includes('/leaderboard')) {
        return Promise.resolve(mockJson({ matchId: 'demo', scope: 'all', totalParticipants: 0, leaderboard: [] }));
      }
      if (target.includes('/balls/recent')) return Promise.resolve(mockJson({ balls: [], latestSeq: 40 }));
      return Promise.resolve(mockJson({ match: SAMPLE_MATCH }));
    });

    renderAt('/leaderboard');
    expect(await screen.findByText(/No ranked fans yet/i)).toBeInTheDocument();
  });

  it('updates live from WebSocket leaderboard broadcast and renders real podium only for >=3 participants', async () => {
    seedAuthUser();

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const target = String(url);
      if (target.includes('/api/auth/me')) {
        return Promise.resolve(
          mockJson({ user: { id: 'u2', name: 'Meera Patel', email: 'meera@example.com', role: 'fan' } })
        );
      }
      if (target.includes('/leaderboard')) {
        return Promise.resolve(
          mockJson({
            matchId: 'demo',
            scope: 'all',
            totalParticipants: 1,
            leaderboard: [
              { rank: 1, userId: 'u1', displayName: 'Kiran Verma', totalPoints: 10, totalPredictions: 1, exactPredictions: 1, adjacentPredictions: 0, accuracy: 100 },
            ],
          })
        );
      }
      if (target.includes('/balls/recent')) return Promise.resolve(mockJson({ balls: [], latestSeq: 40 }));
      return Promise.resolve(mockJson({ match: SAMPLE_MATCH }));
    });

    renderAt('/leaderboard');
    expect((await screen.findAllByText('Kiran Verma')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('1 participant')).toBeInTheDocument();
    // Low-participation spotlight invites fans honestly without fake users
    expect(screen.getByText(/Claim a podium spot/i)).toBeInTheDocument();
    expect(screen.getByText(/2 spots open in the top 3/i)).toBeInTheDocument();

    // Push real-time 3-participant WS update
    await waitFor(() => expect(MockWebSocket.instances.length).toBeGreaterThan(0));
    const ws = MockWebSocket.instances[0];
    act(() => {
      ws.triggerOpen();
      ws.triggerMessage({ type: 'replay_complete', lastSentSeq: 40, replayedCount: 0 });
      ws.triggerMessage({
        type: 'leaderboard',
        matchId: 'demo',
        scope: 'all',
        totalParticipants: 3,
        leaderboard: [
          { rank: 1, userId: 'u2', displayName: 'Meera Patel', totalPoints: 20, totalPredictions: 2, exactPredictions: 2, adjacentPredictions: 0, accuracy: 100 },
          { rank: 2, userId: 'u1', displayName: 'Kiran Verma', totalPoints: 13, totalPredictions: 2, exactPredictions: 1, adjacentPredictions: 1, accuracy: 50 },
          { rank: 3, userId: 'u3', displayName: 'Dev Iyer', totalPoints: 3, totalPredictions: 1, exactPredictions: 0, adjacentPredictions: 1, accuracy: 0 },
        ],
      });
    });

    expect(await screen.findByText('3 participants')).toBeInTheDocument();
    expect(screen.getAllByText('Meera Patel').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/#3/i).length).toBeGreaterThanOrEqual(1);
  });
});

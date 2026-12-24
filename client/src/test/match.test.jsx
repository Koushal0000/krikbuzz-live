import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MotionConfig } from 'motion/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App.jsx';
import { AuthProvider } from '../context/AuthContext.jsx';
import { buildMatchWebSocketUrl } from '../services/websocket.js';
import { applyBallEventToState } from '../utils/matchEventReducer.js';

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
    this.closed = false;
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

  triggerClose(code = 1006) {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code });
  }

  close() {
    this.closed = true;
    this.readyState = MockWebSocket.CLOSED;
  }
}

function renderAt(initialEntry = '/') {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>
    </MotionConfig>
  );
}

function mockJson(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeMatch(overrides = {}) {
  return {
    id: 'demo',
    matchId: 'demo',
    tournament: 'Premier T20 Series',
    matchLabel: 'Live Simulated Fixture',
    venue: 'Bengaluru Arena',
    status: 'live_simulation',
    cycleNumber: 1,
    cycleId: 'demo-c1',
    lastSeq: 2,
    innings: 1,
    oversLimit: 20,
    totalRuns: 10,
    wickets: 0,
    legalBalls: 2,
    overs: '0.2',
    runRate: 30,
    projectedTotal: 600,
    target: null,
    runsNeeded: null,
    ballsRemaining: null,
    requiredRunRate: null,
    isFreeHit: false,
    battingTeam: {
      teamId: 'MUM',
      code: 'MUM',
      name: 'Mumbai Royals',
      shortName: 'Mumbai',
      accent: '#3878F2',
      crestStyle: 'royal',
    },
    bowlingTeam: {
      teamId: 'BLR',
      code: 'BLR',
      name: 'Bengaluru Strikers',
      shortName: 'Bengaluru',
      accent: '#FF795C',
      crestStyle: 'strike',
    },
    striker: {
      playerId: 'mum-01',
      name: 'R. Deshmukh',
      runs: 10,
      balls: 2,
      fours: 1,
      sixes: 1,
      strikeRate: 500,
      isOut: false,
      dismissalText: 'not out',
    },
    nonStriker: {
      playerId: 'mum-02',
      name: 'K. Nair',
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      isOut: false,
      dismissalText: 'not out',
    },
    currentBowler: {
      playerId: 'blr-05',
      name: 'J. Krishnan',
      legalBalls: 2,
      overs: '0.2',
      maidens: 0,
      runsConceded: 10,
      wickets: 0,
      economy: 30,
    },
    extras: { wides: 0, noBalls: 0, total: 0 },
    partnership: { runs: 10, balls: 2, batterIds: ['mum-01', 'mum-02'] },
    lastFiveOvers: { runs: 10, wickets: 0, oversCount: 1 },
    recentDeliveries: [
      { seq: 1, label: '4', type: 'four', spoken: 'Four runs', over: '0.1', innings: 1 },
      { seq: 2, label: '6', type: 'six', spoken: 'Six runs', over: '0.2', innings: 1 },
    ],
    battingStats: [
      {
        playerId: 'mum-01',
        name: 'R. Deshmukh',
        runs: 10,
        balls: 2,
        fours: 1,
        sixes: 1,
        strikeRate: 500,
        isOut: false,
        dismissalText: 'not out',
      },
      {
        playerId: 'mum-02',
        name: 'K. Nair',
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissalText: 'not out',
      },
    ],
    bowlingStats: [
      {
        playerId: 'blr-05',
        name: 'J. Krishnan',
        legalBalls: 2,
        overs: '0.2',
        maidens: 0,
        runsConceded: 10,
        wickets: 0,
        economy: 30,
      },
    ],
    fallOfWickets: [],
    firstInningsSummary: null,
    lastMatchResult: null,
    ...overrides,
  };
}

const SAMPLE_BALLS = [
  {
    type: 'ball',
    matchId: 'demo',
    cycleId: 'demo-c1',
    seq: 1,
    innings: 1,
    over: 0,
    ballInOver: 1,
    oversDisplay: '0.1',
    legalBall: true,
    strikerId: 'mum-01',
    strikerName: 'R. Deshmukh',
    nonStrikerId: 'mum-02',
    bowlerId: 'blr-05',
    bowlerName: 'J. Krishnan',
    batterRuns: 4,
    extraRuns: 0,
    extraType: null,
    totalRuns: 4,
    wicket: false,
    wicketType: null,
    dismissedPlayerName: null,
    resultingScore: 4,
    resultingWickets: 0,
    resultingLegalBalls: 1,
    resultingRunRate: 24,
    resultingIsFreeHit: false,
    resultingExtras: { wides: 0, noBalls: 0, total: 0 },
    commentary: 'R. Deshmukh scores four runs.',
  },
  {
    type: 'ball',
    matchId: 'demo',
    cycleId: 'demo-c1',
    seq: 2,
    innings: 1,
    over: 0,
    ballInOver: 2,
    oversDisplay: '0.2',
    legalBall: true,
    strikerId: 'mum-01',
    strikerName: 'R. Deshmukh',
    nonStrikerId: 'mum-02',
    bowlerId: 'blr-05',
    bowlerName: 'J. Krishnan',
    batterRuns: 6,
    extraRuns: 0,
    extraType: null,
    totalRuns: 6,
    wicket: false,
    wicketType: null,
    dismissedPlayerName: null,
    resultingScore: 10,
    resultingWickets: 0,
    resultingLegalBalls: 2,
    resultingRunRate: 30,
    resultingIsFreeHit: false,
    resultingExtras: { wides: 0, noBalls: 0, total: 0 },
    commentary: 'R. Deshmukh scores six runs.',
  },
];

const BALL_3 = {
  ...SAMPLE_BALLS[1],
  seq: 3,
  ballInOver: 3,
  oversDisplay: '0.3',
  batterRuns: 4,
  totalRuns: 4,
  resultingScore: 14,
  resultingLegalBalls: 3,
  resultingRunRate: 28,
  commentary: 'R. Deshmukh scores four runs.',
};

beforeEach(() => {
  MockWebSocket.instances = [];
  vi.stubGlobal('WebSocket', MockWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('WebSocket URL builder & pure event reducer', () => {
  it('constructs exact /ws?matchId=<id>&since=<seq> URL', () => {
    expect(buildMatchWebSocketUrl('demo', 105)).toMatch(/\/ws\?matchId=demo&since=105$/);
    expect(buildMatchWebSocketUrl('demo', -5)).toMatch(/\/ws\?matchId=demo&since=0$/);
  });

  it('applies seq+1, ignores duplicates, detects gaps, and rejects malformed events', () => {
    const initial = { match: makeMatch(), balls: SAMPLE_BALLS, lastAppliedSeq: 2 };

    expect(applyBallEventToState(initial, { type: 'not-ball' }).action).toBe('invalid');
    expect(applyBallEventToState(initial, SAMPLE_BALLS[1]).action).toBe('duplicate');
    expect(applyBallEventToState(initial, { ...BALL_3, seq: 5 }).action).toBe('gap');

    const applied = applyBallEventToState(initial, BALL_3);
    expect(applied.action).toBe('apply');
    expect(applied.state.lastAppliedSeq).toBe(3);
    expect(applied.state.match.totalRuns).toBe(14);
    expect(applied.state.match.overs).toBe('0.3');
    expect(applied.state.match.striker.runs).toBe(14);
    expect(applied.state.match.striker.balls).toBe(3);
    expect(applied.state.match.lastFiveOvers).toEqual({
      runs: 14,
      wickets: 0,
      oversCount: 1,
    });
  });

  it('updates lastFiveOvers across overs and replaces dismissed striker on ball-6 wicket', () => {
    const baseMatch = makeMatch({
      lastSeq: 5,
      legalBalls: 5,
      overs: '0.5',
      totalRuns: 14,
      wickets: 0,
      overHistory: [],
      currentOver: { runs: 14, wickets: 0, legalBalls: 5 },
      lastFiveOvers: { runs: 14, wickets: 0, oversCount: 1 },
      battingStats: [
        { playerId: 'mum-01', name: 'R. Deshmukh', battingOrder: 1, runs: 14, balls: 5, fours: 2, sixes: 1, isOut: false, dismissalText: 'not out' },
        { playerId: 'mum-02', name: 'A. Nair', battingOrder: 2, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, dismissalText: 'not out' },
        { playerId: 'mum-03', name: 'V. Kulkarni', battingOrder: 3, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, dismissalText: 'not out' },
      ],
    });
    const ball6Wicket = {
      ...BALL_3,
      seq: 6,
      over: 0,
      ballInOver: 6,
      oversDisplay: '1.0',
      batterRuns: 0,
      totalRuns: 0,
      wicket: true,
      wicketType: 'caught',
      dismissedPlayerId: 'mum-01',
      dismissedPlayerName: 'R. Deshmukh',
      resultingScore: 14,
      resultingWickets: 1,
      resultingLegalBalls: 6,
      resultingRunRate: 14,
      overCompleted: true,
      completedOver: { overNumber: 1, runs: 14, wickets: 1, extras: 0 },
    };

    const res = applyBallEventToState(
      { match: baseMatch, balls: SAMPLE_BALLS, lastAppliedSeq: 5 },
      ball6Wicket
    );
    expect(res.action).toBe('apply');
    expect(res.state.match.lastFiveOvers).toEqual({ runs: 14, wickets: 1, oversCount: 1 });
    expect(res.state.match.overHistory).toHaveLength(1);
    expect(res.state.match.currentOver).toEqual({ runs: 0, wickets: 0, legalBalls: 0 });
    // After wicket on ball 6, non-striker takes strike and incoming batter goes to non-striker's end
    expect(res.state.match.striker?.playerId).toBe('mum-02');
    expect(res.state.match.nonStriker?.playerId).toBe('mum-03');
  });
});

describe('LiveMatchContext native WebSocket integration', () => {
  it('hydrates capped at snapshot S, connects WS with since=S, and only shows Live after replay_complete', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const target = String(url);
      if (target.includes('/balls/recent')) {
        // Ball 3 committed between snapshot (lastSeq=2) and recent fetch -> MUST be capped to <= 2!
        return Promise.resolve(mockJson({ balls: [...SAMPLE_BALLS, BALL_3], latestSeq: 3 }));
      }
      return Promise.resolve(mockJson({ match: makeMatch({ lastSeq: 2 }) }));
    });

    renderAt('/');

    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
    const ws = MockWebSocket.instances[0];
    expect(ws.url).toMatch(/\/ws\?matchId=demo&since=2$/);

    // Before replay_complete, status is Connecting/Catching up (NOT Live simulation)
    act(() => ws.triggerOpen());
    expect(screen.getByText(/catching up/i)).toBeInTheDocument();

    // Replay delivers ball #3, then replay_complete switches badge to Live simulation
    act(() => {
      ws.triggerMessage(BALL_3);
      ws.triggerMessage({ type: 'replay_complete', matchId: 'demo', lastSentSeq: 3 });
    });

    expect(await screen.findByText('Live simulation')).toBeInTheDocument();
    expect(screen.getByText('0.3 / 20.0 overs')).toBeInTheDocument();
    expect(screen.getAllByText('14').length).toBeGreaterThanOrEqual(2);
  });

  it('ignores malformed payloads, duplicates, and stale socket callbacks safely', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/balls/recent')) {
        return Promise.resolve(mockJson({ balls: SAMPLE_BALLS, latestSeq: 2 }));
      }
      return Promise.resolve(mockJson({ match: makeMatch({ lastSeq: 2 }) }));
    });

    renderAt('/');
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
    const ws = MockWebSocket.instances[0];

    act(() => {
      ws.triggerOpen();
      ws.triggerMessage('not valid json');
      ws.triggerMessage(SAMPLE_BALLS[1]); // duplicate seq=2
      ws.triggerMessage(BALL_3); // valid seq=3
      ws.triggerMessage(BALL_3); // duplicate seq=3
      ws.triggerMessage({ type: 'replay_complete', matchId: 'demo', lastSentSeq: 3 });
    });

    expect(await screen.findByText('0.3 / 20.0 overs')).toBeInTheDocument();
    expect(screen.getAllByText('14').length).toBeGreaterThanOrEqual(2);
  });

  it('reconnects from lastAppliedSeq on gap and on unexpected close while preserving last score', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/balls/recent')) {
        return Promise.resolve(mockJson({ balls: SAMPLE_BALLS, latestSeq: 2 }));
      }
      return Promise.resolve(mockJson({ match: makeMatch({ lastSeq: 2 }) }));
    });

    renderAt('/');
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));
    const ws1 = MockWebSocket.instances[0];

    act(() => {
      ws1.triggerOpen();
      ws1.triggerMessage(BALL_3);
      ws1.triggerMessage({ type: 'replay_complete', matchId: 'demo', lastSentSeq: 3 });
      // Inject gap seq=5 -> should open new WS at since=3!
      ws1.triggerMessage({ ...BALL_3, seq: 5 });
    });

    await waitFor(() => expect(MockWebSocket.instances.length).toBeGreaterThanOrEqual(2));
    const ws2 = MockWebSocket.instances[1];
    expect(ws2.url).toMatch(/\/ws\?matchId=demo&since=3$/);

    // Last valid score stays visible while reconnecting
    expect(screen.getByText('0.3 / 20.0 overs')).toBeInTheDocument();

    // Closing stale ws1 must NOT interfere with active ws2
    act(() => {
      ws2.triggerOpen();
      ws2.triggerMessage({ type: 'replay_complete', matchId: 'demo', lastSentSeq: 3 });
      ws1.triggerClose();
    });

    expect(screen.getByText('Live simulation')).toBeInTheDocument();
  });

  it('shows unavailable error state when initial REST hydration fails and recovers on retry', async () => {
    let fail = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (fail) return Promise.reject(new TypeError('Failed to fetch'));
      if (String(url).includes('/balls/recent')) {
        return Promise.resolve(mockJson({ balls: SAMPLE_BALLS, latestSeq: 2 }));
      }
      return Promise.resolve(mockJson({ match: makeMatch({ lastSeq: 2 }) }));
    });

    const user = userEvent.setup();
    renderAt('/');

    expect(await screen.findByText(/match data unavailable/i)).toBeInTheDocument();

    fail = false;
    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Mumbai Royals')).toBeInTheDocument();
  });

  it('handles offline and online browser events and cleans up sockets on unmount', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/balls/recent')) {
        return Promise.resolve(mockJson({ balls: SAMPLE_BALLS, latestSeq: 2 }));
      }
      return Promise.resolve(mockJson({ match: makeMatch({ lastSeq: 2 }) }));
    });

    const { unmount } = renderAt('/');
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1));

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByText('Offline')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(2));

    const activeWs = MockWebSocket.instances[1];
    unmount();
    expect(activeWs.closed).toBe(true);
  });

  it('renders Scorecard page with real batting, bowling, extras and first innings', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/balls/recent')) {
        return Promise.resolve(mockJson({ balls: [], latestSeq: 2 }));
      }
      return Promise.resolve(
        mockJson({
          match: makeMatch({
            innings: 2,
            extras: { wides: 2, noBalls: 1, total: 3 },
            firstInningsSummary: {
              innings: 1,
              teamId: 'BLR',
              teamName: 'Bengaluru Strikers',
              teamCode: 'BLR',
              totalRuns: 150,
              wickets: 8,
              legalBalls: 120,
              overs: '20.0',
              runRate: 7.5,
              extras: { wides: 4, noBalls: 0, total: 4 },
              battingStats: [
                {
                  playerId: 'blr-01',
                  name: 'A. Hegde',
                  runs: 52,
                  balls: 36,
                  fours: 5,
                  sixes: 2,
                  strikeRate: 144.4,
                  isOut: true,
                  dismissalText: 'caught b H. Chauhan',
                },
              ],
              bowlingStats: [
                {
                  playerId: 'mum-08',
                  name: 'H. Chauhan',
                  legalBalls: 24,
                  overs: '4.0',
                  maidens: 0,
                  runsConceded: 28,
                  wickets: 3,
                  economy: 7,
                },
              ],
              fallOfWickets: [],
            },
          }),
        })
      );
    });

    renderAt('/scorecard');

    expect(
      await screen.findByRole('heading', { name: /mumbai royals — 2nd innings/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/bengaluru strikers — 1st innings/i)).toBeInTheDocument();
    expect(screen.getByText('A. Hegde')).toBeInTheDocument();
    expect(screen.getByText('H. Chauhan')).toBeInTheDocument();
    expect(screen.getByText(/wd 2, nb 1/i)).toBeInTheDocument();
  });
});

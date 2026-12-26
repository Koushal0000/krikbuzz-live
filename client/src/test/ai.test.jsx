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
    this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) });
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
  lastSeq: 1,
  innings: 1,
  oversLimit: 20,
  totalRuns: 6,
  wickets: 0,
  legalBalls: 1,
  overs: '0.1',
  runRate: 36,
  battingTeam: { teamId: 'MUM', code: 'MUM', name: 'Mumbai Royals', shortName: 'Mumbai' },
  bowlingTeam: { teamId: 'BLR', code: 'BLR', name: 'Bengaluru Strikers', shortName: 'Bengaluru' },
  extras: { wides: 0, noBalls: 0, total: 0 },
  partnership: { runs: 6, balls: 1 },
  lastFiveOvers: { runs: 6, wickets: 0, oversCount: 1 },
  overHistory: [],
  currentOver: { runs: 6, wickets: 0, legalBalls: 1 },
  recentDeliveries: [],
  battingStats: [],
  bowlingStats: [],
  fallOfWickets: [],
};

const SAMPLE_BALL = {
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
  bowlerId: 'blr-05',
  bowlerName: 'J. Krishnan',
  batterRuns: 6,
  extraRuns: 0,
  extraType: null,
  totalRuns: 6,
  wicket: false,
  resultingScore: 6,
  resultingWickets: 0,
  resultingLegalBalls: 1,
  commentary: 'R. Deshmukh scores six runs.',
  commentaryStatus: 'pending',
  commentarySource: 'deterministic',
};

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
  MockWebSocket.instances = [];
  vi.stubGlobal('WebSocket', MockWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AI Commentary enrichment in Match Centre', () => {
  it('shows factual text initially with no fake AI badge, then enriches in-place on WS commentary event without duplicating', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const target = String(url);
      if (target.includes('/balls/recent')) return Promise.resolve(mockJson({ balls: [SAMPLE_BALL], latestSeq: 1 }));
      if (target.includes('/predictions/window')) return Promise.resolve(mockJson({ window: { open: false } }));
      if (target.includes('/leaderboard')) return Promise.resolve(mockJson({ matchId: 'demo', scope: 'all', totalParticipants: 0, leaderboard: [] }));
      if (target.includes('/chat')) return Promise.resolve(mockJson({ matchId: 'demo', messages: [], hasOlder: false }));
      return Promise.resolve(mockJson({ match: SAMPLE_MATCH }));
    });

    renderAt('/');
    expect(await screen.findByText('R. Deshmukh scores six runs.')).toBeInTheDocument();
    expect(screen.getByText('Factual event log')).toBeInTheDocument();

    await waitFor(() => expect(MockWebSocket.instances.length).toBeGreaterThan(0));
    act(() => {
      MockWebSocket.instances[0].triggerOpen();
      MockWebSocket.instances[0].triggerMessage({ type: 'replay_complete', lastSentSeq: 1, replayedCount: 0 });
      MockWebSocket.instances[0].triggerMessage({
        type: 'commentary',
        matchId: 'demo',
        seq: 1,
        commentary: 'SIX! R. Deshmukh adds six runs off J. Krishnan. Mumbai are 6/0.',
        commentarySource: 'ai',
        commentaryStatus: 'completed',
      });
    });

    expect(await screen.findByText('SIX! R. Deshmukh adds six runs off J. Krishnan. Mumbai are 6/0.')).toBeInTheDocument();
    expect(screen.getByText('1 AI-enriched')).toBeInTheDocument();
    // No duplicate delivery row
    expect(screen.getAllByText('J. Krishnan · #1')).toHaveLength(1);
  });
});

describe('AskTheMatchPage — grounded Q&A, refusal, error retry & summaries', () => {
  it('submits suggested question, renders grounded answer with snapshot metadata, handles honest refusal & preserves draft on 503', async () => {
    const user = userEvent.setup();
    let mode = 'ok';

    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const target = String(url);
      if (target.includes('/innings-summaries')) {
        return Promise.resolve(mockJson({
          matchId: 'demo',
          summaries: [{
            id: 's1',
            matchId: 'demo',
            cycleId: 'demo-c1',
            innings: 1,
            teamName: 'Mumbai Royals',
            scoreDisplay: '164/6 (20.0 ov)',
            highlights: ['Mumbai scored 164/6.', 'R. Deshmukh scored 62.', 'J. Krishnan took 2/28.'],
          }],
        }));
      }
      if (target.includes('/ask') && init.method === 'POST') {
        if (mode === 'ok') {
          return Promise.resolve(mockJson({
            answer: 'R. Deshmukh is the top scorer with 6 runs.',
            answerable: true,
            source: 'ai',
            evidenceIds: ['leading_scorer'],
            snapshot: { cycleId: 'demo-c1', innings: 1, asOfSeq: 1 },
          }));
        }
        if (mode === 'fallback') {
          return Promise.resolve(mockJson({
            answer: 'Factual match snapshot (AI temporarily unavailable): Leading run scorer is R. Deshmukh.',
            answerable: true,
            source: 'factual_fallback',
            evidenceIds: ['leading_scorer'],
            snapshot: { cycleId: 'demo-c1', innings: 1, asOfSeq: 1 },
          }));
        }
        if (mode === 'refuse') {
          return Promise.resolve(mockJson({
            answer: "I don't have enough recorded match data to answer that question.",
            answerable: false,
            source: 'ai',
            evidenceIds: [],
            snapshot: { cycleId: 'demo-c1', innings: 1, asOfSeq: 1 },
          }));
        }
        return Promise.resolve(mockJson({ error: 'AI service unavailable.' }, 503));
      }
      if (target.includes('/balls/recent')) return Promise.resolve(mockJson({ balls: [SAMPLE_BALL], latestSeq: 1 }));
      return Promise.resolve(mockJson({ match: SAMPLE_MATCH }));
    });

    renderAt('/ask');
    expect(await screen.findByText('Mumbai scored 164/6.')).toBeInTheDocument();
    // Ask the Match is directly discoverable in primary & bottom navigation
    expect(screen.getAllByRole('link', { name: /Ask the Match/i }).length).toBeGreaterThanOrEqual(2);

    // Suggested question -> grounded AI answer with distinct AI label
    await user.click(screen.getByRole('button', { name: /Who is the top scorer\?/i }));
    expect(await screen.findByText(/R. Deshmukh is the top scorer with 6 runs./i)).toBeInTheDocument();
    expect(screen.getByText(/Sources: leading_scorer/i)).toBeInTheDocument();
    expect(screen.getAllByText('AI').length).toBeGreaterThanOrEqual(2);

    // Factual fallback answer -> visibly labeled FACTUAL FALLBACK
    mode = 'fallback';
    const input = screen.getByLabelText(/Ask a question about the match/i);
    await user.type(input, 'Who leads the runs?');
    await user.click(screen.getByRole('button', { name: /^Ask$/i }));
    expect(await screen.findByText(/Factual fallback/i)).toBeInTheDocument();

    // Unsupported question -> honest refusal
    mode = 'refuse';
    await user.type(input, 'What is the weather?');
    await user.click(screen.getByRole('button', { name: /^Ask$/i }));
    expect(await screen.findByText(/don't have enough recorded match data/i)).toBeInTheDocument();

    // Provider outage -> error + draft preserved
    mode = 'err';
    await user.type(input, 'How many extras?');
    await user.click(screen.getByRole('button', { name: /^Ask$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/AI service unavailable/i);
    expect(input).toHaveValue('How many extras?');
  });
});

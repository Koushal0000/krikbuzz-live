import { useState } from 'react';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { askTheMatch } from '../../services/askService.js';

const QUICK_SUGGESTIONS = [
  'Who is the top scorer?',
  'What is the current run rate?',
  'Who has taken the most wickets?',
];

/**
 * Interactive Deep Ocean "Ask the Match" card on the Match Centre sidebar.
 * Grounded strictly in verified MongoDB match snapshots via POST /api/matches/:id/ask.
 */
export function AskTheMatchCard({ matchId = 'demo' }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState(null);
  const [error, setError] = useState('');
  const [isAsking, setIsAsking] = useState(false);

  const submitQuestion = async (rawQ) => {
    const q = (rawQ ?? question).trim();
    if (!q || isAsking) return;
    setQuestion(q);
    setIsAsking(true);
    setError('');
    setAnswer(null);

    try {
      const res = await askTheMatch({ matchId, question: q });
      setAnswer(res);
    } catch (err) {
      setError(err?.message || 'Unable to answer right now. Please try again.');
    } finally {
      setIsAsking(false);
    }
  };

  return (
    <section
      aria-labelledby="ask-heading"
      className="deep-ocean-surface relative overflow-hidden rounded-2xl p-5 text-white shadow-[0_18px_40px_-24px_rgba(16,28,48,0.55)]"
    >
      <div className="relative z-10">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/16 bg-white/10"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                <path
                  d="M12 2.5L14.3 9.7L21.5 12L14.3 14.3L12 21.5L9.7 14.3L2.5 12L9.7 9.7L12 2.5Z"
                  fill="#FF795C"
                />
                <circle cx="12" cy="12" r="2.2" fill="#142943" />
              </svg>
            </span>
            <div>
              <h2
                id="ask-heading"
                className="font-display text-lg font-extrabold leading-tight text-white"
              >
                Ask the Match
              </h2>
              <p className="text-[11px] font-medium text-[#DCE8FC]">
                Grounded in verified match stats
              </p>
            </div>
          </div>

          <Link
            to="/ask"
            aria-label="Open full Ask the Match page"
            className="shrink-0 rounded-full border border-white/24 bg-white/12 px-3 py-1 text-[10.5px] font-bold text-white hover:bg-white/22 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF795C] transition-colors"
          >
            Full view →
          </Link>
        </div>

        <div className="mt-3.5 flex flex-wrap gap-1.5">
          {QUICK_SUGGESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={isAsking}
              onClick={() => submitQuestion(q)}
              className="rounded-full border border-white/16 bg-white/8 px-3 py-1 text-[11px] font-medium text-[#EBF2FC] hover:bg-white/18 disabled:opacity-60 cursor-pointer transition-colors"
            >
              {q}
            </button>
          ))}
        </div>

        {(answer || error) && (
          <div
            role={error ? 'alert' : 'status'}
            className="mt-3 rounded-xl border border-white/16 bg-[#101C30]/80 p-3 text-xs leading-relaxed text-[#EBF2FC]"
          >
            {error ? (
              <p className="text-[#FFB5A4]">{error}</p>
            ) : (
              <>
                <p>{answer.answer}</p>
                {answer.snapshot && (
                  <p className="mt-1.5 text-[10px] font-medium text-[#96ACC7] tabular-nums">
                    Snapshot seq #{answer.snapshot.asOfSeq} · Innings {answer.snapshot.innings}
                  </p>
                )}
              </>
            )}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitQuestion();
          }}
          className="mt-3.5 flex items-center gap-2 rounded-xl border border-white/16 bg-[#101C30]/75 p-1.5 pl-3.5"
        >
          <input
            type="text"
            value={question}
            maxLength={300}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about scores, wickets, run rate…"
            aria-label="Ask the Match question"
            className="h-9 min-w-0 flex-1 bg-transparent text-xs text-white placeholder:text-[#96ACC7] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!question.trim() || isAsking}
            aria-label="Submit cricket question"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#3878F2] text-white hover:bg-[#2463DC] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            {isAsking ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </form>
      </div>
    </section>
  );
}

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpRight,
  HelpCircle,
  Loader2,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { useLiveMatch } from '../hooks/useLiveMatch.js';
import { askTheMatch, fetchInningsSummaries } from '../services/askService.js';

export function AskTheMatchPage() {
  useDocumentTitle('Ask the Match');
  const { match, latestInningsSummary } = useLiveMatch();

  const [question, setQuestion] = useState('');
  const [thread, setThread] = useState([]);
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState('');
  const [summaries, setSummaries] = useState([]);

  useEffect(() => {
    const controller = new AbortController();
    fetchInningsSummaries('demo', controller.signal)
      .then((res) => {
        if (!controller.signal.aborted && Array.isArray(res?.summaries)) {
          setSummaries(res.summaries);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!latestInningsSummary) return;
    setSummaries((prev) => {
      if (prev.some((s) => s.id === latestInningsSummary.id)) return prev;
      return [latestInningsSummary, ...prev].slice(0, 4);
    });
  }, [latestInningsSummary]);

  const suggestions = [
    'Who is the top scorer?',
    'What happened in the last over?',
    'What is the current run rate?',
    'Who has taken the most wickets?',
    ...(match?.innings === 2 ? ['How many runs are needed?'] : []),
  ];

  const handleAsk = async (rawQ) => {
    const q = (rawQ ?? question).trim();
    if (!q || isAsking) return;

    setIsAsking(true);
    setError('');

    try {
      const res = await askTheMatch({ matchId: 'demo', question: q });
      setThread((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${prev.length}`,
          question: q,
          answer: res.answer,
          answerable: res.answerable,
          source: res.source || null,
          evidenceIds: res.evidenceIds || [],
          snapshot: res.snapshot,
        },
      ]);
      setQuestion('');
    } catch (err) {
      // Preserve user's question text so they can retry cleanly
      setQuestion(q);
      setError(err?.message || 'Unable to get a verified answer right now. Please try again.');
    } finally {
      setIsAsking(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-140px)] bg-[#F0F4FA]">
      {/* Dark Broadcast Sub-Header */}
      <div className="bg-[#101C30] text-white">
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#C6D5EB] hover:text-white transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Match Centre</span>
          </Link>

          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#FF795C]">
                Match intelligence
              </p>
              <h1 className="mt-0.5 flex items-center gap-2 font-display text-2xl font-extrabold tracking-[-0.025em] sm:text-3xl">
                <Sparkles className="h-6 w-6 text-[#FF795C]" aria-hidden="true" />
                <span>Ask the Match</span>
              </h1>
              <p className="mt-1 text-xs text-[#B8C7DD] sm:text-sm">
                {match
                  ? `${match.battingTeam?.name} ${match.totalRuns}/${match.wickets} (${match.overs} ov) · Grounded exclusively in persisted match data.`
                  : 'Answers grounded exclusively in authoritative persisted match statistics.'}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-5xl px-4 py-7 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Main Q&A Card */}
          <div className="lg:col-span-8 space-y-5">
            <section className="overflow-hidden rounded-2xl border border-[#DCE4EF] bg-white">
              {/* Suggested Questions */}
              <div className="border-b border-[#EFF3F9] bg-[#F8FAFE] px-5 py-4">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#2463DC]">
                  Suggested questions
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {suggestions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={isAsking}
                      onClick={() => handleAsk(q)}
                      className="rounded-full border border-[#C7D9F6] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#142943] hover:border-[#2463DC] hover:bg-[#DCE8FC]/55 disabled:opacity-60 cursor-pointer transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>

              {/* Conversation Thread */}
              <div className="min-h-[260px] max-h-[500px] overflow-y-auto px-5 py-5 space-y-4">
                {thread.length === 0 && !isAsking ? (
                  <div className="py-10 text-center">
                    <Sparkles className="mx-auto h-9 w-9 text-[#B6C5DC]" aria-hidden="true" />
                    <p className="mt-3 font-display text-base font-bold text-[#142238]">
                      Ask anything about the recorded match
                    </p>
                    <p className="mx-auto mt-1 max-w-md text-xs text-[#52647D]">
                      Every answer is anchored to a single match snapshot and verified evidence IDs. Questions outside recorded data receive an honest refusal.
                    </p>
                  </div>
                ) : (
                  thread.map((item) => (
                    <div key={item.id} className="space-y-2.5">
                      <div className="flex justify-end">
                        <p className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#2463DC] px-4 py-2.5 text-sm font-medium text-white break-words">
                          {item.question}
                        </p>
                      </div>
                      <div className="flex justify-start">
                        <div
                          className={`max-w-[88%] rounded-2xl rounded-tl-sm border px-4 py-3 text-sm leading-relaxed ${
                            item.answerable
                              ? 'border-[#C7D9F6] bg-[#F5F9FF] text-[#142238]'
                              : 'border-[#DCE4EF] bg-[#F0F4FA] text-[#52647D]'
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            {!item.answerable && (
                              <HelpCircle
                                className="mt-0.5 h-4 w-4 shrink-0 text-[#52647D]"
                                aria-hidden="true"
                              />
                            )}
                            <p className="break-words">{item.answer}</p>
                          </div>
                          {item.snapshot && (
                            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-[#DCE4EF]/70 pt-1.5 text-[10.5px] font-medium text-[#52647D] tabular-nums">
                              {item.answerable && item.source === 'factual_fallback' && (
                                <span className="rounded bg-[#E4ECF6] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.06em] text-[#475B75]">
                                  Factual fallback
                                </span>
                              )}
                              {item.answerable && item.source === 'ai' && (
                                <span className="rounded bg-[#DCE8FC] px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.06em] text-[#1F5BD1]">
                                  AI
                                </span>
                              )}
                              <span>
                                Snapshot: {item.snapshot.cycleId} · Innings {item.snapshot.innings} · seq #{item.snapshot.asOfSeq}
                                {item.evidenceIds.length > 0 && ` · Sources: ${item.evidenceIds.join(', ')}`}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}

                {isAsking && (
                  <div className="flex items-center gap-2 text-xs font-medium text-[#2463DC]">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Checking authoritative match snapshot…</span>
                  </div>
                )}
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-[#D63B47]/25 bg-[#FDF1F2] px-5 py-2.5 text-xs font-medium text-[#A32732]"
                >
                  <span className="flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </span>
                  {question.trim() && (
                    <button
                      type="button"
                      onClick={() => handleAsk(question)}
                      className="inline-flex items-center gap-1 font-bold underline cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              )}

              {/* Question Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleAsk();
                }}
                className="flex items-center gap-2.5 border-t border-[#DCE4EF] bg-[#F8FAFE] p-4"
              >
                <label htmlFor="ask-page-input" className="sr-only">
                  Ask a question about the match
                </label>
                <input
                  id="ask-page-input"
                  type="text"
                  maxLength={300}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Ask about current score, top scorer, last over, extras…"
                  className="h-11 min-w-0 flex-1 rounded-xl border border-[#DCE4EF] bg-white px-4 text-sm text-[#142238] placeholder:text-[#7A8BA3] focus:border-[#2463DC] focus:outline-none focus:ring-2 focus:ring-[#2463DC]/30"
                />
                <button
                  type="submit"
                  disabled={!question.trim() || isAsking}
                  className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[#2463DC] px-4 text-sm font-bold text-white hover:bg-[#1A4EC0] disabled:cursor-not-allowed disabled:bg-[#9BB7EC] cursor-pointer transition-colors"
                >
                  {isAsking ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <>
                      <span className="hidden sm:inline">Ask</span>
                      <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                    </>
                  )}
                </button>
              </form>
            </section>
          </div>

          {/* Right Sidebar: Recent AI Innings Summaries */}
          <aside className="lg:col-span-4 space-y-5">
            <section className="rounded-2xl border border-[#DCE4EF] bg-white p-5">
              <div className="flex items-center justify-between gap-2 border-b border-[#EFF3F9] pb-3">
                <h2 className="font-display text-base font-extrabold text-[#142238]">
                  Innings summaries
                </h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#DCE8FC] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em] text-[#1F5BD1]">
                  <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                  <span>AI</span>
                </span>
              </div>

              {summaries.length === 0 ? (
                <p className="mt-4 text-xs leading-relaxed text-[#52647D]">
                  Three factual highlights are generated automatically after each completed first innings.
                </p>
              ) : (
                <div className="mt-4 space-y-4">
                  {summaries.slice(0, 2).map((s) => (
                    <div key={s.id} className="rounded-xl bg-[#F5F9FF] p-3.5">
                      <p className="font-display text-xs font-extrabold text-[#142238]">
                        {s.teamName} · {s.scoreDisplay}
                      </p>
                      <p className="text-[10.5px] font-medium text-[#52647D]">
                        Innings {s.innings} · {s.cycleId}
                      </p>
                      <ul className="mt-2 space-y-1.5 text-xs leading-snug text-[#3B516E]">
                        {s.highlights.map((h, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#2463DC]" aria-hidden="true" />
                            <span>{h}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </aside>
        </div>
      </div>
    </div>
  );
}

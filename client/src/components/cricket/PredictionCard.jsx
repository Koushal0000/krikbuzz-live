import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth.js';
import { usePredictions } from '../../hooks/usePredictions.js';

const BUCKET_OPTIONS = [
  { id: '0-5', label: '0–5', hint: 'Tight over' },
  { id: '6-10', label: '6–10', hint: 'Balanced' },
  { id: '11+', label: '11+', hint: 'Explosive' },
];

const BUCKET_STYLE = {
  idle:
    'border-[#C4D6F2] bg-white text-[#142238] hover:border-[#2463DC] hover:bg-[#F5F9FF] focus-visible:ring-[#2463DC]',
  selected:
    'border-[#2463DC] bg-[#2463DC] text-white shadow-[0_8px_18px_-10px_rgba(36,99,220,0.65)] focus-visible:ring-[#101C30]',
  locked:
    'border-[#C8D7F0] bg-white/75 text-[#52647D] cursor-not-allowed',
  submitted:
    'border-[#203B60] bg-[#203B60] text-white cursor-default',
  settledHit:
    'border-[#203B60] bg-[#142943] text-white',
};

/**
 * Interactive Arctic Blue & Coral over-prediction card shared by Match Centre
 * and the dedicated `/predictions` page.
 *
 * All eligibility, locking, and point scoring come strictly from the server.
 */
export function PredictionCard({ matchId = 'demo', showHistoryLink = true }) {
  const { isAuthenticated } = useAuth();
  const {
    window: win,
    currentPrediction,
    lockedPrediction,
    history,
    isLoading,
    isSubmitting,
    error,
    submitMessage,
    clearMessages,
    placePrediction,
  } = usePredictions(matchId);

  const [selectedBucket, setSelectedBucket] = useState(null);

  // Clear local selection when target over or cycle changes
  useEffect(() => {
    setSelectedBucket(null);
  }, [win?.cycleId, win?.eligibleInnings, win?.eligibleOver]);

  const isOpen = Boolean(win?.open && win?.eligibleOver);
  const alreadySubmittedForEligible = Boolean(
    currentPrediction &&
      win &&
      currentPrediction.innings === win.eligibleInnings &&
      currentPrediction.over === win.eligibleOver &&
      currentPrediction.cycleId === win.cycleId
  );

  // Show the most recently settled prediction subtly when available
  const latestSettled = history.find((p) => p.status === 'settled' || p.status === 'void');

  const canSelect = isAuthenticated && isOpen && !alreadySubmittedForEligible && !isSubmitting;
  const canConfirm = canSelect && Boolean(selectedBucket);

  const handleConfirm = async () => {
    if (!canConfirm) return;
    const res = await placePrediction(selectedBucket);
    if (res.ok) {
      setSelectedBucket(null);
    }
  };

  const statusPill = isLoading
    ? { label: 'Loading', cls: 'bg-white/75 text-[#52647D]' }
    : isOpen
    ? alreadySubmittedForEligible
      ? { label: 'Submitted', cls: 'bg-[#203B60] text-white' }
      : { label: 'Open', cls: 'bg-[#2463DC] text-white' }
    : { label: 'Locked', cls: 'bg-[#FFF4F1] text-[#8E321D] border border-[#FF795C]/45' };

  return (
    <section
      aria-labelledby="prediction-heading"
      className="rounded-2xl border border-[#C7D9F6] bg-[#DCE8FC] p-5 text-[#142238]"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#1F5BD1]">
            Over prediction
          </p>
          <h2
            id="prediction-heading"
            className="mt-1 font-display text-[21px] font-extrabold leading-tight tracking-[-0.025em] text-[#142238]"
          >
            Trust your cricket instinct.
          </h2>
        </div>
        <span
          className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em] ${statusPill.cls}`}
        >
          {!isOpen && !isLoading && <Lock className="h-2.5 w-2.5" aria-hidden="true" />}
          <span>{statusPill.label}</span>
        </span>
      </div>

      {/* Authoritative Target Over Line */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px] font-semibold text-[#203B60]">
        {isLoading ? (
          <span>Checking eligible over…</span>
        ) : isOpen ? (
          <span>
            Target: <strong className="text-[#142238]">Innings {win.eligibleInnings} · Over {win.eligibleOver}</strong>
          </span>
        ) : (
          <span>
            {win?.reason === 'FINAL_OVER_IN_PROGRESS'
              ? `Final over (Over ${win.lockedOver}) in progress`
              : 'Waiting for next eligible over'}
          </span>
        )}
        <span className="text-[11px] font-medium text-[#3B516E]">
          10 pts exact · 3 pts adjacent
        </span>
      </div>

      {/* Three Selectable Bucket Options */}
      <div
        role="group"
        aria-label="Prediction run buckets"
        className="mt-3.5 grid grid-cols-3 gap-2"
      >
        {BUCKET_OPTIONS.map((option) => {
          const isSubmittedPick =
            alreadySubmittedForEligible && currentPrediction.bucket === option.id;
          const isSelected = !alreadySubmittedForEligible && selectedBucket === option.id;

          const styleKey = isSubmittedPick
            ? 'submitted'
            : isSelected
            ? 'selected'
            : canSelect
            ? 'idle'
            : 'locked';

          const hintClass = isSubmittedPick || isSelected ? 'text-white/85' : 'text-[#52647D]';
          const numClass = isSubmittedPick || isSelected ? 'text-white' : 'text-[#142238]';

          return (
            <button
              key={option.id}
              type="button"
              disabled={!canSelect}
              aria-pressed={isSelected || isSubmittedPick}
              data-bucket={option.id}
              onClick={() => {
                clearMessages();
                setSelectedBucket(option.id);
              }}
              className={`flex min-h-[70px] flex-col items-center justify-center rounded-xl border px-2 py-2.5 text-center transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[#DCE8FC] ${
                canSelect ? 'cursor-pointer' : ''
              } ${BUCKET_STYLE[styleKey]}`}
            >
              <span className={`font-display text-xl font-extrabold leading-none tabular-nums ${numClass}`}>
                {option.label}
              </span>
              <span className={`mt-1 text-[10px] font-semibold uppercase tracking-[0.06em] ${hintClass}`}>
                {option.hint}
              </span>
            </button>
          );
        })}
      </div>

      {/* Submission Feedback / Active Pick Status */}
      {error && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-[#D63B47]/35 bg-[#FDF1F2] px-3 py-2 text-xs font-medium text-[#A32732]"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {submitMessage && !error && (
        <div
          role="status"
          className="mt-3 flex items-start gap-2 rounded-lg border border-[#2463DC]/30 bg-white px-3 py-2 text-xs font-medium text-[#142943]"
        >
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#2463DC]" aria-hidden="true" />
          <span>{submitMessage}</span>
        </div>
      )}

      {/* Primary Action / State Footer */}
      <div className="mt-3.5 border-t border-[#C4D6F2] pt-3">
        {!isAuthenticated ? (
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="text-[#3B516E]">Sign in to lock in your over call.</span>
            <Link
              to="/login"
              className="shrink-0 rounded-full bg-[#2463DC] px-3.5 py-1.5 font-bold text-white hover:bg-[#1A4EC0] transition-colors"
            >
              Sign in
            </Link>
          </div>
        ) : alreadySubmittedForEligible ? (
          <div className="flex items-center justify-between gap-2 text-xs text-[#203B60]">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Clock className="h-3.5 w-3.5 text-[#2463DC]" aria-hidden="true" />
              <span>
                Your pick: <strong>{currentPrediction.bucket}</strong> · Pending settlement
              </span>
            </span>
          </div>
        ) : isOpen ? (
          <button
            type="button"
            disabled={!canConfirm}
            onClick={handleConfirm}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-[#2463DC] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#1A4EC0] disabled:cursor-not-allowed disabled:bg-[#8FB0EC] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101C30] focus-visible:ring-offset-2 focus-visible:ring-offset-[#DCE8FC]"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Locking prediction…</span>
              </>
            ) : selectedBucket ? (
              <span>Confirm {selectedBucket} runs for Over {win.eligibleOver}</span>
            ) : (
              <span>Select a bucket to predict Over {win.eligibleOver}</span>
            )}
          </button>
        ) : (
          <div className="flex items-center gap-2 text-xs font-medium text-[#3B516E]">
            <Lock className="h-3.5 w-3.5 shrink-0 text-[#C9462B]" aria-hidden="true" />
            <span>
              {lockedPrediction
                ? `Over ${lockedPrediction.over} locked (${lockedPrediction.bucket}) — awaiting result.`
                : 'Locks once the first delivery of an over begins (incl. wides/no-balls).'}
            </span>
          </div>
        )}

        {/* Active Locked Over Call */}
        {isAuthenticated && lockedPrediction && lockedPrediction.status === 'pending' && isOpen && (
          <p className="mt-2.5 flex items-center gap-1.5 rounded-lg bg-white/75 px-2.5 py-1.5 text-[11.5px] font-medium text-[#203B60]">
            <Lock className="h-3 w-3 shrink-0 text-[#C9462B]" aria-hidden="true" />
            <span>
              Over {lockedPrediction.over} locked with <strong>{lockedPrediction.bucket}</strong> · settling on ball 6
            </span>
          </p>
        )}

        {/* Latest Settled / Voided Result Summary */}
        {isAuthenticated && latestSettled && (
          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-2 text-[11.5px]">
            <span className="flex min-w-0 items-center gap-1.5 text-[#3B516E]">
              {latestSettled.status === 'void' ? (
                <XCircle className="h-3.5 w-3.5 shrink-0 text-[#52647D]" aria-hidden="true" />
              ) : latestSettled.pointsAwarded === 10 ? (
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#2463DC]" aria-hidden="true" />
              ) : latestSettled.pointsAwarded === 3 ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#203B60]" aria-hidden="true" />
              ) : (
                <XCircle className="h-3.5 w-3.5 shrink-0 text-[#C9462B]" aria-hidden="true" />
              )}
              <span className="truncate">
                Inns {latestSettled.innings} · Ov {latestSettled.over}:{' '}
                {latestSettled.status === 'void' ? (
                  <strong>Void (incomplete over)</strong>
                ) : (
                  <>
                    picked <strong>{latestSettled.bucket}</strong>, actual{' '}
                    <strong>{latestSettled.actualRuns}</strong> ({latestSettled.actualBucket})
                  </>
                )}
              </span>
            </span>
            <span
              className={`shrink-0 font-display text-xs font-extrabold tabular-nums ${
                latestSettled.pointsAwarded === 10
                  ? 'text-[#1F5BD1]'
                  : latestSettled.pointsAwarded === 3
                  ? 'text-[#203B60]'
                  : 'text-[#52647D]'
              }`}
            >
              +{latestSettled.pointsAwarded} pts
            </span>
          </div>
        )}

        {showHistoryLink && (
          <div className="mt-2.5 text-right">
            <Link
              to="/predictions"
              className="text-[11.5px] font-bold text-[#1F5BD1] hover:text-[#101C30] transition-colors"
            >
              View prediction history →
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}

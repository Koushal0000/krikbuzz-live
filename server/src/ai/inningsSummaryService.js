import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { getTeamConfig } from '../cricket/cricketConstants.js';
import { formatOvers, getLeadingWicketTaker, getTopScorer } from '../cricket/statistics.js';
import { InningsSummary } from '../models/InningsSummary.js';
import { Match } from '../models/Match.js';
import { matchEventBus } from '../services/matchEventBus.js';
import { generateStructuredJSON } from './aiProvider.js';

const summarySchema = z
  .object({
    highlights: z.array(z.string().trim().min(8).max(160)).length(3),
  })
  .strict();

const GEMINI_SUMMARY_SCHEMA = {
  type: 'OBJECT',
  required: ['highlights'],
  properties: {
    highlights: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
};

const SUMMARY_SYSTEM_PROMPT = `You are a concise cricket analyst for Krikbuzz Live.
Given authoritative completed-innings facts in JSON, return EXACTLY 3 concise, factual highlight bullet strings (max 140 chars each).
NEVER invent shot directions, weather, crowd reactions, or facts not present in the JSON.
Return JSON: { "highlights": [string, string, string] }.`;

/**
 * Generates and persists an idempotent 3-highlight AI innings summary
 * asynchronously (never blocks innings transitions or ball delivery).
 */
export async function generateInningsSummary({
  matchId,
  cycleId,
  innings,
  summaryData = null,
}) {
  const existing = await InningsSummary.findOne({ matchId, cycleId, innings }).lean();
  if (existing) {
    return { summary: existing, created: false };
  }

  let source = summaryData;
  if (!source) {
    const matchDoc = await Match.findOne({ matchId }).lean();
    if (matchDoc?.firstInningsSummary && matchDoc.cycleId === cycleId && innings === 1) {
      source = matchDoc.firstInningsSummary;
    }
  }
  if (!source) {
    return { summary: null, created: false };
  }

  const team = getTeamConfig(source.teamId);
  const topBatter = getTopScorer(source.battingStats || []);
  const topBowler = getLeadingWicketTaker(source.bowlingStats || []);
  const highestOver = (source.overHistory || []).reduce(
    (best, o) => (!best || o.runs > best.runs ? o : best),
    null
  );
  const scoreDisplay = `${source.totalRuns}/${source.wickets} (${formatOvers(source.legalBalls)} ov)`;

  const facts = {
    team: team.name,
    innings,
    score: scoreDisplay,
    extras: source.extras?.total || 0,
    topScorer: topBatter ? `${topBatter.name}: ${topBatter.runs} (${topBatter.balls})` : null,
    bestBowler: topBowler ? `${topBowler.name}: ${topBowler.wickets}/${topBowler.runsConceded}` : null,
    highestOver: highestOver ? `Over ${highestOver.overNumber}: ${highestOver.runs} runs` : null,
  };

  const result = await generateStructuredJSON({
    channel: 'commentary',
    systemPrompt: SUMMARY_SYSTEM_PROMPT,
    userPrompt: JSON.stringify(facts),
    responseSchema: GEMINI_SUMMARY_SCHEMA,
    temperature: 0.2,
    maxOutputTokens: 260,
    timeoutMs: getEnv().AI_COMMENTARY_TIMEOUT_MS,
  });

  const cleaned = String(result.rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();
  const parsed = summarySchema.safeParse(JSON.parse(cleaned));
  if (!parsed.success) {
    return { summary: null, created: false, errorCode: 'INVALID_SUMMARY_SCHEMA' };
  }

  try {
    const doc = await InningsSummary.create({
      matchId,
      cycleId,
      innings,
      teamName: team.name,
      scoreDisplay,
      highlights: parsed.data.highlights,
      provider: result.provider,
      model: result.model,
      source: 'ai',
      generatedAt: new Date(),
    });

    const payload = {
      id: String(doc._id),
      matchId: doc.matchId,
      cycleId: doc.cycleId,
      innings: doc.innings,
      teamName: doc.teamName,
      scoreDisplay: doc.scoreDisplay,
      highlights: doc.highlights,
      source: 'ai',
      generatedAt: doc.generatedAt.toISOString(),
    };

    matchEventBus.publishRealtime(matchId, {
      type: 'innings_summary',
      matchId,
      summary: payload,
    });

    return { summary: payload, created: true };
  } catch (err) {
    if (err?.code === 11000) {
      const dupe = await InningsSummary.findOne({ matchId, cycleId, innings }).lean();
      return { summary: dupe, created: false };
    }
    throw err;
  }
}

export async function getRecentInningsSummaries(matchId, limit = 4) {
  const docs = await InningsSummary.find({ matchId })
    .sort({ generatedAt: -1 })
    .limit(limit)
    .lean();
  return docs.map((d) => ({
    id: String(d._id),
    matchId: d.matchId,
    cycleId: d.cycleId,
    innings: d.innings,
    teamName: d.teamName,
    scoreDisplay: d.scoreDisplay,
    highlights: d.highlights,
    source: d.source,
    generatedAt: new Date(d.generatedAt).toISOString(),
  }));
}

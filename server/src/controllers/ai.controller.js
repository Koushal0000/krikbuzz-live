import { z } from 'zod';
import { askMatchQuestion } from '../ai/askMatchService.js';
import { getRecentInningsSummaries } from '../ai/inningsSummaryService.js';
import { AppError } from '../utils/errors.js';

const MATCH_ID_REGEX = /^[a-zA-Z0-9_-]{1,40}$/;

export const askQuestionSchema = z
  .object({
    question: z
      .string({ required_error: 'Question is required.' })
      .trim()
      .min(2, 'Please enter a cricket question.')
      .max(300, 'Question cannot exceed 300 characters.'),
  })
  .strict();

function validateMatchIdParam(rawId) {
  const matchId = typeof rawId === 'string' ? rawId.trim() : '';
  if (!MATCH_ID_REGEX.test(matchId)) {
    throw new AppError('Invalid match identifier.', 400, 'INVALID_MATCH_ID');
  }
  return matchId;
}

let activeCommentaryWorker = null;

export function registerCommentaryWorker(worker) {
  activeCommentaryWorker = worker;
}

export async function postAskMatch(req, res) {
  const matchId = validateMatchIdParam(req.params.id);
  const { question } = req.body;

  const result = await askMatchQuestion({ matchId, question });
  res.status(200).json(result);
}

export async function listInningsSummaries(req, res) {
  const matchId = validateMatchIdParam(req.params.id);
  const summaries = await getRecentInningsSummaries(matchId, 4);
  res.status(200).json({ matchId, summaries });
}

export async function getCommentaryDiagnostics(req, res) {
  const matchId = validateMatchIdParam(req.params.id);
  if (!activeCommentaryWorker || activeCommentaryWorker.matchId !== matchId) {
    res.status(200).json({
      matchId,
      enabled: false,
      message: 'Commentary worker is not running for this match.',
    });
    return;
  }
  const diagnostics = await activeCommentaryWorker.getDiagnostics();
  res.status(200).json(diagnostics);
}

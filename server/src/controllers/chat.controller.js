import { getChatHistory, submitChatMessage } from '../services/chat.service.js';
import { AppError } from '../utils/errors.js';
import {
  chatHistoryQuerySchema,
  DEFAULT_CHAT_PAGE_LIMIT,
} from '../validators/chat.validators.js';

const MATCH_ID_REGEX = /^[a-zA-Z0-9_-]{1,40}$/;

function validateMatchIdParam(rawId) {
  const matchId = typeof rawId === 'string' ? rawId.trim() : '';
  if (!MATCH_ID_REGEX.test(matchId)) {
    throw new AppError('Invalid match identifier.', 400, 'INVALID_MATCH_ID');
  }
  return matchId;
}

export async function postChatMessage(req, res) {
  const matchId = validateMatchIdParam(req.params.id);
  const { text } = req.body;

  try {
    const result = await submitChatMessage({
      userId: req.user.id,
      userName: req.user.name,
      matchId,
      text,
    });
    res.status(201).json(result);
  } catch (err) {
    if (err?.code === 'CHAT_RATE_LIMITED' && err.retryAfterSeconds) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
    }
    throw err;
  }
}

export async function listChatMessages(req, res) {
  const matchId = validateMatchIdParam(req.params.id);
  const parsed = chatHistoryQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    throw new AppError(
      parsed.error.issues[0]?.message || 'Invalid chat history query parameters.',
      400,
      'VALIDATION_ERROR'
    );
  }

  const data = await getChatHistory({
    matchId,
    limit: parsed.data.limit ?? DEFAULT_CHAT_PAGE_LIMIT,
    before: parsed.data.before ?? null,
    after: parsed.data.after ?? null,
  });

  res.status(200).json(data);
}

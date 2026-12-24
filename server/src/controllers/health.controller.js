/**
 * Liveness health check required by the competition contract.
 */
export function getHealth(_req, res) {
  res.status(200).json({ status: 'ok' });
}

import { useContext } from 'react';
import { LiveMatchContext } from '../context/liveMatchContextObject.js';

export function useLiveMatch() {
  const ctx = useContext(LiveMatchContext);
  if (!ctx) {
    throw new Error('useLiveMatch must be used inside a LiveMatchProvider.');
  }
  return ctx;
}

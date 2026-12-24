import { useEffect } from 'react';

export function useDocumentTitle(title) {
  useEffect(() => {
    document.title = title
      ? `${title} — Krikbuzz Live`
      : 'Krikbuzz Live — Every ball. Every moment.';
  }, [title]);
}

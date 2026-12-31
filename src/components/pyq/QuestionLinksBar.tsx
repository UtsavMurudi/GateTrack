import React from 'react';
import type { PyqQuestionLink } from '@shared/types';
import { ExternalLink } from 'lucide-react';

function safeExternalUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export const QuestionLinksBar: React.FC<{ links?: PyqQuestionLink[] }> = ({ links }) => {
  if (!links || links.length === 0) return null;
  const safeLinks = links
    .map((l) => ({ ...l, safeUrl: safeExternalUrl(l.url) }))
    .filter((l): l is PyqQuestionLink & { safeUrl: string } => Boolean(l.safeUrl));
  if (safeLinks.length === 0) return null;

  return (
    <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
      {safeLinks.map((link, idx) => (
        <a
          key={`${link.kind}-${idx}-${link.safeUrl}`}
          href={link.safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={`badge ${
            link.kind === 'answer'
              ? 'badge-olive'
              : link.kind === 'gateoverflow'
                ? 'badge-cobalt'
                : 'badge-neutral'
          }`}
          style={{
            textDecoration: 'none',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '4px',
            fontSize: '10.5px',
          }}
        >
          {link.label}
          <ExternalLink size={10} />
        </a>
      ))}
    </div>
  );
};

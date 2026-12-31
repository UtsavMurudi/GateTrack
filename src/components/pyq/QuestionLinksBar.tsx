import React from 'react';
import type { PyqQuestionLink } from '@shared/types';
import { sanitizeHttpUrl } from '@shared/services/pyqShared';
import { ExternalLink } from 'lucide-react';

export const QuestionLinksBar: React.FC<{ links?: PyqQuestionLink[] }> = ({ links }) => {
  if (!links || links.length === 0) return null;
  const safeLinks = links
    .map((l) => ({ ...l, safeUrl: sanitizeHttpUrl(l.url) }))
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
          title={
            link.kind === 'answer'
              ? 'Jump directly to the answer on gateoverflow.in'
              : link.kind === 'gateoverflow'
                ? "Open this question's discussion thread on gateoverflow.in"
                : 'External link embedded in the original PDF (often a topic page)'
          }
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
            fontSize: '11px',
          }}
        >
          {link.label}
          <ExternalLink size={10} />
        </a>
      ))}
    </div>
  );
};

import React from 'react';
import type { PyqQuestionLink } from '@shared/types';
import { sanitizeHttpUrl } from '@shared/services/pyqShared';
import { ExternalLink } from 'lucide-react';
import { InfoTip } from '../ui';

export const QuestionLinksBar: React.FC<{ links?: PyqQuestionLink[] }> = ({ links }) => {
  if (!links || links.length === 0) return null;
  const safeLinks = links
    .map((l) => ({ ...l, safeUrl: sanitizeHttpUrl(l.url) }))
    .filter((l): l is PyqQuestionLink & { safeUrl: string } => Boolean(l.safeUrl));
  if (safeLinks.length === 0) return null;

  return (
    <div className="flex-row gap-2 flex-wrap" style={{ alignItems: 'center' }}>
      {safeLinks.map((link, idx) => {
        const anchor = (
          <a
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
              fontSize: '11px',
            }}
          >
            {link.label}
            <ExternalLink size={10} />
          </a>
        );
        if (link.kind !== 'answer' && link.kind !== 'gateoverflow') {
          return (
            <span
              key={`${link.kind}-${idx}-${link.safeUrl}`}
              className="flex-row gap-1"
              style={{ alignItems: 'center' }}
            >
              {anchor}
              <InfoTip
                align="end"
                label="About Reference link"
                text="External link embedded in the original PDF (often a GATE Overflow topic page)."
              />
            </span>
          );
        }
        return <React.Fragment key={`${link.kind}-${idx}-${link.safeUrl}`}>{anchor}</React.Fragment>;
      })}
    </div>
  );
};

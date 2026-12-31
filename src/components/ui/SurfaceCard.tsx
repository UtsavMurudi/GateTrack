import React from 'react';
import { StatusDot, type StatusTone } from './StatusDot';

export interface SurfaceCardProps {
  code?: string;
  title?: React.ReactNode;
  titleBadge?: React.ReactNode;
  status?: StatusTone;
  statusColor?: string;
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

export const SurfaceCard: React.FC<SurfaceCardProps> = ({
  code,
  title,
  titleBadge,
  status,
  statusColor,
  headerRight,
  footer,
  className = '',
  children,
}) => {
  const showHeader = Boolean(code || title || titleBadge || status || statusColor || headerRight);
  return (
    <section className={`surface-card ${className}`}>
      {showHeader && (
        <header className="surface-card-header">
          <div className="surface-card-header-left">
            {(code || status || statusColor) && (
              <div className="flex-row gap-2">
                {(status || statusColor) && (
                  <StatusDot color={status ?? 'cobalt'} customColor={statusColor} />
                )}
                {code && <span className="surface-card-code">{code}</span>}
              </div>
            )}
            {(title || titleBadge) && (
              <div className="flex-row gap-2 flex-wrap">
                {title && <h2 className="surface-card-title">{title}</h2>}
                {titleBadge}
              </div>
            )}
          </div>
          {headerRight && <div className="surface-card-header-right">{headerRight}</div>}
        </header>
      )}
      <div className="surface-card-body">{children}</div>
      {footer && <footer className="surface-card-footer">{footer}</footer>}
    </section>
  );
};

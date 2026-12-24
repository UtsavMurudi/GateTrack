import React, { useId } from 'react';
import { Info } from 'lucide-react';

export interface InfoTipProps {
  text: string;
  label?: string;
  align?: 'center' | 'start' | 'end';
  placement?: 'above' | 'below';
  className?: string;
}

export const InfoTip: React.FC<InfoTipProps> = ({
  text,
  label = 'More info',
  align = 'center',
  placement = 'above',
  className = '',
}) => {
  const tipId = useId();
  return (
    <span className={`info-tip info-tip-${align} info-tip-${placement} ${className}`.trim()}>
      <button
        type="button"
        className="info-tip-trigger"
        aria-label={label}
        aria-describedby={tipId}
      >
        <Info size={12} aria-hidden="true" />
      </button>
      <span id={tipId} role="tooltip" className="info-tip-bubble">
        {text}
      </span>
    </span>
  );
};

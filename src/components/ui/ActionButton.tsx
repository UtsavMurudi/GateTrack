import React from 'react';
import { StatusDot, type StatusTone } from './StatusDot';

export type ActionButtonVariant = 'default' | 'primary' | 'danger' | 'ghost';
export type ActionButtonSize = 'sm' | 'md' | 'lg';

export interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ActionButtonVariant;
  status?: StatusTone;
  size?: ActionButtonSize;
  active?: boolean;
  nav?: boolean;
  className?: string;
}

export const ActionButton: React.FC<ActionButtonProps> = ({
  variant = 'default',
  status,
  size = 'md',
  active = false,
  nav = false,
  type = 'button',
  className = '',
  children,
  ...rest
}) => {
  const classes = [
    'action-btn',
    `action-btn-${variant}`,
    nav ? 'action-btn-nav' : `action-btn-${size}`,
    active ? 'active' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <button type={type} className={classes} {...rest}>
      {nav ? (
        <>
          <span>{children}</span>
          {status && <StatusDot color={status} />}
        </>
      ) : (
        <>
          {status && variant !== 'primary' && <StatusDot color={status} />}
          {children}
        </>
      )}
    </button>
  );
};

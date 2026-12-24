import React from 'react';

export type PanelPadding = 'flush' | 'sm' | 'md' | 'lg';

export interface PanelFrameProps extends React.HTMLAttributes<HTMLDivElement> {
  padding?: PanelPadding;
  className?: string;
  children: React.ReactNode;
}

export const PanelFrame: React.FC<PanelFrameProps> = ({
  padding = 'md',
  className = '',
  children,
  ...rest
}) => {
  return (
    <div
      className={`panel-frame panel-${padding} ${className}`.trim()}
      {...rest}
    >
      {children}
    </div>
  );
};

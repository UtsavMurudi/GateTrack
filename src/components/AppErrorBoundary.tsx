import React from 'react';
import { IS_DEMO_MODE } from '@/demo/isDemoMode';
import { writeStringPref } from '@/utils/theme';

interface AppErrorBoundaryState {
  error: Error | null;
}

export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error): void {
    console.error('[GCC] Uncaught render error:', error);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleResetDemoAndReload = (): void => {
    writeStringPref('gcc-demo-db:v1', '');
    writeStringPref('gcc-demo-tour-seen-v1', '');
    writeStringPref('gcc-snapshot:bootstrap', '');
    window.location.reload();
  };

  render(): React.ReactNode {
    if (!this.state.error) {
      return this.props.children;
    }
    return (
      <main
        role="alert"
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          background: 'var(--bg-canvas, #090909)',
          color: 'var(--text-primary, #ffffff)',
          fontFamily: "var(--font-mono, 'JetBrains Mono', ui-monospace, Consolas, monospace)",
        }}
      >
        <div
          style={{
            width: 'min(520px, 100%)',
            border: '1px solid var(--surface-line, #536477)',
            borderRadius: '14px',
            background: 'var(--bg-container, #111111)',
            padding: '20px 22px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <div style={{ fontSize: '11px', letterSpacing: '0.08em', color: '#ffe066' }}>
            {IS_DEMO_MODE ? 'DEMO RECOVERY' : 'APPLICATION ERROR'}
          </div>
          <h1 style={{ margin: 0, fontSize: '18px', fontWeight: 700 }}>
            Something interrupted loading
          </h1>
          <p style={{ margin: 0, fontSize: '12.5px', lineHeight: 1.55, color: 'var(--text-secondary, #a3a3a3)' }}>
            {this.state.error.message || 'An unexpected error occurred while rendering the workspace.'}
          </p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', paddingTop: '4px' }}>
            <button
              type="button"
              onClick={this.handleReload}
              style={{
                padding: '7px 14px',
                borderRadius: '999px',
                border: '1px solid #a2c8fa',
                background: '#21569f',
                color: '#ffffff',
                font: 'inherit',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Reload Page
            </button>
            {IS_DEMO_MODE && (
              <button
                type="button"
                onClick={this.handleResetDemoAndReload}
                style={{
                  padding: '7px 14px',
                  borderRadius: '999px',
                  border: '1px solid var(--surface-line, #536477)',
                  background: 'transparent',
                  color: 'var(--text-primary, #ffffff)',
                  font: 'inherit',
                  fontSize: '12px',
                  cursor: 'pointer',
                }}
              >
                Reset Demo Data &amp; Reload
              </button>
            )}
          </div>
        </div>
      </main>
    );
  }
}

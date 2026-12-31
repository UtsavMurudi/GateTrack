import React from 'react';
import type { ConnectionStatus } from '@/utils/api';
import { ActionButton, PanelFrame, StatusDot } from '@/components/ui';
import { Menu, PanelLeftClose, PanelLeftOpen, Share2 } from 'lucide-react';

export interface NavItemConfig<K extends string = string> {
  key: K;
  label: string;
  shortLabel: string;
  channel: string;
  icon: React.ReactNode;
}

export interface AppSidebarProps<K extends string> {
  navItems: Array<NavItemConfig<K>>;
  studyNavKeys: K[];
  insightsNavKeys: K[];
  activeTab: K;
  railOpen: boolean;
  railCollapsed: boolean;
  daysLeft: number;
  examDateText: string;
  phaseText: string;
  overallPct: number;
  calibrationSegments: number;
  connection: ConnectionStatus;
  isDemo: boolean;
  onSelectTab: (tab: K) => void;
  onSetRailOpen: (open: boolean) => void;
  onToggleRailCollapsed: () => void;
  onShareApp?: () => void;
}

export function AppSidebar<K extends string>({
  navItems,
  studyNavKeys,
  insightsNavKeys,
  activeTab,
  railOpen,
  railCollapsed,
  daysLeft,
  examDateText,
  phaseText,
  overallPct,
  calibrationSegments,
  connection,
  isDemo,
  onSelectTab,
  onSetRailOpen,
  onToggleRailCollapsed,
  onShareApp,
}: AppSidebarProps<K>) {
  const connTone = connection === 'online' ? 'olive' : connection === 'offline' ? 'amber' : 'cobalt';
  const connLabel = connection === 'online' ? 'Online' : connection === 'offline' ? 'Offline' : 'Link…';
  const settingsItem = navItems.find((n) => n.key === 'settings')!;

  return (
    <>
      <div
        className={`side-rail-backdrop ${railOpen ? 'open' : ''}`}
        role="button"
        tabIndex={railOpen ? 0 : -1}
        aria-label="Close navigation menu"
        onClick={() => onSetRailOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSetRailOpen(false);
          }
        }}
      />

      <aside
        className={`side-rail ${railOpen ? 'open' : ''} ${railCollapsed ? 'collapsed' : ''}`}
        aria-label="Primary Navigation"
      >
        <div className="side-rail-top">
          <div className="rail-brand-row">
            {!railCollapsed && (
              <span
                className="rail-brand-title"
                style={{
                  fontFamily: 'var(--font-mono)',
                  textTransform: 'uppercase',
                  letterSpacing: '0.02em',
                }}
              >
                GATE Command
              </span>
            )}
            <ActionButton
              size="sm"
              variant="ghost"
              aria-label={railCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              onClick={onToggleRailCollapsed}
            >
              {railCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </ActionButton>
          </div>

          {!railCollapsed && (
            <div data-tour="rail-countdown">
              <PanelFrame padding="sm" className="flex-between">
                <div>
                  <span
                    className="countdown-pill"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: '4px 12px',
                      fontSize: '16px',
                      fontWeight: 700,
                      lineHeight: 1.1,
                    }}
                  >
                    {daysLeft}
                  </span>
                  <div
                    className="text-dim"
                    style={{
                      fontFamily: 'var(--font-mono)',
                      fontSize: '10px',
                      fontWeight: 600,
                      letterSpacing: '0.08em',
                      marginTop: '6px',
                    }}
                  >
                    DAYS LEFT
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div className="tabular-nums text-body" style={{ fontSize: '11.5px', fontWeight: 600 }}>
                    {examDateText}
                  </div>
                  <div className="text-olive" style={{ fontSize: '10px', fontWeight: 500, marginTop: '3px' }}>
                    {phaseText}
                  </div>
                </div>
              </PanelFrame>
            </div>
          )}

          <div className="flex-col gap-3" data-tour="rail-nav">
            <div>
              {!railCollapsed && <div className="section-label rail-nav-label">Study</div>}
              <nav className="rail-nav" aria-label="Study views">
                {studyNavKeys.map((navKey) => {
                  const item = navItems.find((n) => n.key === navKey)!;
                  const isActive = item.key === activeTab;
                  return (
                    <ActionButton
                      key={item.key}
                      data-nav-key={item.key}
                      nav
                      active={isActive}
                      status={isActive ? 'cobalt' : undefined}
                      title={item.label}
                      aria-label={item.label}
                      onClick={() => {
                        onSelectTab(item.key);
                        onSetRailOpen(false);
                      }}
                      style={railCollapsed ? { justifyContent: 'center', padding: '0 8px' } : undefined}
                    >
                      <span className="flex-row gap-2" style={railCollapsed ? { justifyContent: 'center' } : undefined}>
                        {item.icon}
                        {!railCollapsed && <span>{item.label}</span>}
                      </span>
                    </ActionButton>
                  );
                })}
              </nav>
            </div>

            <div>
              {!railCollapsed && <div className="section-label rail-nav-label">Insights</div>}
              <nav className="rail-nav" aria-label="Insights views">
                {insightsNavKeys.map((navKey) => {
                  const item = navItems.find((n) => n.key === navKey)!;
                  const isActive = activeTab === 'reports' || activeTab === 'ticktick';
                  return (
                    <ActionButton
                      key={item.key}
                      data-nav-key={item.key}
                      nav
                      active={isActive}
                      status={isActive ? 'cobalt' : undefined}
                      title="Reports & Effort (Stopwatch + TickTick)"
                      aria-label={item.label}
                      onClick={() => {
                        onSelectTab(item.key);
                        onSetRailOpen(false);
                      }}
                      style={railCollapsed ? { justifyContent: 'center', padding: '0 8px' } : undefined}
                    >
                      <span className="flex-row gap-2" style={railCollapsed ? { justifyContent: 'center' } : undefined}>
                        {item.icon}
                        {!railCollapsed && <span>{item.label}</span>}
                      </span>
                    </ActionButton>
                  );
                })}
              </nav>
            </div>
          </div>
        </div>

        <div className="flex-col gap-3">
          <nav className="rail-nav" aria-label="Workspace settings">
            <ActionButton
              key={settingsItem.key}
              data-nav-key={settingsItem.key}
              nav
              active={activeTab === 'settings'}
              status={activeTab === 'settings' ? 'cobalt' : undefined}
              title={settingsItem.label}
              aria-label={settingsItem.label}
              onClick={() => {
                onSelectTab(settingsItem.key);
                onSetRailOpen(false);
              }}
              style={railCollapsed ? { justifyContent: 'center', padding: '0 8px' } : undefined}
            >
              <span className="flex-row gap-2" style={railCollapsed ? { justifyContent: 'center' } : undefined}>
                {settingsItem.icon}
                {!railCollapsed && <span>{settingsItem.label}</span>}
              </span>
            </ActionButton>
          </nav>

          {!railCollapsed && (
            <div className="rail-meta">
              <div className="flex-between section-label" style={{ fontSize: '11px' }}>
                <span>Overall</span>
                <span>{`${Math.round(overallPct)}%`}</span>
              </div>
              <div className="ui-seg-bar" aria-hidden="true">
                {Array.from({ length: 5 }).map((_, idx) => (
                  <div
                    key={idx}
                    className={`ui-seg ${idx < calibrationSegments ? 'ui-seg-on' : ''}`}
                  />
                ))}
              </div>
              <div className="text-dim" style={{ fontSize: '11px' }}>
                Whole-block adaptive scheduler
              </div>
              <div className="flex-row gap-2 flex-wrap" style={{ marginTop: '4px', alignItems: 'center' }}>
                <span className="badge badge-neutral">
                  <StatusDot color={connTone} pulse={connection === 'offline'} />
                  {connLabel}
                </span>
                {isDemo && (
                  <span className="badge badge-amber">
                    <StatusDot color="amber" />
                    Demo Workspace
                  </span>
                )}
                {onShareApp && (
                  <button
                    type="button"
                    className="badge badge-neutral"
                    onClick={onShareApp}
                    aria-label="Share GateTrack link"
                    title="Share gatetrack.pages.dev"
                    style={{ cursor: 'pointer', gap: '4px' }}
                  >
                    <Share2 size={11} aria-hidden="true" />
                    Share
                  </button>
                )}
              </div>
              <nav
                aria-label="Free GATE prep tools"
                className="flex-row gap-2 flex-wrap text-dim"
                style={{ fontSize: '10.5px', marginTop: '4px' }}
              >
                <a href="/gate-cs-syllabus/" className="text-dim" style={{ textDecoration: 'underline' }}>Syllabus</a>
                <a href="/gate-cs-weightage/" className="text-dim" style={{ textDecoration: 'underline' }}>Weightage</a>
                <a href="/gate-countdown/" className="text-dim" style={{ textDecoration: 'underline' }}>Countdown</a>
                <a href="/fsrs-calculator/" className="text-dim" style={{ textDecoration: 'underline' }}>FSRS</a>
              </nav>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}

export interface AppMobileBottomNavProps<K extends string> {
  navItems: Array<NavItemConfig<K>>;
  mobileNavKeys: K[];
  activeTab: K;
  railOpen: boolean;
  onSelectTab: (tab: K) => void;
  onToggleRailOpen: () => void;
}

export function AppMobileBottomNav<K extends string>({
  navItems,
  mobileNavKeys,
  activeTab,
  railOpen,
  onSelectTab,
  onToggleRailOpen,
}: AppMobileBottomNavProps<K>) {
  return (
    <nav className="mobile-bottom-nav" aria-label="Quick navigation">
      {mobileNavKeys.map((key) => {
        const item = navItems.find((n) => n.key === key)!;
        return (
          <button
            key={key}
            type="button"
            className={`mobile-bottom-btn ${activeTab === key ? 'active' : ''}`}
            aria-current={activeTab === key ? 'page' : undefined}
            onClick={() => onSelectTab(key)}
          >
            {item.icon}
            <span>{item.shortLabel}</span>
          </button>
        );
      })}
      <button
        type="button"
        className={`mobile-bottom-btn ${railOpen ? 'active' : ''}`}
        aria-expanded={railOpen}
        onClick={onToggleRailOpen}
      >
        <Menu size={15} aria-hidden="true" />
        <span>More</span>
      </button>
    </nav>
  );
}

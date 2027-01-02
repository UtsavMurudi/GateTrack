import React, { useMemo, useState } from 'react';
import type { Subject } from '@shared/types';
import {
  buildAccuracyRadarData,
  type RadarAxisDatum,
  type RadarMetric,
  type RadarTestItem,
} from '@/utils/testRadar';

export interface AccuracyRadarChartProps {
  items: RadarTestItem[];
  subjects?: Pick<Subject, 'id' | 'code' | 'name' | 'chapters'>[];
  onSelectAxis?: (axis: RadarAxisDatum) => void;
}

const SVG_W = 540;
const SVG_H = 380;
const CX = SVG_W / 2;
const CY = SVG_H / 2 + 4;
const RADIUS = 128;
const LABEL_OFFSET = 22;

function axisAngleRad(index: number, count: number): number {
  return -Math.PI / 2 + (index * 2 * Math.PI) / count;
}

function polarPoint(angleRad: number, r: number): { x: number; y: number } {
  return {
    x: CX + r * Math.cos(angleRad),
    y: CY + r * Math.sin(angleRad),
  };
}

function polygonPoints(points: Array<{ x: number; y: number }>): string {
  return points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
}

function labelAnchor(angleRad: number): 'start' | 'middle' | 'end' {
  const cos = Math.cos(angleRad);
  if (Math.abs(cos) < 0.22) return 'middle';
  return cos > 0 ? 'start' : 'end';
}

function formatMetricReadout(axis: RadarAxisDatum, metric: RadarMetric): string {
  const unit = metric === 'marks' ? 'M' : ' Q';
  const head = `${axis.correct}/${axis.total}${unit} (${axis.accuracyPct}%)`;
  const extras: string[] = [];
  if (axis.wrongCount > 0) extras.push(`${axis.wrongCount} wrong`);
  if (axis.skippedCount > 0) extras.push(`${axis.skippedCount} skipped`);
  if (axis.selfCheckCount > 0) extras.push(`${axis.selfCheckCount} self-check`);
  return extras.length > 0 ? `${head} · ${extras.join(' · ')}` : head;
}

export const AccuracyRadarChart: React.FC<AccuracyRadarChartProps> = ({
  items,
  subjects = [],
  onSelectAxis,
}) => {
  const [metric, setMetric] = useState<RadarMetric>('questions');
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const data = useMemo(
    () => buildAccuracyRadarData(items, subjects, metric),
    [items, subjects, metric],
  );

  const activeAxis =
    data.axes.find((ax) => ax.key === activeKey) ?? null;

  const modeCaption =
    data.mode === 'subjects'
      ? 'By subject'
      : data.mode === 'chapters'
        ? 'By chapter (single subject)'
        : 'By topic';

  if (data.axes.length === 0) {
    return (
      <span className="font-mono-tech text-dim" style={{ fontSize: '12px' }}>
        No question breakdown available for this test.
      </span>
    );
  }

  const isPolygon = data.axes.length >= 3;
  const safeMax = Math.max(data.maxTotal, 1);

  const axisGeometry = isPolygon
    ? data.axes.map((ax, i) => {
        const angle = axisAngleRad(i, data.axes.length);
        const spokeEnd = polarPoint(angle, RADIUS);
        const labelPos = polarPoint(angle, RADIUS + LABEL_OFFSET);
        const allPt = polarPoint(angle, (ax.total / safeMax) * RADIUS);
        const correctPt = polarPoint(angle, (ax.correct / safeMax) * RADIUS);
        return {
          axis: ax,
          angle,
          spokeEnd,
          labelPos,
          allPt,
          correctPt,
          anchor: labelAnchor(angle),
          dy: Math.sin(angle) > 0.7 ? '0.9em' : Math.sin(angle) < -0.7 ? '-0.25em' : '0.35em',
        };
      })
    : [];

  return (
    <div className="radar-wrap">
      <div className="radar-toolbar">
        <div className="radar-legend" aria-label="Chart legend">
          <span className="radar-legend-item">
            <span className="radar-legend-dot radar-legend-dot-correct" aria-hidden="true" />
            Correct
          </span>
          <span className="radar-legend-item">
            <span className="radar-legend-dot radar-legend-dot-all" aria-hidden="true" />
            All correct
          </span>
          <span className="radar-mode-caption">{modeCaption}</span>
        </div>

        <div className="rpt-seg" role="group" aria-label="Radar metric">
          <button
            type="button"
            className="rpt-seg-btn"
            aria-pressed={metric === 'questions'}
            onClick={() => setMetric('questions')}
          >
            Qs
          </button>
          <button
            type="button"
            className="rpt-seg-btn"
            aria-pressed={metric === 'marks'}
            onClick={() => setMetric('marks')}
          >
            Marks
          </button>
        </div>
      </div>

      {isPolygon ? (
        <div className="radar-stage">
          <svg
            className="radar-svg"
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            role="img"
            aria-label={`Accuracy fingerprint chart ${modeCaption.toLowerCase()}, scaled by ${metric}.`}
          >
            {/* Dashed concentric reference rings (50% and 100% of max axis total) */}
            <circle
              className="radar-grid-ring"
              cx={CX}
              cy={CY}
              r={RADIUS * 0.5}
            />
            <circle
              className="radar-grid-ring"
              cx={CX}
              cy={CY}
              r={RADIUS}
            />

            {/* Dashed radial spokes */}
            {axisGeometry.map(({ axis, spokeEnd }) => (
              <line
                key={`spoke-${axis.key}`}
                className="radar-spoke"
                x1={CX}
                y1={CY}
                x2={spokeEnd.x}
                y2={spokeEnd.y}
              />
            ))}

            {/* Grey "All correct" reference polygon */}
            <polygon
              className="radar-poly-all"
              points={polygonPoints(axisGeometry.map((g) => g.allPt))}
            />

            {/* Colored "Correct" polygon */}
            <polygon
              className="radar-poly-correct"
              points={polygonPoints(axisGeometry.map((g) => g.correctPt))}
            />

            {/* Grey vertex dots (all correct ceiling) */}
            {axisGeometry.map(({ axis, allPt }) => (
              <circle
                key={`dot-all-${axis.key}`}
                className="radar-dot-all"
                cx={allPt.x}
                cy={allPt.y}
                r={activeKey === axis.key ? 4.5 : 3.5}
              />
            ))}

            {/* Colored vertex dots (actual correct) */}
            {axisGeometry.map(({ axis, correctPt }) => (
              <circle
                key={`dot-ok-${axis.key}`}
                className="radar-dot-correct"
                cx={correctPt.x}
                cy={correctPt.y}
                r={activeKey === axis.key ? 5.5 : 4.2}
              />
            ))}

            {/* Interactive axis labels + invisible hit targets */}
            {axisGeometry.map(({ axis, labelPos, allPt, anchor, dy }) => {
              const isActive = activeKey === axis.key;
              return (
                <g
                  key={`axis-${axis.key}`}
                  className={`radar-axis-hit${isActive ? ' is-active' : ''}`}
                  role={onSelectAxis ? 'button' : undefined}
                  tabIndex={0}
                  aria-label={`${axis.label}: ${formatMetricReadout(axis, metric)}${onSelectAxis ? '. Click to review.' : ''}`}
                  onMouseEnter={() => setActiveKey(axis.key)}
                  onMouseLeave={() => setActiveKey((k) => (k === axis.key ? null : k))}
                  onFocus={() => setActiveKey(axis.key)}
                  onBlur={() => setActiveKey((k) => (k === axis.key ? null : k))}
                  onClick={() => onSelectAxis?.(axis)}
                  onKeyDown={(e) => {
                    if (onSelectAxis && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      onSelectAxis(axis);
                    }
                  }}
                >
                  <circle cx={allPt.x} cy={allPt.y} r={14} fill="transparent" />
                  <text
                    className="radar-axis-label"
                    x={labelPos.x}
                    y={labelPos.y}
                    dy={dy}
                    textAnchor={anchor}
                  >
                    {axis.shortLabel}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      ) : (
        <div className="radar-bars" role="list" aria-label={`Accuracy breakdown ${modeCaption.toLowerCase()}`}>
          {data.axes.map((ax) => {
            const trackPct = (ax.total / safeMax) * 100;
            const fillPct = ax.total > 0 ? (ax.correct / ax.total) * 100 : 0;
            return (
              <button
                key={ax.key}
                type="button"
                role="listitem"
                className="radar-bar-row"
                onMouseEnter={() => setActiveKey(ax.key)}
                onMouseLeave={() => setActiveKey((k) => (k === ax.key ? null : k))}
                onFocus={() => setActiveKey(ax.key)}
                onBlur={() => setActiveKey((k) => (k === ax.key ? null : k))}
                onClick={() => onSelectAxis?.(ax)}
              >
                <span className="radar-bar-head">
                  <span className="radar-bar-name">{ax.label}</span>
                  <span className="radar-bar-stat tabular-nums">
                    {formatMetricReadout(ax, metric)}
                  </span>
                </span>
                <span className="radar-bar-track" style={{ width: `${Math.max(12, trackPct)}%` }}>
                  <span
                    className="radar-bar-fill"
                    style={{ width: `${Math.max(0, Math.min(100, fillPct))}%` }}
                  />
                </span>
              </button>
            );
          })}
          <span className="radar-bar-note">
            Showing bars because fewer than 3 {data.mode} were in this test.
          </span>
        </div>
      )}

      <div className="radar-readout" aria-live="polite">
        {activeAxis ? (
          <>
            <strong>{activeAxis.label}</strong> — {formatMetricReadout(activeAxis, metric)}
            {onSelectAxis && <span className="radar-readout-hint"> · Click to jump to review</span>}
          </>
        ) : (
          <span>
            Outer ring = {data.maxTotal}{metric === 'marks' ? ' marks' : ' Qs'}. Hover any axis to inspect
            {onSelectAxis ? ' or click to jump into review.' : '.'}
          </span>
        )}
      </div>
    </div>
  );
};

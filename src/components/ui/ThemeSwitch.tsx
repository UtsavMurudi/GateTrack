import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';

export type ThemeMode = 'auto' | 'light' | 'dark';

export interface ThemeSwitchProps {
  mode: ThemeMode;
  onChange: (mode: ThemeMode) => void;
  label?: string;
}

export const ThemeSwitch: React.FC<ThemeSwitchProps> = ({
  mode,
  onChange,
  label = 'Theme mode',
}) => {
  const options: Array<{ value: ThemeMode; text: string; icon: React.ReactNode }> = [
    { value: 'auto', text: 'Auto', icon: <Monitor size={12} /> },
    { value: 'light', text: 'Day', icon: <Sun size={12} /> },
    { value: 'dark', text: 'Night', icon: <Moon size={12} /> },
  ];

  return (
    <div className="mode-switch" role="group" aria-label={label}>
      {options.map((opt) => {
        const active = mode === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            className={`mode-switch-btn ${active ? 'active' : ''}`}
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
          >
            {opt.icon}
            <span>{opt.text}</span>
          </button>
        );
      })}
    </div>
  );
};

import React, { useId } from 'react';

export interface FieldSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface FieldSelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: string;
  options?: FieldSelectOption[];
  wrapperClassName?: string;
}

export const FieldSelect: React.FC<FieldSelectProps> = ({
  label,
  hint,
  options,
  id,
  className = '',
  wrapperClassName = '',
  children,
  ...rest
}) => {
  const autoId = useId();
  const fieldId = id ?? autoId;

  return (
    <div className={`field-wrap ${wrapperClassName}`.trim()}>
      {label && (
        <label htmlFor={fieldId} className="field-label">
          {label}
        </label>
      )}
      <select
        id={fieldId}
        className={`field-select ${className}`.trim()}
        {...rest}
      >
        {options
          ? options.map((opt) => (
              <option key={opt.value} value={opt.value} disabled={opt.disabled}>
                {opt.label}
              </option>
            ))
          : children}
      </select>
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  );
};

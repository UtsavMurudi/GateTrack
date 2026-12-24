import React, { useId } from 'react';

export interface FieldInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  wrapperClassName?: string;
}

export const FieldInput: React.FC<FieldInputProps> = ({
  label,
  hint,
  id,
  className = '',
  wrapperClassName = '',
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
      <input
        id={fieldId}
        className={`field-input ${className}`.trim()}
        {...rest}
      />
      {hint && <span className="field-hint">{hint}</span>}
    </div>
  );
};

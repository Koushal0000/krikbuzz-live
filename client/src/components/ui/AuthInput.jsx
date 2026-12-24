import { AlertCircle, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';

export function AuthInput({
  id,
  label,
  type = 'text',
  value,
  onChange,
  onBlur,
  error,
  hint,
  autoComplete,
  placeholder,
  disabled = false,
  required = false,
  name,
}) {
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === 'password';
  const inputType = isPassword ? (showPassword ? 'text' : 'password') : type;
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-[13px] font-semibold text-[#142238]"
        >
          {label}
          {required && (
            <span className="ml-0.5 text-[#D63B47]" aria-hidden="true">
              *
            </span>
          )}
        </label>
        {hint && !error && (
          <span id={hintId} className="text-[11px] text-[#52647D]">
            {hint}
          </span>
        )}
      </div>

      <div className="relative">
        <input
          id={id}
          name={name || id}
          type={inputType}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
          autoComplete={autoComplete}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : hint ? hintId : undefined}
          className={`h-11 w-full rounded-xl border bg-white px-4 text-sm text-[#142238] placeholder:text-[#8A9BB2] transition-all duration-150 focus:outline-none focus:ring-3 disabled:opacity-60 disabled:cursor-not-allowed ${
            isPassword ? 'pr-11' : ''
          } ${
            error
              ? 'border-[#D63B47] focus:border-[#D63B47] focus:ring-[#D63B47]/15'
              : 'border-[#DCE4EF] hover:border-[#9EB7DA] focus:border-[#3878F2] focus:ring-[#3878F2]/18'
          }`}
        />

        {isPassword && (
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            disabled={disabled}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            aria-pressed={showPassword}
            className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-[#52647D] hover:text-[#142238] transition-colors cursor-pointer disabled:opacity-50"
          >
            {showPassword ? (
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      {error && (
        <p
          id={errorId}
          role="alert"
          className="flex items-center gap-1.5 text-xs font-medium text-[#B82D39]"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

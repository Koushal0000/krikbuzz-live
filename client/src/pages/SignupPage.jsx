import { AlertCircle, Check } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthLayout } from '../components/layout/AuthLayout.jsx';
import { AuthInput } from '../components/ui/AuthInput.jsx';
import { Button } from '../components/ui/Button.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import {
  getPasswordChecks,
  validateConfirmPassword,
  validateEmail,
  validateName,
  validateSignupPassword,
} from '../utils/validation.js';

function PasswordRule({ met, label }) {
  return (
    <li
      className={`flex items-center gap-1.5 text-[11px] font-medium ${
        met ? 'text-[#142238]' : 'text-[#52647D]'
      }`}
    >
      <span
        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
          met
            ? 'border-[#2463DC] bg-[#2463DC] text-white'
            : 'border-[#C4D6F2] bg-white text-transparent'
        }`}
        aria-hidden="true"
      >
        <Check className="h-2.5 w-2.5" strokeWidth={3} />
      </span>
      <span>{label}</span>
    </li>
  );
}

export function SignupPage() {
  useDocumentTitle('Create account');
  const { signup } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const checks = getPasswordChecks(password);

  const validateAll = () => {
    const errors = {};
    const nameError = validateName(name);
    const emailError = validateEmail(email);
    const passwordError = validateSignupPassword(password);
    const confirmError = validateConfirmPassword(password, confirmPassword);

    if (nameError) errors.name = nameError;
    if (emailError) errors.email = emailError;
    if (passwordError) errors.password = passwordError;
    if (confirmError) errors.confirmPassword = confirmError;
    return errors;
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setFormError('');

    const errors = validateAll();
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    try {
      await signup({
        name: name.trim(),
        email: email.trim(),
        password,
      });
      navigate('/', { replace: true });
    } catch (err) {
      if (err.details && Array.isArray(err.details)) {
        const nextFieldErrors = {};
        for (const item of err.details) {
          if (item.field) nextFieldErrors[item.field] = item.message;
        }
        setFieldErrors(nextFieldErrors);
      }
      setFormError(
        err.message || 'Unable to create your account right now. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout
      panelHeadline="Be part of every moment."
      panelSubcopy="Create your free account to call each over, rise up the leaderboard, and talk cricket with fellow fans."
      eyebrow="Create account"
      title="Join Krikbuzz Live"
      subtitle="Set up your fan profile in under a minute."
      footer={
        <>
          Already have an account?{' '}
          <Link
            to="/login"
            className="font-semibold text-[#1F5BD1] hover:text-[#101C30] underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {formError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-[#D63B47]/35 bg-[#FDF1F2] px-3.5 py-3 text-xs font-medium text-[#9B202A]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#D63B47]" aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}

        <AuthInput
          id="signup-name"
          name="name"
          label="Full name"
          type="text"
          autoComplete="name"
          placeholder="Cricket Fan"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (fieldErrors.name) setFieldErrors((p) => ({ ...p, name: '' }));
          }}
          onBlur={() =>
            setFieldErrors((p) => ({ ...p, name: validateName(name) }))
          }
          error={fieldErrors.name}
          disabled={isSubmitting}
          required
        />

        <AuthInput
          id="signup-email"
          name="email"
          label="Email address"
          type="email"
          autoComplete="email"
          placeholder="fan@example.com"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: '' }));
          }}
          onBlur={() =>
            setFieldErrors((p) => ({ ...p, email: validateEmail(email) }))
          }
          error={fieldErrors.email}
          disabled={isSubmitting}
          required
        />

        <AuthInput
          id="signup-password"
          name="password"
          label="Password"
          type="password"
          autoComplete="new-password"
          placeholder="Create a strong password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: '' }));
          }}
          onBlur={() =>
            setFieldErrors((p) => ({ ...p, password: validateSignupPassword(password) }))
          }
          error={fieldErrors.password}
          disabled={isSubmitting}
          required
        />

        <ul
          aria-label="Password guidelines"
          className="flex flex-wrap gap-x-4 gap-y-2 rounded-xl bg-[#F0F4FA] px-3.5 py-2.5"
        >
          <PasswordRule met={checks.minLength} label="8+ characters" />
          <PasswordRule met={checks.withinByteLimit} label="Under 72 bytes" />
          <PasswordRule met={checks.hasVariety} label="Letters & numbers" />
        </ul>

        <AuthInput
          id="signup-confirm-password"
          name="confirmPassword"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          placeholder="Re-enter your password"
          value={confirmPassword}
          onChange={(e) => {
            setConfirmPassword(e.target.value);
            if (fieldErrors.confirmPassword) {
              setFieldErrors((p) => ({ ...p, confirmPassword: '' }));
            }
          }}
          onBlur={() =>
            setFieldErrors((p) => ({
              ...p,
              confirmPassword: validateConfirmPassword(password, confirmPassword),
            }))
          }
          error={fieldErrors.confirmPassword}
          disabled={isSubmitting}
          required
        />

        <div className="pt-2">
          <Button
            type="submit"
            variant="primary"
            size="lg"
            isLoading={isSubmitting}
            className="w-full rounded-xl"
          >
            {isSubmitting ? 'Creating account...' : 'Create fan account'}
          </Button>
        </div>
      </form>
    </AuthLayout>
  );
}

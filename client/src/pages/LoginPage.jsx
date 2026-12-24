import { AlertCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthLayout } from '../components/layout/AuthLayout.jsx';
import { AuthInput } from '../components/ui/AuthInput.jsx';
import { Button } from '../components/ui/Button.jsx';
import { useAuth } from '../hooks/useAuth.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { validateEmail, validateLoginPassword } from '../utils/validation.js';

export function LoginPage() {
  useDocumentTitle('Sign in');
  const { login, sessionNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = location.state?.from || '/';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const validateAll = () => {
    const errors = {};
    const emailError = validateEmail(email);
    const passwordError = validateLoginPassword(password);
    if (emailError) errors.email = emailError;
    if (passwordError) errors.password = passwordError;
    return errors;
  };

  const handleFieldBlur = (field) => {
    setFieldErrors((prev) => ({
      ...prev,
      [field]:
        field === 'email'
          ? validateEmail(email)
          : validateLoginPassword(password),
    }));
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
      await login({ email: email.trim(), password });
      navigate(redirectTo, { replace: true });
    } catch (err) {
      if (err.details && Array.isArray(err.details)) {
        const nextFieldErrors = {};
        for (const item of err.details) {
          if (item.field) nextFieldErrors[item.field] = item.message;
        }
        setFieldErrors(nextFieldErrors);
      }
      setFormError(
        err.status === 401
          ? 'Invalid email or password. Please check your credentials and try again.'
          : err.message || 'Unable to sign in right now. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout
      panelHeadline="Back in the game."
      panelSubcopy="Every over shifts the momentum. Sign in to track predictions, climb the standings, and join the conversation."
      eyebrow="Sign in"
      title="Welcome back"
      subtitle="Enter your email and password to continue."
      footer={
        <>
          New to Krikbuzz Live?{' '}
          <Link
            to="/signup"
            className="font-semibold text-[#1F5BD1] hover:text-[#101C30] underline-offset-4 hover:underline"
          >
            Create a free account
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {sessionNotice && !formError && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-[#FF795C]/45 bg-[#FFF4F1] px-3.5 py-3 text-xs font-medium text-[#8E321D]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#C9462B]" aria-hidden="true" />
            <span>{sessionNotice}</span>
          </div>
        )}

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
          id="login-email"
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
          onBlur={() => handleFieldBlur('email')}
          error={fieldErrors.email}
          disabled={isSubmitting}
          required
        />

        <AuthInput
          id="login-password"
          name="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          placeholder="Enter your password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: '' }));
          }}
          onBlur={() => handleFieldBlur('password')}
          error={fieldErrors.password}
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
            {isSubmitting ? 'Signing in...' : 'Sign in'}
          </Button>
        </div>
      </form>
    </AuthLayout>
  );
}

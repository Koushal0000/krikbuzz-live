import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MotionConfig } from 'motion/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App.jsx';
import { AuthProvider } from '../context/AuthContext.jsx';

function renderAt(initialEntry = '/') {
  return render(
    <MotionConfig reducedMotion="user">
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </MemoryRouter>
    </MotionConfig>
  );
}

function mockJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Login flow', () => {
  it('validates email and password inline before submitting', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const user = userEvent.setup();
    renderAt('/login');

    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText(/email address is required/i)).toBeInTheDocument();
    expect(screen.getByText(/password is required/i)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('toggles password visibility via accessible button', async () => {
    const user = userEvent.setup();
    renderAt('/login');

    const passwordInput = screen.getByLabelText(/^password/i);
    expect(passwordInput).toHaveAttribute('type', 'password');

    await user.click(screen.getByRole('button', { name: /show password/i }));
    expect(passwordInput).toHaveAttribute('type', 'text');

    await user.click(screen.getByRole('button', { name: /hide password/i }));
    expect(passwordInput).toHaveAttribute('type', 'password');
  });

  it('shows loading state, disables submit, and navigates home on successful login', async () => {
    let resolveFetch;
    const pendingPromise = new Promise((resolve) => {
      resolveFetch = resolve;
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockReturnValue(pendingPromise);
    const user = userEvent.setup();
    renderAt('/login');

    await user.type(screen.getByLabelText(/email address/i), 'fan@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'StrongPassword123!');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    const submittingBtn = screen.getByRole('button', { name: /signing in/i });
    expect(submittingBtn).toBeDisabled();

    resolveFetch(
      mockJsonResponse({
        token: 'jwt-valid-token',
        user: {
          id: 'u1',
          name: 'Cricket Fan',
          email: 'fan@example.com',
          role: 'fan',
        },
      })
    );

    expect(await screen.findByRole('heading', { name: /every ball/i })).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByText('Cricket Fan')).toBeInTheDocument();
    expect(window.localStorage.getItem('krikbuzz_auth_token')).toBe('jwt-valid-token');
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/auth\/login$/),
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('displays clear error feedback on invalid credentials', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      mockJsonResponse(
        { error: 'Invalid email or password.', code: 'INVALID_CREDENTIALS' },
        401
      )
    );

    const user = userEvent.setup();
    renderAt('/login');

    await user.type(screen.getByLabelText(/email address/i), 'fan@example.com');
    await user.type(screen.getByLabelText(/^password/i), 'WrongPassword!');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(
      await screen.findByText(/invalid email or password/i)
    ).toBeInTheDocument();
  });
});

describe('Signup flow', () => {
  it('validates fields and never sends confirmPassword to the backend', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      mockJsonResponse(
        {
          token: 'jwt-signup-token',
          user: {
            id: 'u2',
            name: 'New Fan',
            email: 'newfan@example.com',
            role: 'fan',
          },
        },
        201
      )
    );

    const user = userEvent.setup();
    renderAt('/signup');

    await user.type(screen.getByLabelText(/full name/i), '   ');
    await user.type(screen.getByLabelText(/email address/i), 'bad-email');
    await user.type(screen.getByLabelText(/^password/i, { selector: 'input' }), 'short');
    await user.type(screen.getByLabelText(/confirm password/i), 'different');
    await user.click(screen.getByRole('button', { name: /create fan account/i }));

    expect(await screen.findByText(/full name cannot be blank/i)).toBeInTheDocument();
    expect(screen.getByText(/enter a valid email address/i)).toBeInTheDocument();
    expect(screen.getByText(/at least 8 characters long/i)).toBeInTheDocument();
    expect(screen.getByText(/passwords do not match/i)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Now correct all inputs and verify outgoing payload
    await user.clear(screen.getByLabelText(/full name/i));
    await user.type(screen.getByLabelText(/full name/i), 'New Fan');
    await user.clear(screen.getByLabelText(/email address/i));
    await user.type(screen.getByLabelText(/email address/i), 'newfan@example.com');
    await user.clear(screen.getByLabelText(/^password/i, { selector: 'input' }));
    await user.type(
      screen.getByLabelText(/^password/i, { selector: 'input' }),
      'StrongPassword123!'
    );
    await user.clear(screen.getByLabelText(/confirm password/i));
    await user.type(screen.getByLabelText(/confirm password/i), 'StrongPassword123!');
    await user.click(screen.getByRole('button', { name: /create fan account/i }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));

    const [, requestOptions] = fetchSpy.mock.calls[0];
    const parsedBody = JSON.parse(requestOptions.body);
    expect(parsedBody).toEqual({
      name: 'New Fan',
      email: 'newfan@example.com',
      password: 'StrongPassword123!',
    });
    expect(parsedBody).not.toHaveProperty('confirmPassword');
    expect(parsedBody).not.toHaveProperty('role');
  });
});

describe('Session restoration, logout, navigation & 404', () => {
  it('restores session via GET /api/auth/me and logs out cleanly', async () => {
    window.localStorage.setItem('krikbuzz_auth_token', 'stored-jwt');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/api/auth/me')) {
        return Promise.resolve(
          mockJsonResponse({
            user: {
              id: 'u3',
              name: 'Returning Fan',
              email: 'returning@example.com',
              role: 'fan',
            },
          })
        );
      }
      return Promise.reject(new TypeError('match offline in auth test'));
    });

    const user = userEvent.setup();
    renderAt('/');

    const banner = screen.getByRole('banner');
    expect(await within(banner).findByText('Returning Fan')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/auth\/me$/),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer stored-jwt',
        }),
      })
    );

    await user.click(screen.getByRole('button', { name: /sign out/i }));
    expect(window.localStorage.getItem('krikbuzz_auth_token')).toBeNull();
    expect(within(banner).queryByText('Returning Fan')).not.toBeInTheDocument();
  });

  it('clears expired token on 401 during restoration and displays notice', async () => {
    window.localStorage.setItem('krikbuzz_auth_token', 'expired-jwt');

    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      if (String(url).includes('/api/auth/me')) {
        return Promise.resolve(
          mockJsonResponse(
            { error: 'Authentication token has expired.', code: 'TOKEN_EXPIRED' },
            401
          )
        );
      }
      return Promise.reject(new TypeError('match offline in auth test'));
    });

    renderAt('/');

    expect(
      await screen.findByText(/your session has expired/i)
    ).toBeInTheDocument();
    expect(window.localStorage.getItem('krikbuzz_auth_token')).toBeNull();
  });

  it('opens and closes mobile navigation drawer via keyboard Escape', async () => {
    const user = userEvent.setup();
    renderAt('/');

    const menuButton = screen.getByRole('button', { name: /open navigation menu/i });
    await user.click(menuButton);
    expect(menuButton).toHaveAttribute('aria-expanded', 'true');

    await user.keyboard('{Escape}');
    expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  });

  it('renders branded 404 page with link back to Match Centre', () => {
    renderAt('/some-nonexistent-route');

    expect(screen.getByRole('heading', { name: '404' })).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /return to match centre/i })
    ).toHaveAttribute('href', '/');
  });
});

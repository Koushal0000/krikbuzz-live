import {
  ClipboardList,
  LogOut,
  Menu,
  MessageSquareText,
  Radio,
  Sparkles,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth.js';
import { BrandMark } from '../ui/BrandMark.jsx';
import { Button } from '../ui/Button.jsx';
import { StatusChip } from '../ui/StatusChip.jsx';

const NAV_ITEMS = [
  { to: '/', label: 'Match Centre', shortLabel: 'Match', icon: Radio, end: true },
  { to: '/scorecard', label: 'Scorecard', shortLabel: 'Cards', icon: ClipboardList },
  { to: '/predictions', label: 'Predictions', shortLabel: 'Predict', icon: Target },
  { to: '/leaderboard', label: 'Leaderboard', shortLabel: 'Ranks', icon: Trophy },
  { to: '/fan-zone', label: 'Fan Zone', shortLabel: 'Fan', icon: MessageSquareText },
  { to: '/ask', label: 'Ask the Match', shortLabel: 'Ask', icon: Sparkles, accentIcon: true },
];

function getInitials(name) {
  return String(name || 'U')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');
}

export function AppShell() {
  const { user, isAuthenticated, isLoading, logout, sessionNotice, clearSessionNotice } =
    useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const handleLogout = () => {
    logout();
    setMobileMenuOpen(false);
    navigate('/');
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F0F4FA] text-[#142238] overflow-x-hidden">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[#2463DC] focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>

      {/* Midnight Navy Header */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#101C30]/96 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:h-15 lg:px-8">
          <div className="flex items-center gap-8 min-w-0">
            <Link to="/" className="shrink-0 rounded-md" aria-label="Krikbuzz Live home">
              <BrandMark compact />
            </Link>

            <nav aria-label="Primary navigation" className="hidden lg:flex items-center gap-5">
              {NAV_ITEMS.map((item) => {
                const NavIcon = item.icon;
                return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `relative inline-flex items-center gap-1.5 whitespace-nowrap py-4.5 text-[13px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3878F2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#101C30] rounded-sm ${
                      isActive
                        ? 'text-white'
                        : 'text-[#C2D1E4] hover:text-white'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      {item.accentIcon && (
                        <NavIcon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isActive ? 'text-[#FF795C]' : 'text-[#86AEF7]'
                          }`}
                          aria-hidden="true"
                        />
                      )}
                      <span>{item.label}</span>
                      {isActive && (
                        <motion.span
                          layoutId="desktop-nav-indicator"
                          transition={{ type: 'spring', stiffness: 520, damping: 38 }}
                          aria-hidden="true"
                          className="absolute inset-x-0 bottom-0 h-[2.5px] bg-[#3878F2]"
                        />
                      )}
                    </>
                  )}
                </NavLink>
                );
              })}
            </nav>
          </div>

          {/* Desktop Auth / Profile Controls */}
          <div className="hidden sm:flex items-center gap-3 shrink-0">
            {isLoading ? (
              <div
                className="h-9 w-28 rounded-full bg-white/10 animate-pulse"
                aria-label="Checking session"
              />
            ) : isAuthenticated ? (
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2.5 rounded-full border border-white/16 bg-[#142943] pl-1 pr-3 py-1">
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-[#3878F2] font-brand text-[11px] font-bold text-white"
                  >
                    {getInitials(user.name)}
                  </span>
                  <div className="flex items-center gap-2 leading-none">
                    <span className="max-w-[140px] truncate text-[13px] font-semibold text-white">
                      {user.name}
                    </span>
                    <StatusChip tone={user.role === 'admin' ? 'admin' : 'blue'}>
                      {user.role}
                    </StatusChip>
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleLogout}
                  aria-label="Sign out"
                  className="rounded-full"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign out</span>
                </Button>
              </div>
            ) : (
              <>
                <Link
                  to="/login"
                  className="px-3 py-2 text-[13px] font-semibold text-[#D6E3F2] hover:text-white transition-colors"
                >
                  Sign in
                </Link>
                <Link
                  to="/signup"
                  className="inline-flex h-9 items-center justify-center rounded-full bg-[#2463DC] px-4 text-[13px] font-semibold text-white hover:bg-[#1E54BF] transition-colors"
                >
                  Join Krikbuzz
                </Link>
              </>
            )}
          </div>

          {/* Mobile Compact Actions */}
          <div className="flex sm:hidden items-center gap-2 shrink-0">
            {!isAuthenticated && !isLoading && (
              <Link
                to="/login"
                className="inline-flex h-9 items-center rounded-full border border-white/18 bg-[#142943] px-3.5 text-xs font-semibold text-white"
              >
                Sign in
              </Link>
            )}
            {isAuthenticated && (
              <span
                className="flex h-9 w-9 items-center justify-center rounded-full border border-[#3878F2]/60 bg-[#203B60] font-brand text-xs font-bold text-white"
                title={user.name}
              >
                {getInitials(user.name)}
              </span>
            )}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav-drawer"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/16 bg-[#142943] text-white cursor-pointer"
            >
              {mobileMenuOpen ? (
                <X className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Menu className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              id="mobile-nav-drawer"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="overflow-hidden border-t border-white/10 bg-[#142943] lg:hidden"
            >
              <div className="px-4 py-4">
                <nav aria-label="Mobile navigation" className="space-y-1">
                  {NAV_ITEMS.map((item) => {
                    const NavIcon = item.icon;
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.end}
                        className={({ isActive }) =>
                          `flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 text-sm font-semibold transition-colors ${
                            isActive
                              ? 'bg-[#203B60] text-white'
                              : 'text-[#B5C6DC] hover:bg-white/8 hover:text-white'
                          }`
                        }
                      >
                        <NavIcon className="h-4 w-4 shrink-0 text-[#7FA8F7]" aria-hidden="true" />
                        <span>{item.label}</span>
                      </NavLink>
                    );
                  })}
                </nav>

                <div className="mt-4 border-t border-white/12 pt-4">
                  {isAuthenticated ? (
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-white">{user.name}</p>
                        <p className="truncate text-xs text-[#B5C6DC]">{user.email}</p>
                      </div>
                      <Button variant="secondary" size="sm" onClick={handleLogout} className="rounded-full">
                        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Sign out</span>
                      </Button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2.5">
                      <Link
                        to="/login"
                        className="inline-flex h-11 items-center justify-center rounded-full border border-white/18 bg-white/8 text-sm font-semibold text-white"
                      >
                        Sign in
                      </Link>
                      <Link
                        to="/signup"
                        className="inline-flex h-11 items-center justify-center rounded-full bg-[#2463DC] text-sm font-semibold text-white"
                      >
                        Join free
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* Session Expiration Notice */}
      {sessionNotice && (
        <div
          role="status"
          className="border-b border-[#D63B47]/30 bg-[#FDF1F2] px-4 py-2.5 text-center text-xs font-medium text-[#8C202A]"
        >
          <div className="mx-auto flex max-w-7xl items-center justify-center gap-3">
            <span>{sessionNotice}</span>
            <Link to="/login" className="font-bold underline text-[#1F5BD1]">
              Sign in
            </Link>
            <button
              type="button"
              onClick={clearSessionNotice}
              aria-label="Dismiss notice"
              className="ml-1 rounded p-0.5 text-[#8C202A] hover:bg-[#D63B47]/10 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main id="main-content" className="flex-1 pb-[58px] lg:pb-0">
        <Outlet />
      </main>

      {/* Midnight Navy Footer */}
      <footer className="border-t border-white/10 bg-[#101C30] pb-[72px] text-white lg:pb-0">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-9 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
          <div className="space-y-2">
            <BrandMark compact showTagline />
            <p className="max-w-sm text-xs leading-relaxed text-[#B5C6DC]">
              A modern cricket match centre built for fans who follow every over, call the
              momentum, and enjoy crisp editorial coverage.
            </p>
          </div>

          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-semibold text-[#D6E3F2]">
            {NAV_ITEMS.map(({ to, label, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className="hover:text-[#FF795C] transition-colors"
              >
                {label}
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="border-t border-white/10">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-[11px] text-[#B5C6DC] sm:px-6 lg:px-8">
            <span>Krikbuzz Live · India AI Open Round 2</span>
            <span>Live simulation — fictional T20 fixture · Persistent event log</span>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Bottom navigation"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-t border-white/12 bg-[#101C30]/96 backdrop-blur-md lg:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const NavIcon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              aria-label={item.label}
              className={({ isActive }) =>
                `relative flex min-h-[56px] flex-col items-center justify-center gap-1 px-0.5 text-[10px] font-semibold transition-colors ${
                  isActive ? 'text-white' : 'text-[#B5C6DC]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-3 top-0 h-[2.5px] rounded-full bg-[#3878F2]"
                    />
                  )}
                  <NavIcon
                    className={`h-[18px] w-[18px] ${isActive ? 'text-[#FF795C]' : ''}`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.shortLabel}</span>
                </>
              )}
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}

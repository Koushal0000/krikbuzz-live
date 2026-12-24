import { MotionConfig } from 'motion/react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { LiveMatchProvider } from './context/LiveMatchContext.jsx';
import { AskTheMatchPage } from './pages/AskTheMatchPage.jsx';
import { FanZonePage } from './pages/FanZonePage.jsx';
import { LeaderboardPage } from './pages/LeaderboardPage.jsx';
import { LoginPage } from './pages/LoginPage.jsx';
import { MatchCentrePage } from './pages/MatchCentrePage.jsx';
import { NotFoundPage } from './pages/NotFoundPage.jsx';
import { PredictionsPage } from './pages/PredictionsPage.jsx';
import { ScorecardPage } from './pages/ScorecardPage.jsx';
import { SignupPage } from './pages/SignupPage.jsx';

export function AppRoutes() {
  return (
    <Routes>
      <Route
        element={
          <LiveMatchProvider>
            <AppShell />
          </LiveMatchProvider>
        }
      >
        <Route index element={<MatchCentrePage />} />
        <Route path="/scorecard" element={<ScorecardPage />} />
        <Route path="/predictions" element={<PredictionsPage />} />
        <Route path="/leaderboard" element={<LeaderboardPage />} />
        <Route path="/fan-zone" element={<FanZonePage />} />
        <Route path="/ask" element={<AskTheMatchPage />} />
      </Route>

      <Route path="/login" element={<LoginPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </BrowserRouter>
    </MotionConfig>
  );
}

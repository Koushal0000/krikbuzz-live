/**
 * Core T20 cricket constants and immutable fictional demo fixture squads.
 * Pure domain module — no framework, database, or AI dependencies.
 */

export const DEMO_MATCH_ID = 'demo';
export const TOURNAMENT_NAME = 'Premier T20 Series';
export const MATCH_LABEL = 'Live Simulated Fixture';
export const VENUE_NAME = 'Bengaluru Arena';

export const BALLS_PER_OVER = 6;
export const MAX_OVERS_PER_INNINGS = 20;
export const MAX_LEGAL_BALLS = BALLS_PER_OVER * MAX_OVERS_PER_INNINGS; // 120
export const MAX_WICKETS = 10;
export const MAX_OVERS_PER_BOWLER = 4;
export const MAX_LEGAL_BALLS_PER_BOWLER = BALLS_PER_OVER * MAX_OVERS_PER_BOWLER; // 24

export const RECENT_DELIVERIES_WINDOW = 12;

export const EXTRA_TYPES = Object.freeze({
  NONE: null,
  WIDE: 'wide',
  NO_BALL: 'no_ball',
});

export const SUPPORTED_WICKET_TYPES = Object.freeze([
  'bowled',
  'caught',
  'lbw',
  'stumped',
]);

/**
 * Simplified T20 delivery outcomes supported by the simulator.
 * Extras simplification: wides and no-balls award exactly 1 extra run with no
 * additional running off the delivery. No ordinary wickets occur on wides,
 * no-balls, or free-hit deliveries.
 */
export const DELIVERY_TYPES = Object.freeze({
  DOT: 'dot',
  SINGLE: 'single',
  DOUBLE: 'double',
  TRIPLE: 'triple',
  FOUR: 'four',
  SIX: 'six',
  WIDE: 'wide',
  NO_BALL: 'no_ball',
  WICKET: 'wicket',
});

export const DEMO_TEAMS = Object.freeze({
  MUM: Object.freeze({
    teamId: 'MUM',
    code: 'MUM',
    name: 'Mumbai Royals',
    shortName: 'Mumbai',
    accent: '#3878F2',
    crestStyle: 'royal',
    players: Object.freeze([
      Object.freeze({ playerId: 'mum-01', name: 'R. Deshmukh', teamId: 'MUM', role: 'batter', isBowler: false }),
      Object.freeze({ playerId: 'mum-02', name: 'K. Nair', teamId: 'MUM', role: 'keeper', isBowler: false }),
      Object.freeze({ playerId: 'mum-03', name: 'A. Mehta', teamId: 'MUM', role: 'batter', isBowler: false }),
      Object.freeze({ playerId: 'mum-04', name: 'S. Iyer-V', teamId: 'MUM', role: 'batter', isBowler: false }),
      Object.freeze({ playerId: 'mum-05', name: 'P. Rathore', teamId: 'MUM', role: 'allrounder', isBowler: true }),
      Object.freeze({ playerId: 'mum-06', name: 'N. Verma', teamId: 'MUM', role: 'allrounder', isBowler: true }),
      Object.freeze({ playerId: 'mum-07', name: 'D. Sawant', teamId: 'MUM', role: 'allrounder', isBowler: true }),
      Object.freeze({ playerId: 'mum-08', name: 'H. Chauhan', teamId: 'MUM', role: 'bowler', isBowler: true }),
      Object.freeze({ playerId: 'mum-09', name: 'T. Bhosale', teamId: 'MUM', role: 'bowler', isBowler: true }),
      Object.freeze({ playerId: 'mum-10', name: 'R. Shaikh', teamId: 'MUM', role: 'bowler', isBowler: true }),
      Object.freeze({ playerId: 'mum-11', name: 'M. Patwardhan', teamId: 'MUM', role: 'bowler', isBowler: false }),
    ]),
  }),
  BLR: Object.freeze({
    teamId: 'BLR',
    code: 'BLR',
    name: 'Bengaluru Strikers',
    shortName: 'Bengaluru',
    accent: '#FF795C',
    crestStyle: 'strike',
    players: Object.freeze([
      Object.freeze({ playerId: 'blr-01', name: 'A. Hegde', teamId: 'BLR', role: 'batter', isBowler: false }),
      Object.freeze({ playerId: 'blr-02', name: 'S. Shetty', teamId: 'BLR', role: 'keeper', isBowler: false }),
      Object.freeze({ playerId: 'blr-03', name: 'K. Gowda', teamId: 'BLR', role: 'batter', isBowler: false }),
      Object.freeze({ playerId: 'blr-04', name: 'R. Menon', teamId: 'BLR', role: 'batter', isBowler: false }),
      Object.freeze({ playerId: 'blr-05', name: 'J. Krishnan', teamId: 'BLR', role: 'allrounder', isBowler: true }),
      Object.freeze({ playerId: 'blr-06', name: 'P. Rao', teamId: 'BLR', role: 'allrounder', isBowler: true }),
      Object.freeze({ playerId: 'blr-07', name: 'V. Kulkarni', teamId: 'BLR', role: 'bowler', isBowler: true }),
      Object.freeze({ playerId: 'blr-08', name: 'S. Murthy', teamId: 'BLR', role: 'bowler', isBowler: true }),
      Object.freeze({ playerId: 'blr-09', name: 'D. Bhat', teamId: 'BLR', role: 'bowler', isBowler: true }),
      Object.freeze({ playerId: 'blr-10', name: 'N. Thomas', teamId: 'BLR', role: 'bowler', isBowler: true }),
      Object.freeze({ playerId: 'blr-11', name: 'A. Kamath', teamId: 'BLR', role: 'bowler', isBowler: false }),
    ]),
  }),
});

// Precomputed O(1) lookup by playerId across both teams.
export const PLAYER_BY_ID = Object.freeze(
  Object.values(DEMO_TEAMS).reduce((acc, team) => {
    for (const player of team.players) {
      acc[player.playerId] = player;
    }
    return acc;
  }, {})
);

export function getTeamConfig(teamId) {
  const team = DEMO_TEAMS[teamId];
  if (!team) {
    throw new Error(`Unknown team ID: ${teamId}`);
  }
  return team;
}

export function getOpposingTeamId(teamId) {
  if (teamId === 'MUM') return 'BLR';
  if (teamId === 'BLR') return 'MUM';
  throw new Error(`Unknown team ID: ${teamId}`);
}

export function getBowlingOrder(teamId) {
  return getTeamConfig(teamId)
    .players.filter((player) => player.isBowler)
    .map((player) => player.playerId);
}

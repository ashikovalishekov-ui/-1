import type { PlayerRole, ScoreState } from '../types/game';

export function createInitialScore(bestOf: 3 | 5 = 5, firstServer: PlayerRole = 'host'): ScoreState {
  return {
    hostPoints: 0,
    guestPoints: 0,
    hostSets: 0,
    guestSets: 0,
    currentSet: 1,
    bestOf,
    server: firstServer,
    firstServerOfSet: firstServer,
    isDeuce: false,
    setHistory: [],
    winner: null,
  };
}

export function otherRole(role: PlayerRole): PlayerRole {
  return role === 'host' ? 'guest' : 'host';
}

/**
 * Computes who serves next according to official ITTF rules:
 * - Standard game: every 2 points, service alternates.
 * - At 10-10 or above (Deuce): service alternates every 1 point.
 */
export function computeNextServer(
  hostPoints: number,
  guestPoints: number,
  firstServerOfSet: PlayerRole
): PlayerRole {
  const total = hostPoints + guestPoints;
  if (hostPoints >= 10 && guestPoints >= 10) {
    // At 10-10 (total=20), firstServer serves? No: at 10-10 (20 points played = 10 pairs),
    // server is the one whose turn it is, and from 20 onward it flips every single point.
    const extraPoints = total - 20;
    return extraPoints % 2 === 0 ? firstServerOfSet : otherRole(firstServerOfSet);
  }
  const block = Math.floor(total / 2);
  return block % 2 === 0 ? firstServerOfSet : otherRole(firstServerOfSet);
}

/**
 * Awards 1 point to `pointWinner` and returns the updated ScoreState
 * along with whether a set or match was just won.
 */
export function awardPointToScore(
  prev: ScoreState,
  pointWinner: PlayerRole
): {
  next: ScoreState;
  setWon: PlayerRole | null;
  matchWon: PlayerRole | null;
} {
  if (prev.winner) {
    return { next: prev, setWon: null, matchWon: prev.winner };
  }

  let hostPoints = prev.hostPoints + (pointWinner === 'host' ? 1 : 0);
  let guestPoints = prev.guestPoints + (pointWinner === 'guest' ? 1 : 0);
  let hostSets = prev.hostSets;
  let guestSets = prev.guestSets;
  let currentSet = prev.currentSet;
  let firstServerOfSet = prev.firstServerOfSet;
  const setHistory = [...prev.setHistory];
  const setsNeeded = Math.ceil(prev.bestOf / 2);

  let setWon: PlayerRole | null = null;
  let matchWon: PlayerRole | null = null;

  // ITTF rule: 11 points, lead by at least 2
  const hostWonSet = hostPoints >= 11 && hostPoints - guestPoints >= 2;
  const guestWonSet = guestPoints >= 11 && guestPoints - hostPoints >= 2;

  if (hostWonSet || guestWonSet) {
    setWon = hostWonSet ? 'host' : 'guest';
    setHistory.push({ host: hostPoints, guest: guestPoints });
    if (setWon === 'host') hostSets += 1;
    else guestSets += 1;

    if (hostSets >= setsNeeded || guestSets >= setsNeeded) {
      matchWon = hostSets >= setsNeeded ? 'host' : 'guest';
    } else {
      // Start next set: alternate who serves first
      currentSet += 1;
      hostPoints = 0;
      guestPoints = 0;
      firstServerOfSet = otherRole(prev.firstServerOfSet);
    }
  }

  const isDeuce = !matchWon && hostPoints >= 10 && guestPoints >= 10;
  const server = matchWon
    ? prev.server
    : computeNextServer(hostPoints, guestPoints, firstServerOfSet);

  return {
    next: {
      hostPoints,
      guestPoints,
      hostSets,
      guestSets,
      currentSet,
      bestOf: prev.bestOf,
      server,
      firstServerOfSet,
      isDeuce,
      setHistory,
      winner: matchWon,
    },
    setWon,
    matchWon,
  };
}

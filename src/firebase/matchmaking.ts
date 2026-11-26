import {
  ref,
  push,
  set,
  update,
  onValue,
  serverTimestamp,
  remove,
} from 'firebase/database';
import { getFirebaseServices } from './config';
import type { ActiveMatchRoom, MatchChallenge, ScoreState, UserProfile } from '../types/game';

export async function sendChallenge(
  fromUser: UserProfile,
  toUser: UserProfile,
  bestOf: 3 | 5
): Promise<MatchChallenge> {
  const { db } = getFirebaseServices();
  const challengeListRef = ref(db, `challenges/${toUser.uid}`);
  const newChallengeRef = push(challengeListRef);
  const matchRef = push(ref(db, 'matches'));

  const challengeId = newChallengeRef.key || `${Date.now()}`;
  const matchId = matchRef.key || `m_${Date.now()}`;

  const challenge: MatchChallenge = {
    id: challengeId,
    fromUid: fromUser.uid,
    fromEmail: fromUser.email,
    fromName: fromUser.displayName,
    toUid: toUser.uid,
    toEmail: toUser.email,
    bestOf,
    status: 'pending',
    matchId,
    createdAt: Date.now(),
  };

  await set(newChallengeRef, challenge);
  return challenge;
}

export function subscribeIncomingChallenges(
  uid: string,
  onChallenges: (challenges: MatchChallenge[]) => void
): () => void {
  const { db } = getFirebaseServices();
  const challengesRef = ref(db, `challenges/${uid}`);

  return onValue(challengesRef, (snap) => {
    if (!snap.exists()) {
      onChallenges([]);
      return;
    }
    const val = snap.val() as Record<string, MatchChallenge>;
    const now = Date.now();
    const list = Object.values(val)
      .filter((c) => c && c.status === 'pending' && now - c.createdAt < 120_000)
      .sort((a, b) => b.createdAt - a.createdAt);
    onChallenges(list);
  });
}

export function subscribeOutgoingChallenge(
  targetUid: string,
  challengeId: string,
  onUpdate: (challenge: MatchChallenge | null) => void
): () => void {
  const { db } = getFirebaseServices();
  const challengeRef = ref(db, `challenges/${targetUid}/${challengeId}`);

  return onValue(challengeRef, (snap) => {
    if (!snap.exists()) {
      onUpdate(null);
      return;
    }
    onUpdate(snap.val() as MatchChallenge);
  });
}

export async function acceptChallenge(
  challenge: MatchChallenge,
  guestProfile: UserProfile
): Promise<ActiveMatchRoom> {
  const { db } = getFirebaseServices();

  const room: ActiveMatchRoom = {
    matchId: challenge.matchId,
    hostUid: challenge.fromUid,
    guestUid: guestProfile.uid,
    hostEmail: challenge.fromEmail,
    guestEmail: guestProfile.email,
    hostName: challenge.fromName,
    guestName: guestProfile.displayName,
    bestOf: challenge.bestOf,
    status: 'connecting',
    createdAt: Date.now(),
  };

  await set(ref(db, `matches/${challenge.matchId}`), room);
  await update(ref(db, `challenges/${challenge.toUid}/${challenge.id}`), {
    status: 'accepted',
  });

  return room;
}

export async function declineChallenge(challenge: MatchChallenge): Promise<void> {
  const { db } = getFirebaseServices();
  await update(ref(db, `challenges/${challenge.toUid}/${challenge.id}`), {
    status: 'declined',
  });
}

export async function cancelChallenge(challenge: MatchChallenge): Promise<void> {
  const { db } = getFirebaseServices();
  await update(ref(db, `challenges/${challenge.toUid}/${challenge.id}`), {
    status: 'cancelled',
  });
}

export function subscribeMatchRoom(
  matchId: string,
  onRoom: (room: ActiveMatchRoom | null) => void
): () => void {
  const { db } = getFirebaseServices();
  const roomRef = ref(db, `matches/${matchId}`);
  return onValue(roomRef, (snap) => {
    onRoom(snap.exists() ? (snap.val() as ActiveMatchRoom) : null);
  });
}

export async function updateMatchStatus(
  matchId: string,
  status: ActiveMatchRoom['status']
): Promise<void> {
  const { db } = getFirebaseServices();
  await update(ref(db, `matches/${matchId}`), {
    status,
    updatedAt: serverTimestamp(),
  });
}

export async function syncScoreToRTDB(matchId: string, score: ScoreState): Promise<void> {
  const { db } = getFirebaseServices();
  await set(ref(db, `matches/${matchId}/score`), {
    hostPoints: score.hostPoints,
    guestPoints: score.guestPoints,
    hostSets: score.hostSets,
    guestSets: score.guestSets,
    currentSet: score.currentSet,
    server: score.server,
    winner: score.winner,
    updatedAt: serverTimestamp(),
  });
}

export async function cleanupChallenge(toUid: string, challengeId: string): Promise<void> {
  const { db } = getFirebaseServices();
  await remove(ref(db, `challenges/${toUid}/${challengeId}`)).catch(() => {});
}

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  ref,
  set,
  get,
  update,
  query,
  orderByChild,
  startAt,
  endAt,
  limitToFirst,
  onDisconnect,
  serverTimestamp,
  onValue,
  runTransaction,
} from 'firebase/database';
import { getFirebaseServices } from './config';
import type { UserProfile } from '../types/game';

export function deriveDisplayName(email: string, providedName?: string): string {
  if (providedName && providedName.trim().length > 0) {
    return providedName.trim().slice(0, 20);
  }
  return email.split('@')[0].slice(0, 20) || 'PLAYER';
}

export async function signUpWithEmail(
  email: string,
  password: string,
  displayName?: string
): Promise<User> {
  const { auth } = getFirebaseServices();
  const cleanEmail = email.trim();
  const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  const name = deriveDisplayName(cleanEmail, displayName);
  await updateProfile(cred.user, { displayName: name });
  await upsertUserProfile(cred.user, name);
  return cred.user;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const { auth } = getFirebaseServices();
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  await upsertUserProfile(cred.user);
  return cred.user;
}

export async function signInWithGoogle(): Promise<User> {
  const { auth } = getFirebaseServices();
  const provider = new GoogleAuthProvider();
  const cred = await signInWithPopup(auth, provider);
  await upsertUserProfile(cred.user);
  return cred.user;
}

export async function logoutUser(uid?: string): Promise<void> {
  const { auth, db } = getFirebaseServices();
  if (uid) {
    try {
      await update(ref(db, `users/${uid}`), {
        online: false,
        lastSeen: serverTimestamp(),
      });
    } catch {
      // Ignore presence cleanup errors during logout
    }
  }
  await signOut(auth);
}

export async function upsertUserProfile(user: User, customName?: string): Promise<void> {
  const { db } = getFirebaseServices();
  const email = user.email || '';
  const userRef = ref(db, `users/${user.uid}`);
  const snap = await get(userRef);
  const existing = snap.exists() ? (snap.val() as Partial<UserProfile>) : {};

  const displayName = customName || user.displayName || existing.displayName || deriveDisplayName(email);

  await set(userRef, {
    uid: user.uid,
    email,
    emailLower: email.toLowerCase(),
    displayName,
    online: true,
    lastSeen: serverTimestamp(),
    wins: typeof existing.wins === 'number' ? existing.wins : 0,
    losses: typeof existing.losses === 'number' ? existing.losses : 0,
  });
}

export function attachPresence(user: User): () => void {
  const { db } = getFirebaseServices();
  const userRef = ref(db, `users/${user.uid}`);
  const connectedRef = ref(db, '.info/connected');

  const unsubscribe = onValue(connectedRef, (snap) => {
    if (snap.val() !== true) return;

    onDisconnect(userRef)
      .update({
        online: false,
        lastSeen: serverTimestamp(),
      })
      .catch(() => {});

    update(userRef, {
      online: true,
      lastSeen: serverTimestamp(),
      email: user.email || '',
      emailLower: (user.email || '').toLowerCase(),
      displayName: user.displayName || deriveDisplayName(user.email || ''),
    }).catch(() => {});
  });

  return () => {
    unsubscribe();
  };
}

export async function searchUsersByEmail(
  searchText: string,
  excludeUid: string
): Promise<UserProfile[]> {
  const { db } = getFirebaseServices();
  const q = searchText.trim().toLowerCase();
  const usersRef = ref(db, 'users');

  let profiles: UserProfile[] = [];

  if (q.length > 0) {
    try {
      const emailQuery = query(
        usersRef,
        orderByChild('emailLower'),
        startAt(q),
        endAt(`${q}\uf8ff`),
        limitToFirst(25)
      );
      const snap = await get(emailQuery);
      if (snap.exists()) {
        const val = snap.val() as Record<string, UserProfile>;
        profiles = Object.values(val);
      }
    } catch {
      // Fallback if RTDB .indexOn rule isn't set yet
      const snap = await get(usersRef);
      if (snap.exists()) {
        const val = snap.val() as Record<string, UserProfile>;
        profiles = Object.values(val).filter((u) =>
          (u.emailLower || u.email || '').toLowerCase().includes(q)
        );
      }
    }

    // Also include substring matches if prefix returned nothing
    if (profiles.length === 0) {
      const snap = await get(usersRef);
      if (snap.exists()) {
        const val = snap.val() as Record<string, UserProfile>;
        profiles = Object.values(val).filter(
          (u) =>
            (u.emailLower || u.email || '').toLowerCase().includes(q) ||
            (u.displayName || '').toLowerCase().includes(q)
        );
      }
    }
  } else {
    const snap = await get(query(usersRef, limitToFirst(30)));
    if (snap.exists()) {
      const val = snap.val() as Record<string, UserProfile>;
      profiles = Object.values(val);
    }
  }

  return profiles
    .filter((u) => u && u.uid && u.uid !== excludeUid)
    .sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return (b.lastSeen || 0) - (a.lastSeen || 0);
    });
}

export function subscribeOnlineUsers(
  excludeUid: string,
  onChange: (users: UserProfile[]) => void
): () => void {
  const { db } = getFirebaseServices();
  const usersRef = query(ref(db, 'users'), limitToFirst(40));

  return onValue(usersRef, (snap) => {
    if (!snap.exists()) {
      onChange([]);
      return;
    }
    const val = snap.val() as Record<string, UserProfile>;
    const list = Object.values(val)
      .filter((u) => u && u.uid && u.uid !== excludeUid)
      .sort((a, b) => {
        if (a.online !== b.online) return a.online ? -1 : 1;
        return (b.lastSeen || 0) - (a.lastSeen || 0);
      });
    onChange(list);
  });
}

export async function recordMatchStats(winnerUid: string, loserUid: string): Promise<void> {
  const { db } = getFirebaseServices();
  await Promise.all([
    runTransaction(ref(db, `users/${winnerUid}/wins`), (curr) => (Number(curr) || 0) + 1),
    runTransaction(ref(db, `users/${loserUid}/losses`), (curr) => (Number(curr) || 0) + 1),
  ]);
}

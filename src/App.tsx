import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { ref, onValue } from 'firebase/database';
import { getEnvFirebaseConfig, initFirebase, isFirebaseConfigured } from './firebase/config';
import { attachPresence, upsertUserProfile } from './firebase/userService';
import { LobbyPanel } from './components/LobbyPanel';
import { TableTennisArena } from './components/TableTennisArena';
import { FirebaseConfigModal } from './components/FirebaseConfigModal';
import { retroAudio } from './audio/retroAudio';
import type { ActiveMatchRoom, AIDifficulty, PlayerRole, UserProfile } from './types/game';

type ActiveGameSession =
  | {
      mode: 'p2p';
      room: ActiveMatchRoom;
      role: PlayerRole;
    }
  | {
      mode: 'ai';
      difficulty: AIDifficulty;
      bestOf: 3 | 5;
    };

export function App() {
  const hasEnvFirebase = Boolean(getEnvFirebaseConfig());
  const [firebaseReady, setFirebaseReady] = useState(() => isFirebaseConfigured());
  const [configVersion, setConfigVersion] = useState(0);
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [scanlines, setScanlines] = useState(true);

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [activeGame, setActiveGame] = useState<ActiveGameSession | null>(null);

  useEffect(() => {
    const initialized = initFirebase();
    if (!initialized) {
      return;
    }

    const { auth, db } = initialized;
    let detachPresence: (() => void) | null = null;
    let unsubProfile: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      detachPresence?.();
      unsubProfile?.();
      detachPresence = null;
      unsubProfile = null;

      setAuthUser(user);
      if (user) {
        await upsertUserProfile(user).catch(() => {});
        detachPresence = attachPresence(user);
        unsubProfile = onValue(ref(db, `users/${user.uid}`), (snap) => {
          if (snap.exists()) {
            setProfile(snap.val() as UserProfile);
          }
        });
      } else {
        setProfile(null);
      }
    });

    return () => {
      unsubAuth();
      detachPresence?.();
      unsubProfile?.();
    };
  }, [configVersion]);

  return (
    <div className={scanlines ? 'crt-scanlines' : ''} style={{ minHeight: '100vh' }}>
      {activeGame ? (
        activeGame.mode === 'p2p' ? (
          <TableTennisArena
            mode="p2p"
            role={activeGame.role}
            room={activeGame.room}
            localName={
              activeGame.role === 'host'
                ? activeGame.room.hostName
                : activeGame.room.guestName
            }
            opponentName={
              activeGame.role === 'host'
                ? activeGame.room.guestName
                : activeGame.room.hostName
            }
            bestOf={activeGame.room.bestOf}
            onExit={() => setActiveGame(null)}
          />
        ) : (
          <TableTennisArena
            mode="ai"
            role="host"
            localName={profile?.displayName || 'PLAYER 1'}
            opponentName={`CPU-${activeGame.difficulty.toUpperCase()}`}
            bestOf={activeGame.bestOf}
            aiDifficulty={activeGame.difficulty}
            onExit={() => setActiveGame(null)}
          />
        )
      ) : (
        <>
          {/* RETRO 90s HEADER */}
          <header
            style={{
              background: '#090e21',
              borderBottom: '3px solid var(--neon-pink)',
              padding: '14px 20px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 14,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <div className="pixel-title" style={{ fontSize: 16, color: 'var(--neon-cyan)' }}>
                PING PONG &apos;94 <span style={{ color: 'var(--neon-pink)' }}>// P2P 3D</span>
              </div>
              <div style={{ color: 'var(--neon-green)', fontSize: 18, marginTop: 4 }}>
                VITE + REACT + THREE.JS + FIREBASE RTDB/AUTH + WEBRTC VIRTUAL ARENA
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                className={`retro-btn ${scanlines ? 'retro-btn-amber' : 'retro-btn-dark'}`}
                style={{ fontSize: 9, padding: '7px 10px' }}
                onClick={() => {
                  retroAudio.play('click');
                  setScanlines((s) => !s);
                }}
              >
                CRT: {scanlines ? 'ON' : 'OFF'}
              </button>
              {!hasEnvFirebase && (
                <button
                  className="retro-btn retro-btn-dark"
                  style={{ fontSize: 9, padding: '7px 10px' }}
                  onClick={() => {
                    retroAudio.play('click');
                    setShowConfigModal(true);
                  }}
                >
                  SYSTEM CONFIG
                </button>
              )}
            </div>
          </header>

          <LobbyPanel
            firebaseReady={firebaseReady}
            showConfigButton={!hasEnvFirebase}
            authUser={authUser}
            profile={profile}
            onOpenConfig={() => setShowConfigModal(true)}
            onStartP2PMatch={(room, role) => setActiveGame({ mode: 'p2p', room, role })}
            onStartAIMatch={(difficulty, bestOf) =>
              setActiveGame({ mode: 'ai', difficulty, bestOf })
            }
          />
        </>
      )}

      {showConfigModal && (
        <FirebaseConfigModal
          onClose={() => setShowConfigModal(false)}
          onConfigured={() => {
            const ready = isFirebaseConfigured();
            setFirebaseReady(ready);
            if (!ready) {
              setAuthUser(null);
              setProfile(null);
            }
            setConfigVersion((v) => v + 1);
          }}
        />
      )}
    </div>
  );
}

export default App;

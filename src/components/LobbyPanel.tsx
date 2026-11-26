import { useEffect, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  logoutUser,
  searchUsersByEmail,
  signInWithEmail,
  signInWithGoogle,
  signUpWithEmail,
  subscribeOnlineUsers,
} from '../firebase/userService';
import {
  acceptChallenge,
  cancelChallenge,
  declineChallenge,
  sendChallenge,
  subscribeIncomingChallenges,
  subscribeMatchRoom,
  subscribeOutgoingChallenge,
} from '../firebase/matchmaking';
import { retroAudio } from '../audio/retroAudio';
import type {
  ActiveMatchRoom,
  AIDifficulty,
  MatchChallenge,
  PlayerRole,
  UserProfile,
} from '../types/game';

interface LobbyPanelProps {
  firebaseReady: boolean;
  showConfigButton?: boolean;
  authUser: User | null;
  profile: UserProfile | null;
  onOpenConfig: () => void;
  onStartP2PMatch: (room: ActiveMatchRoom, role: PlayerRole) => void;
  onStartAIMatch: (difficulty: AIDifficulty, bestOf: 3 | 5) => void;
}

export function LobbyPanel({
  firebaseReady,
  showConfigButton = true,
  authUser,
  profile,
  onOpenConfig,
  onStartP2PMatch,
  onStartAIMatch,
}: LobbyPanelProps) {
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  const [searchEmail, setSearchEmail] = useState('');
  const [players, setPlayers] = useState<UserProfile[]>([]);
  const [searching, setSearching] = useState(false);
  const [bestOf, setBestOf] = useState<3 | 5>(5);
  const [aiDifficulty, setAiDifficulty] = useState<AIDifficulty>('medium');

  const [incomingChallenges, setIncomingChallenges] = useState<MatchChallenge[]>([]);
  const [outgoingChallenge, setOutgoingChallenge] = useState<MatchChallenge | null>(null);
  const [lobbyMessage, setLobbyMessage] = useState('');

  // Subscribe to online players when signed in & search is empty
  useEffect(() => {
    if (!firebaseReady || !authUser) return;
    if (searchEmail.trim().length > 0) return;

    const unsub = subscribeOnlineUsers(authUser.uid, (list) => {
      setPlayers(list);
    });
    return () => unsub();
  }, [firebaseReady, authUser, searchEmail]);

  // Subscribe to incoming challenges
  useEffect(() => {
    if (!firebaseReady || !authUser) return;
    const unsub = subscribeIncomingChallenges(authUser.uid, (list) => {
      if (list.length > 0) {
        retroAudio.play('point');
      }
      setIncomingChallenges(list);
    });
    return () => unsub();
  }, [firebaseReady, authUser]);

  // Watch outgoing challenge acceptance -> launch match as host
  useEffect(() => {
    if (!outgoingChallenge) return;
    const unsubChallenge = subscribeOutgoingChallenge(
      outgoingChallenge.toUid,
      outgoingChallenge.id,
      (updated) => {
        if (!updated) return;
        if (updated.status === 'declined') {
          retroAudio.play('fault');
          setLobbyMessage(`${updated.toEmail} chaqiruvni rad etdi.`);
          setOutgoingChallenge(null);
        } else if (updated.status === 'cancelled') {
          setOutgoingChallenge(null);
        } else if (updated.status === 'accepted') {
          retroAudio.play('win');
        }
      }
    );

    const unsubRoom = subscribeMatchRoom(outgoingChallenge.matchId, (room) => {
      if (room && room.hostUid === profile?.uid) {
        setOutgoingChallenge(null);
        onStartP2PMatch(room, 'host');
      }
    });

    return () => {
      unsubChallenge();
      unsubRoom();
    };
  }, [outgoingChallenge, profile?.uid, onStartP2PMatch]);

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    retroAudio.play('click');
    setAuthError('');
    setAuthLoading(true);
    try {
      if (authMode === 'register') {
        await signUpWithEmail(email, password, nickname);
      } else {
        await signInWithEmail(email, password);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kirishda xatolik';
      setAuthError(msg);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    retroAudio.play('click');
    setAuthError('');
    setAuthLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google orqali kirishda xatolik';
      setAuthError(msg);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSearch = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!authUser) return;
    retroAudio.play('click');
    setSearching(true);
    setLobbyMessage('');
    try {
      const found = await searchUsersByEmail(searchEmail, authUser.uid);
      setPlayers(found);
      if (found.length === 0) {
        setLobbyMessage(`"${searchEmail}" bo'yicha o'yinchi topilmadi.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Qidiruvda xatolik';
      setLobbyMessage(msg);
    } finally {
      setSearching(false);
    }
  };

  const handleChallenge = async (target: UserProfile) => {
    if (!profile) return;
    retroAudio.play('click');
    setLobbyMessage('');
    try {
      const ch = await sendChallenge(profile, target, bestOf);
      setOutgoingChallenge(ch);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Chaqiruv yuborishda xatolik';
      setLobbyMessage(msg);
    }
  };

  const handleAccept = async (challenge: MatchChallenge) => {
    if (!profile) return;
    retroAudio.play('win');
    try {
      const room = await acceptChallenge(challenge, profile);
      onStartP2PMatch(room, 'guest');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Qabul qilishda xatolik';
      setLobbyMessage(msg);
    }
  };

  const handleDecline = async (challenge: MatchChallenge) => {
    retroAudio.play('click');
    await declineChallenge(challenge).catch(() => {});
  };

  return (
    <div style={{ maxWidth: 1120, margin: '0 auto', padding: '18px 16px 40px' }}>
      {/* INCOMING CHALLENGE BANNER */}
      {incomingChallenges.length > 0 && (
        <div
          className="retro-box-amber"
          style={{ padding: 16, marginBottom: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}
        >
          <div>
            <div className="pixel-title blink-retro" style={{ fontSize: 12, color: 'var(--neon-amber)' }}>
              YANGI CHAQIRUV KELDI!
            </div>
            <div style={{ marginTop: 6, fontSize: 22 }}>
              <strong>{incomingChallenges[0].fromName}</strong> ({incomingChallenges[0].fromEmail}) sizni{' '}
              <span style={{ color: 'var(--neon-cyan)' }}>BO{incomingChallenges[0].bestOf}</span> o&apos;yinga chaqirdi!
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="retro-btn retro-btn-green" onClick={() => handleAccept(incomingChallenges[0])}>
              QABUL QILISH
            </button>
            <button className="retro-btn retro-btn-danger" onClick={() => handleDecline(incomingChallenges[0])}>
              RAD ETISH
            </button>
          </div>
        </div>
      )}

      {/* OUTGOING CHALLENGE WAITING BANNER */}
      {outgoingChallenge && (
        <div
          className="retro-box"
          style={{ padding: 14, marginBottom: 18, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}
        >
          <div>
            <span className="pixel-title blink-retro" style={{ fontSize: 11, color: 'var(--neon-cyan)' }}>
              CHAQIRUV YUBORILDI...
            </span>{' '}
            <span style={{ marginLeft: 8 }}>
              {outgoingChallenge.toEmail} javobi kutilmoqda (BO{outgoingChallenge.bestOf})
            </span>
          </div>
          <button
            className="retro-btn retro-btn-danger"
            onClick={() => {
              cancelChallenge(outgoingChallenge).catch(() => {});
              setOutgoingChallenge(null);
            }}
          >
            BEKOR QILISH
          </button>
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(330px, 1fr))',
          gap: 18,
          alignItems: 'start',
        }}
      >
        {/* LEFT COLUMN: AUTH / PROFILE + SOLO AI */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="retro-box" style={{ padding: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 className="pixel-title" style={{ margin: 0, fontSize: 12, color: 'var(--neon-cyan)' }}>
                {authUser ? 'O\'YINCHI PROFILI' : 'TIZIMGA KIRISH (AUTH)'}
              </h2>
              {showConfigButton && (
                <button className="retro-btn retro-btn-dark" style={{ fontSize: 9, padding: '6px 9px' }} onClick={onOpenConfig}>
                  FIREBASE SOZLASH
                </button>
              )}
            </div>

            {!firebaseReady ? (
              <div className="retro-inset" style={{ padding: 14 }}>
                <div style={{ color: 'var(--neon-amber)', marginBottom: 8 }}>
                  [!] Firebase RTDB/Auth hali ulanmagan.
                </div>
                <p style={{ margin: '0 0 12px', color: 'var(--text-dim)', fontSize: 19 }}>
                  P2P onlayn o&apos;ynash va email orqali raqib topish uchun Firebase config kiriting, yoki hoziroq CPU AI bilan mashq qiling!
                </p>
                <button className="retro-btn retro-btn-amber" onClick={onOpenConfig}>
                  FIREBASE CONFIG KIRITISH
                </button>
              </div>
            ) : authUser && profile ? (
              <div>
                <div className="retro-inset" style={{ padding: 12, marginBottom: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="status-dot online" />
                    <strong style={{ color: 'var(--neon-green)', fontSize: 24 }}>{profile.displayName}</strong>
                  </div>
                  <div style={{ color: 'var(--neon-cyan)', marginTop: 4 }}>{profile.email}</div>
                  <div style={{ marginTop: 8, display: 'flex', gap: 14, color: 'var(--text-dim)' }}>
                    <span>G&apos;ALABA: <strong style={{ color: 'var(--neon-green)' }}>{profile.wins}</strong></span>
                    <span>MAG&apos;LUBIYAT: <strong style={{ color: 'var(--neon-pink)' }}>{profile.losses}</strong></span>
                  </div>
                </div>
                <button
                  className="retro-btn retro-btn-danger"
                  onClick={() => {
                    retroAudio.play('click');
                    logoutUser(authUser.uid).catch(() => {});
                  }}
                >
                  CHIQISH (LOGOUT)
                </button>
              </div>
            ) : (
              <form onSubmit={handleAuthSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className={`retro-btn ${authMode === 'login' ? 'retro-btn-amber' : 'retro-btn-dark'}`}
                    onClick={() => setAuthMode('login')}
                  >
                    KIRISH
                  </button>
                  <button
                    type="button"
                    className={`retro-btn ${authMode === 'register' ? 'retro-btn-amber' : 'retro-btn-dark'}`}
                    onClick={() => setAuthMode('register')}
                  >
                    RO&apos;YXATDAN O&apos;TISH
                  </button>
                </div>

                {authMode === 'register' && (
                  <input
                    className="retro-input"
                    type="text"
                    placeholder="Nikneym (ixtiyoriy)"
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                  />
                )}
                <input
                  className="retro-input"
                  type="email"
                  required
                  placeholder="Email manzil (player@mail.com)"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <input
                  className="retro-input"
                  type="password"
                  required
                  minLength={6}
                  placeholder="Parol (kamida 6 belgi)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />

                {authError && <div style={{ color: 'var(--neon-red)', fontSize: 18 }}>[ERR] {authError}</div>}

                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <button type="submit" className="retro-btn retro-btn-green" disabled={authLoading}>
                    {authLoading ? 'KUTING...' : authMode === 'login' ? 'KIRISH' : "RO'YXATDAN O'TISH"}
                  </button>
                  <button
                    type="button"
                    className="retro-btn retro-btn-pink"
                    disabled={authLoading}
                    onClick={handleGoogleSignIn}
                  >
                    GOOGLE BILAN KIRISH
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* SOLO PRACTICE VS '94 CPU AI */}
          <div className="retro-box" style={{ padding: 18, borderColor: 'var(--neon-pink)' }}>
            <h2 className="pixel-title" style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--neon-pink)' }}>
              ARCADE MASHQ // VS CPU &apos;94
            </h2>
            <p style={{ margin: '0 0 12px', color: 'var(--text-dim)', fontSize: 19 }}>
              Raqib kutmasdan hoziroq real ITTF qoidalari bilan 3D kompyuter raqibga qarshi o&apos;ynang!
            </p>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ color: 'var(--text-dim)' }}>DARAJA:</span>
              {(['easy', 'medium', 'hard'] as AIDifficulty[]).map((d) => (
                <button
                  key={d}
                  className={`retro-btn ${aiDifficulty === d ? 'retro-btn-amber' : 'retro-btn-dark'}`}
                  style={{ fontSize: 9, padding: '6px 9px' }}
                  onClick={() => {
                    retroAudio.play('click');
                    setAiDifficulty(d);
                  }}
                >
                  {d === 'easy' ? 'OSON' : d === 'medium' ? "O'RTA" : 'QIYIN'}
                </button>
              ))}
            </div>
            <button
              className="retro-btn retro-btn-pink"
              onClick={() => {
                retroAudio.play('click');
                onStartAIMatch(aiDifficulty, bestOf);
              }}
            >
              CPU BILAN O&apos;YINNI BOSHLASH
            </button>
          </div>
        </div>

        {/* RIGHT COLUMN: EMAIL OPPONENT SEARCH + REAL ITTF RULES */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <div className="retro-box" style={{ padding: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <h2 className="pixel-title" style={{ margin: 0, fontSize: 12, color: 'var(--neon-green)' }}>
                RAQIB QIDIRISH (EMAIL)
              </h2>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 17, color: 'var(--text-dim)' }}>FORMAT:</span>
                {([3, 5] as const).map((bo) => (
                  <button
                    key={bo}
                    className={`retro-btn ${bestOf === bo ? 'retro-btn-amber' : 'retro-btn-dark'}`}
                    style={{ fontSize: 9, padding: '5px 8px' }}
                    onClick={() => {
                      retroAudio.play('click');
                      setBestOf(bo);
                    }}
                  >
                    BO{bo}
                  </button>
                ))}
              </div>
            </div>

            {!firebaseReady || !authUser ? (
              <div className="retro-inset" style={{ padding: 16, color: 'var(--text-dim)' }}>
                Email orqali raqib qidirish va P2P chaqiruv yuborish uchun avval Firebase&apos;ni ulang va tizimga kiring.
              </div>
            ) : (
              <>
                <form onSubmit={handleSearch} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                  <input
                    className="retro-input"
                    type="text"
                    placeholder="Raqib emailini kiriting (masalan: ali@gmail.com)..."
                    value={searchEmail}
                    onChange={(e) => setSearchEmail(e.target.value)}
                  />
                  <button type="submit" className="retro-btn" disabled={searching}>
                    {searching ? '...' : 'QIDIRISH'}
                  </button>
                </form>

                {lobbyMessage && (
                  <div style={{ color: 'var(--neon-amber)', marginBottom: 8 }}>{lobbyMessage}</div>
                )}

                <div
                  className="retro-inset"
                  style={{
                    maxHeight: 280,
                    overflowY: 'auto',
                    padding: 8,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  {players.length === 0 ? (
                    <div style={{ padding: 14, color: 'var(--text-dim)', textAlign: 'center' }}>
                      Hozircha boshqa ro&apos;yxatdan o&apos;tgan o&apos;yinchilar topilmadi.
                    </div>
                  ) : (
                    players.map((p) => (
                      <div
                        key={p.uid}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                          padding: '8px 10px',
                          background: '#0f172a',
                          border: '1px solid #334155',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span className={`status-dot ${p.online ? 'online' : 'offline'}`} />
                            <strong style={{ color: p.online ? 'var(--neon-green)' : '#cbd5e1' }}>
                              {p.displayName}
                            </strong>
                            <span style={{ fontSize: 16, color: p.online ? 'var(--neon-green)' : '#64748b' }}>
                              [{p.online ? 'ONLINE' : 'OFFLINE'}]
                            </span>
                          </div>
                          <div style={{ color: 'var(--neon-cyan)', fontSize: 18 }}>{p.email}</div>
                          <div style={{ color: 'var(--text-dim)', fontSize: 16 }}>
                            W:{p.wins || 0} / L:{p.losses || 0}
                          </div>
                        </div>

                        <button
                          className="retro-btn retro-btn-green"
                          disabled={Boolean(outgoingChallenge)}
                          onClick={() => handleChallenge(p)}
                        >
                          CHALLENGE
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>

          {/* REAL ITTF RULES CARD */}
          <div className="retro-box" style={{ padding: 16, borderColor: 'var(--neon-amber)' }}>
            <h3 className="pixel-title" style={{ margin: '0 0 10px', fontSize: 11, color: 'var(--neon-amber)' }}>
              REAL ITTF STOL TENNISI QOIDALARI
            </h3>
            <ul style={{ margin: 0, paddingLeft: 20, color: 'var(--text-dim)', fontSize: 19, lineHeight: 1.35 }}>
              <li>Har bir partiya <strong style={{ color: '#fff' }}>11 ochko</strong>gacha (2 ochko farq bilan g&apos;alaba).</li>
              <li><strong style={{ color: 'var(--neon-amber)' }}>10-10 (DEUCE)</strong> da servis har 1 ochkoda almashadi, oddiy holatda har 2 ochkoda.</li>
              <li><strong style={{ color: 'var(--neon-cyan)' }}>Servis qoidasi:</strong> To&apos;p avval o&apos;z stolingizga, keyin to&apos;r ustidan o&apos;tib raqib stoliga tegishi shart!</li>
              <li><strong style={{ color: 'var(--neon-green)' }}>LET:</strong> Servisda to&apos;p to&apos;rga tegib raqib stoliga tushsa — qayta servis!</li>
              <li>Stolga sakramasdan to&apos;pni urish (<strong style={{ color: 'var(--neon-pink)' }}>Volley</strong>) — qoidabuzarlik, ochko raqibga beriladi.</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

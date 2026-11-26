import { useCallback, useEffect, useRef, useState } from 'react';
import { ArenaScene } from '../game/ArenaScene';
import {
  GUEST_PADDLE_Z,
  HOST_PADDLE_Z,
  PADDLE_MAX_X,
  PADDLE_MAX_Y,
  PADDLE_MIN_Y,
  POINT_PAUSE_DURATION,
  SERVE_TOSS_DURATION,
  TABLE_Y,
} from '../game/constants';
import {
  checkSweptPaddleHit,
  clamp,
  computeReturnShot,
  computeServeLaunch,
  createDefaultPaddle,
  createWaitingBall,
  stepBallPhysics,
  updateAIPaddle,
} from '../game/physics';
import { awardPointToScore, createInitialScore } from '../game/rulesEngine';
import { P2PConnection, type FastPacket, type ReliablePacket } from '../webrtc/p2pConnection';
import { syncScoreToRTDB, updateMatchStatus } from '../firebase/matchmaking';
import { recordMatchStats } from '../firebase/userService';
import { retroAudio } from '../audio/retroAudio';
import type {
  ActiveMatchRoom,
  AIDifficulty,
  CameraMode,
  GameMode,
  MatchPhase,
  P2PConnectionStatus,
  PlayerRole,
  PointAnnouncement,
  ScoreState,
} from '../types/game';

interface TableTennisArenaProps {
  mode: GameMode;
  role: PlayerRole;
  room?: ActiveMatchRoom;
  localName: string;
  opponentName: string;
  bestOf: 3 | 5;
  aiDifficulty?: AIDifficulty;
  onExit: () => void;
}

const TAUNTS = ['AJOYIB ZARBA!', 'GG!', 'TAYYOR BO\'L!', 'OH NO!', 'SMASH!'];

export function TableTennisArena({
  mode,
  role,
  room,
  localName,
  opponentName,
  bestOf,
  aiDifficulty = 'medium',
  onExit,
}: TableTennisArenaProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<ArenaScene | null>(null);
  const p2pRef = useRef<P2PConnection | null>(null);

  const [score, setScore] = useState<ScoreState>(() => createInitialScore(bestOf, 'host'));
  const [phase, setPhase] = useState<MatchPhase>('WAITING_SERVE');
  const [announcement, setAnnouncement] = useState<PointAnnouncement | null>(null);
  const [p2pStatus, setP2pStatus] = useState<P2PConnectionStatus>(mode === 'p2p' ? 'signaling' : 'connected');
  const [rttMs, setRttMs] = useState<number>(0);
  const [cameraMode, setCameraMode] = useState<CameraMode>('classic');
  const [muted, setMuted] = useState<boolean>(retroAudio.isMuted());
  const [tauntBanner, setTauntBanner] = useState<string | null>(null);
  const [rematchWaiting, setRematchWaiting] = useState(false);

  const hostName = role === 'host' ? localName : opponentName;
  const guestName = role === 'guest' ? localName : opponentName;

  // Mutable simulation refs for 60fps/120Hz loop
  const simRef = useRef({
    score: createInitialScore(bestOf, 'host'),
    phase: 'WAITING_SERVE' as MatchPhase,
    ball: createWaitingBall('host', createDefaultPaddle('host')),
    hostPaddle: createDefaultPaddle('host'),
    guestPaddle: createDefaultPaddle('guest'),
    localTargetX: 0,
    localTargetY: TABLE_Y + 0.18,
    mouseNormX: 0,
    mouseNormY: 0,
    serveTossTimer: 0,
    pauseTimer: 0,
    lastScoredWinner: null as PlayerRole | 'let' | null,
    seq: 0,
    statsRecorded: false,
    guestHitCooldown: 0,
  });

  // Helper to sync score & phase to UI and P2P guest
  const broadcastStateSync = useCallback(
    (nextScore: ScoreState, nextPhase: MatchPhase, ann: PointAnnouncement | null = null) => {
      setScore(nextScore);
      setPhase(nextPhase);
      if (ann) setAnnouncement(ann);
      sceneRef.current?.updateScoreboardTexture(nextScore, hostName, guestName);

      if (mode === 'p2p' && role === 'host') {
        p2pRef.current?.sendReliable({
          type: 'STATE_SYNC',
          score: nextScore,
          phase: nextPhase,
          announcement: ann,
        });
        if (room) {
          syncScoreToRTDB(room.matchId, nextScore).catch(() => {});
        }
      }
    },
    [mode, role, room, hostName, guestName]
  );

  const startServeToss = useCallback(
    (server: PlayerRole) => {
      const s = simRef.current;
      if (s.phase !== 'WAITING_SERVE') return;
      s.phase = 'SERVE_TOSS';
      s.serveTossTimer = SERVE_TOSS_DURATION;
      s.ball.vel = { x: 0, y: 1.55, z: 0 };
      s.ball.lastHitter = server;
      s.ball.bouncesOnHost = 0;
      s.ball.bouncesOnGuest = 0;
      s.ball.touchedNetSinceHit = false;
      setAnnouncement(null);
      broadcastStateSync(s.score, 'SERVE_TOSS', null);
    },
    [broadcastStateSync]
  );

  // Trigger serve
  const triggerServe = useCallback(() => {
    const s = simRef.current;
    if (s.phase !== 'WAITING_SERVE') return;
    if (s.score.server !== role && !(mode === 'ai' && s.score.server === 'host')) return;

    if (mode === 'p2p' && role === 'guest') {
      p2pRef.current?.sendReliable({ type: 'SERVE_TRIGGER', paddle: { ...s.guestPaddle } });
      return;
    }

    startServeToss('host' === s.score.server ? 'host' : 'guest');
  }, [mode, role, startServeToss]);

  const resetMatch = useCallback(() => {
    const s = simRef.current;
    const freshScore = createInitialScore(bestOf, 'host');
    s.score = freshScore;
    s.phase = 'WAITING_SERVE';
    s.hostPaddle = createDefaultPaddle('host');
    s.guestPaddle = createDefaultPaddle('guest');
    s.ball = createWaitingBall('host', s.hostPaddle);
    s.statsRecorded = false;
    setAnnouncement(null);
    setRematchWaiting(false);
    broadcastStateSync(freshScore, 'WAITING_SERVE', null);
  }, [bestOf, broadcastStateSync]);

  // Setup Three.js scene
  useEffect(() => {
    if (!mountRef.current) return;
    const arena = new ArenaScene(mountRef.current);
    arena.setLocalRole(role);
    arena.updateScoreboardTexture(simRef.current.score, hostName, guestName);
    sceneRef.current = arena;

    return () => {
      arena.dispose();
      sceneRef.current = null;
    };
  }, [role, hostName, guestName]);

  useEffect(() => {
    sceneRef.current?.setCameraMode(cameraMode);
  }, [cameraMode]);

  // Setup WebRTC P2P connection when in P2P mode
  useEffect(() => {
    if (mode !== 'p2p' || !room) return;

    const p2p = new P2PConnection({
      matchId: room.matchId,
      role,
      onStatus: (status) => {
        setP2pStatus(status);
        if (status === 'connected' && role === 'host') {
          updateMatchStatus(room.matchId, 'playing').catch(() => {});
          broadcastStateSync(simRef.current.score, simRef.current.phase, null);
        }
      },
      onLatency: (ms) => setRttMs(ms),
      onFastPacket: (pkt: FastPacket) => {
        const s = simRef.current;
        if (pkt.type === 'PADDLE' && role === 'host') {
          s.guestPaddle = pkt.paddle;
        } else if (pkt.type === 'WORLD' && role === 'guest') {
          s.ball = pkt.ball;
          s.hostPaddle = pkt.hostPaddle;
          s.phase = pkt.phase;
        }
      },
      onReliablePacket: (pkt: ReliablePacket) => {
        const s = simRef.current;
        if (pkt.type === 'SERVE_TRIGGER' && role === 'host') {
          if (s.phase === 'WAITING_SERVE' && s.score.server === 'guest') {
            s.guestPaddle = pkt.paddle;
            startServeToss('guest');
          }
        } else if (pkt.type === 'GUEST_HIT' && role === 'host') {
          if (
            s.phase === 'RALLY' &&
            s.ball.lastHitter === 'host' &&
            s.ball.pos.z < -0.15 &&
            s.ball.bouncesOnGuest >= 1
          ) {
            s.guestPaddle = pkt.paddle;
            s.ball.pos = pkt.ballPos;
            s.ball.vel = pkt.ballVel;
            s.ball.spin = pkt.spin;
            s.ball.lastHitter = 'guest';
            s.ball.bouncesOnHost = 0;
            s.ball.bouncesOnGuest = 0;
            s.ball.touchedNetSinceHit = false;
            retroAudio.play('hit');
            sceneRef.current?.triggerHitSpark(pkt.ballPos, 0x38bdf8);
          }
        } else if (pkt.type === 'STATE_SYNC' && role === 'guest') {
          s.score = pkt.score;
          s.phase = pkt.phase;
          setScore(pkt.score);
          setPhase(pkt.phase);
          if (pkt.announcement !== undefined) {
            setAnnouncement(pkt.announcement);
          }
          sceneRef.current?.updateScoreboardTexture(pkt.score, hostName, guestName);
        } else if (pkt.type === 'SOUND_EVENT') {
          retroAudio.play(pkt.sound);
        } else if (pkt.type === 'CHAT_TAUNT') {
          retroAudio.play('click');
          setTauntBanner(`${opponentName}: ${pkt.text}`);
          setTimeout(() => setTauntBanner(null), 2600);
        } else if (pkt.type === 'REMATCH_REQUEST') {
          if (role === 'host') {
            resetMatch();
            p2p.sendReliable({ type: 'REMATCH_ACCEPT' });
          }
        } else if (pkt.type === 'REMATCH_ACCEPT') {
          setRematchWaiting(false);
          setAnnouncement(null);
        }
      },
    });

    p2pRef.current = p2p;
    p2p.start().catch(() => setP2pStatus('failed'));

    return () => {
      p2p.destroy();
      p2pRef.current = null;
    };
  }, [mode, role, room, hostName, guestName, opponentName, broadcastStateSync, startServeToss, resetMatch]);

  // Keyboard shortcuts (Space to serve, 1/2/3 camera)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        triggerServe();
      } else if (e.key === '1') {
        setCameraMode('classic');
      } else if (e.key === '2') {
        setCameraMode('arcade');
      } else if (e.key === '3') {
        setCameraMode('broadcast');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [triggerServe]);

  // Main 60Hz render + 120Hz physics loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let netTickAccum = 0;

    const tick = (now: number) => {
      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const dt = Math.min(rawDt, 0.05);

      const s = simRef.current;
      s.guestHitCooldown = Math.max(0, s.guestHitCooldown - dt);

      // 1. Update local paddle from pointer position + velocity
      const localPaddle = role === 'host' ? s.hostPaddle : s.guestPaddle;
      const baseZ = role === 'host' ? HOST_PADDLE_Z : GUEST_PADDLE_Z;
      const prevX = localPaddle.x;
      const prevY = localPaddle.y;
      const prevZ = localPaddle.z;

      const smooth = 1 - Math.exp(-26 * dt);
      localPaddle.x += (s.localTargetX - localPaddle.x) * smooth;
      localPaddle.y += (s.localTargetY - localPaddle.y) * smooth;

      // Subtle forward reach when cursor moves higher on screen
      const side = role === 'host' ? 1 : -1;
      const reachZ = baseZ - side * clamp(-s.mouseNormY * 0.25, -0.18, 0.34);
      localPaddle.z += (reachZ - localPaddle.z) * smooth;

      const invDt = dt > 0 ? 1 / dt : 60;
      localPaddle.vx = (localPaddle.x - prevX) * invDt;
      localPaddle.vy = (localPaddle.y - prevY) * invDt;
      localPaddle.vz = (localPaddle.z - prevZ) * invDt;
      localPaddle.rotZ = clamp(-localPaddle.vx * 0.05 * side, -0.5, 0.5);
      localPaddle.rotX = clamp(localPaddle.vz * 0.04 * side, -0.35, 0.35);

      // 2. Host (or AI Host) authoritative simulation
      const isAuthority = mode === 'ai' || role === 'host';

      if (isAuthority) {
        if (mode === 'ai') {
          updateAIPaddle(s.guestPaddle, s.ball, s.phase, aiDifficulty, dt);
          if (s.phase === 'WAITING_SERVE' && s.score.server === 'guest') {
            s.pauseTimer += dt;
            if (s.pauseTimer > 0.75) {
              s.pauseTimer = 0;
              startServeToss('guest');
            }
          }
        }

        if (s.phase === 'WAITING_SERVE') {
          const serverPaddle = s.score.server === 'host' ? s.hostPaddle : s.guestPaddle;
          const waitBall = createWaitingBall(s.score.server, serverPaddle);
          s.ball.pos.x = waitBall.pos.x;
          s.ball.pos.y = waitBall.pos.y;
          s.ball.pos.z = waitBall.pos.z;
        } else if (s.phase === 'SERVE_TOSS') {
          s.serveTossTimer -= dt;
          stepBallPhysics(s.ball, 'SERVE_TOSS', s.hostPaddle, s.guestPaddle, dt);
          if (s.serveTossTimer <= 0) {
            const server = s.score.server;
            const serverPaddle = server === 'host' ? s.hostPaddle : s.guestPaddle;
            const launch = computeServeLaunch(server, s.ball.pos, serverPaddle);
            s.ball.vel = launch.vel;
            s.ball.spin = launch.spin;
            s.ball.lastHitter = server;
            s.ball.bouncesOnHost = 0;
            s.ball.bouncesOnGuest = 0;
            s.ball.touchedNetSinceHit = false;
            s.phase = 'SERVE_FLIGHT_OWN';
            retroAudio.play('hit');
            sceneRef.current?.triggerHitSpark(s.ball.pos, 0xfacc15);
            if (mode === 'p2p') {
              p2pRef.current?.sendReliable({ type: 'SOUND_EVENT', sound: 'hit' });
            }
          }
        } else if (s.phase === 'POINT_PAUSE') {
          s.pauseTimer -= dt;
          if (s.pauseTimer <= 0) {
            if (s.score.winner) {
              s.phase = 'MATCH_OVER';
              broadcastStateSync(s.score, 'MATCH_OVER', null);
            } else {
              s.phase = 'WAITING_SERVE';
              const serverPaddle = s.score.server === 'host' ? s.hostPaddle : s.guestPaddle;
              s.ball = createWaitingBall(s.score.server, serverPaddle);
              setAnnouncement(null);
              broadcastStateSync(s.score, 'WAITING_SERVE', null);
            }
          }
        } else if (
          s.phase === 'SERVE_FLIGHT_OWN' ||
          s.phase === 'SERVE_FLIGHT_OPP' ||
          s.phase === 'RALLY'
        ) {
          // 2 substeps for crisp collision accuracy
          const subSteps = 2;
          const subDt = dt / subSteps;
          for (let i = 0; i < subSteps; i++) {
            const res = stepBallPhysics(s.ball, s.phase, s.hostPaddle, s.guestPaddle, subDt);
            s.phase = res.nextPhase;

            for (const ev of res.events) {
              if (ev.type === 'SOUND') {
                retroAudio.play(ev.sound);
                if (mode === 'p2p') {
                  p2pRef.current?.sendReliable({ type: 'SOUND_EVENT', sound: ev.sound });
                }
              } else if (ev.type === 'HIT') {
                sceneRef.current?.triggerHitSpark(ev.pos, ev.by === 'host' ? 0xff4d6d : 0x38bdf8);
              } else if (ev.type === 'POINT') {
                s.phase = 'POINT_PAUSE';
                s.pauseTimer = POINT_PAUSE_DURATION;

                let nextScore = s.score;
                let matchWon: PlayerRole | null = null;
                let setWon: PlayerRole | null = null;

                if (ev.winner !== 'let') {
                  const awarded = awardPointToScore(s.score, ev.winner);
                  nextScore = awarded.next;
                  setWon = awarded.setWon;
                  matchWon = awarded.matchWon;
                  s.score = nextScore;
                }

                const ann: PointAnnouncement = {
                  id: Date.now(),
                  winner: ev.winner,
                  reasonUz: matchWon
                    ? `${matchWon === 'host' ? hostName : guestName} G'ALABA QOZONDI!`
                    : setWon
                      ? `${setWon === 'host' ? hostName : guestName} PARTIYANI YUTDI!`
                      : ev.reasonUz,
                  subTextUz: ev.subTextUz,
                };

                const sfx =
                  ev.winner === 'let'
                    ? 'let'
                    : matchWon
                      ? 'win'
                      : ev.winner === role
                        ? 'point'
                        : 'fault';
                retroAudio.play(sfx);
                if (mode === 'p2p') {
                  p2pRef.current?.sendReliable({
                    type: 'SOUND_EVENT',
                    sound: ev.winner === 'let' ? 'let' : matchWon ? 'win' : 'point',
                  });
                }

                broadcastStateSync(nextScore, 'POINT_PAUSE', ann);

                if (matchWon && mode === 'p2p' && room && !s.statsRecorded) {
                  s.statsRecorded = true;
                  const winnerUid = matchWon === 'host' ? room.hostUid : room.guestUid;
                  const loserUid = matchWon === 'host' ? room.guestUid : room.hostUid;
                  recordMatchStats(winnerUid, loserUid).catch(() => {});
                  updateMatchStatus(room.matchId, 'finished').catch(() => {});
                }
                break;
              }
            }
            if (s.phase === 'POINT_PAUSE') break;
          }
        }
      } else {
        // Guest client-side hit assist during rally for 0ms paddle feel
        if (
          s.phase === 'RALLY' &&
          s.ball.lastHitter === 'host' &&
          s.ball.bouncesOnGuest >= 1 &&
          s.guestHitCooldown <= 0
        ) {
          const prevBall = {
            x: s.ball.pos.x - s.ball.vel.x * dt,
            y: s.ball.pos.y - s.ball.vel.y * dt,
            z: s.ball.pos.z - s.ball.vel.z * dt,
          };
          if (checkSweptPaddleHit(prevBall, s.ball.pos, s.guestPaddle)) {
            s.guestHitCooldown = 0.25;
            const shot = computeReturnShot('guest', s.ball.pos, s.guestPaddle);
            s.ball.vel = shot.vel;
            s.ball.spin = shot.spin;
            s.ball.lastHitter = 'guest';
            s.ball.bouncesOnHost = 0;
            s.ball.bouncesOnGuest = 0;
            retroAudio.play('hit');
            sceneRef.current?.triggerHitSpark(s.ball.pos, 0x38bdf8);
            p2pRef.current?.sendReliable({
              type: 'GUEST_HIT',
              ballPos: { ...s.ball.pos },
              ballVel: shot.vel,
              spin: shot.spin,
              paddle: { ...s.guestPaddle },
            });
          }
        }
      }

      // 3. Send fast WebRTC packets (~60Hz)
      if (mode === 'p2p') {
        netTickAccum += dt;
        if (netTickAccum >= 1 / 60) {
          netTickAccum = 0;
          s.seq += 1;
          if (role === 'host') {
            p2pRef.current?.sendFast({
              type: 'WORLD',
              ball: s.ball,
              hostPaddle: s.hostPaddle,
              phase: s.phase,
              seq: s.seq,
            });
          } else {
            p2pRef.current?.sendFast({
              type: 'PADDLE',
              paddle: s.guestPaddle,
              seq: s.seq,
            });
          }
        }
      }

      // 4. Render 3D scene
      sceneRef.current?.updateCamera(s.mouseNormX, s.mouseNormY);
      sceneRef.current?.renderFrame(s.ball, s.hostPaddle, s.guestPaddle, dt);

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [mode, role, aiDifficulty, room, hostName, guestName, broadcastStateSync, startServeToss]);

  const handlePointerMove = (clientX: number, clientY: number) => {
    const el = mountRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = clamp(((clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
    const ny = clamp(((clientY - rect.top) / rect.height) * 2 - 1, -1, 1);

    const s = simRef.current;
    s.mouseNormX = nx;
    s.mouseNormY = ny;

    // Mirror X when guest looks from -Z toward +Z so right mouse = right on screen!
    const side = role === 'host' ? 1 : -1;
    s.localTargetX = clamp(nx * side * PADDLE_MAX_X, -PADDLE_MAX_X, PADDLE_MAX_X);
    s.localTargetY = clamp(
      TABLE_Y + 0.16 - ny * 0.34,
      PADDLE_MIN_Y,
      PADDLE_MAX_Y
    );
  };

  const toggleMute = () => {
    const next = !muted;
    retroAudio.setMuted(next);
    setMuted(next);
    if (!next) retroAudio.play('click');
  };

  const handleRematch = () => {
    retroAudio.play('click');
    if (mode === 'ai') {
      resetMatch();
    } else if (role === 'host') {
      resetMatch();
      p2pRef.current?.sendReliable({ type: 'REMATCH_ACCEPT' });
    } else {
      setRematchWaiting(true);
      p2pRef.current?.sendReliable({ type: 'REMATCH_REQUEST' });
    }
  };

  const sendTaunt = (text: string) => {
    retroAudio.play('click');
    p2pRef.current?.sendReliable({ type: 'CHAT_TAUNT', text });
    setTauntBanner(`SIZ: ${text}`);
    setTimeout(() => setTauntBanner(null), 2000);
  };

  const isMyServe = phase === 'WAITING_SERVE' && score.server === role;
  const setsNeeded = Math.ceil(score.bestOf / 2);
  const isMatchPoint =
    !score.winner &&
    ((score.hostSets === setsNeeded - 1 && score.hostPoints >= 10 && score.hostPoints > score.guestPoints) ||
      (score.guestSets === setsNeeded - 1 && score.guestPoints >= 10 && score.guestPoints > score.hostPoints));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden' }}>
      {/* TOP RETRO SCOREBOARD HUD (VISIBLE TO BOTH SIDES) */}
      <div
        style={{
          background: '#090e21',
          borderBottom: '3px solid var(--neon-cyan)',
          padding: '8px 14px',
          display: 'grid',
          gridTemplateColumns: '1fr auto 1fr',
          alignItems: 'center',
          gap: 12,
          zIndex: 20,
        }}
      >
        {/* HOST SIDE */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            className="retro-inset"
            style={{
              padding: '6px 12px',
              borderColor: score.server === 'host' ? 'var(--neon-amber)' : '#334155',
              minWidth: 160,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ color: '#ff4d6d', fontWeight: 'bold', fontSize: 20 }}>
                {hostName} {role === 'host' ? '(SIZ)' : ''}
              </span>
              {score.server === 'host' && (
                <span
                  title="Servis navbati"
                  style={{
                    width: 11,
                    height: 11,
                    borderRadius: '50%',
                    background: 'var(--neon-amber)',
                    boxShadow: '0 0 8px var(--neon-amber)',
                    display: 'inline-block',
                  }}
                />
              )}
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 2, alignItems: 'center' }}>
              <span style={{ color: 'var(--text-dim)', fontSize: 16 }}>PARTIYA:</span>
              {Array.from({ length: setsNeeded }).map((_, i) => (
                <span
                  key={i}
                  style={{
                    width: 10,
                    height: 10,
                    border: '1px solid var(--neon-pink)',
                    background: i < score.hostSets ? 'var(--neon-pink)' : 'transparent',
                    display: 'inline-block',
                  }}
                />
              ))}
            </div>
          </div>

          <div
            className="led-text"
            style={{ fontSize: 28, color: 'var(--neon-green)', minWidth: 54, textAlign: 'center' }}
          >
            {String(score.hostPoints).padStart(2, '0')}
          </div>
        </div>

        {/* CENTER MATCH INFO */}
        <div style={{ textAlign: 'center' }}>
          <div className="pixel-title" style={{ fontSize: 10, color: 'var(--neon-cyan)' }}>
            SET {score.currentSet} // BO{score.bestOf}
          </div>
          <div style={{ fontSize: 17, color: 'var(--neon-amber)', marginTop: 2 }}>
            {score.isDeuce
              ? 'DEUCE (10-10)!'
              : isMatchPoint
                ? 'MATCH POINT!'
                : mode === 'p2p'
                  ? `P2P ${p2pStatus.toUpperCase()} ${rttMs > 0 ? `[${rttMs}ms]` : ''}`
                  : `CPU AI (${aiDifficulty.toUpperCase()})`}
          </div>
          {score.setHistory.length > 0 && (
            <div style={{ display: 'flex', gap: 6, justifyContent: 'center', marginTop: 2, fontSize: 15, color: '#94a3b8' }}>
              {score.setHistory.map((sh, idx) => (
                <span key={idx} style={{ background: '#1e293b', padding: '0 5px' }}>
                  {sh.host}:{sh.guest}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* GUEST SIDE */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
          <div
            className="led-text"
            style={{ fontSize: 28, color: 'var(--neon-green)', minWidth: 54, textAlign: 'center' }}
          >
            {String(score.guestPoints).padStart(2, '0')}
          </div>

          <div
            className="retro-inset"
            style={{
              padding: '6px 12px',
              borderColor: score.server === 'guest' ? 'var(--neon-amber)' : '#334155',
              minWidth: 160,
              textAlign: 'right',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
              {score.server === 'guest' && (
                <span
                  title="Servis navbati"
                  style={{
                    width: 11,
                    height: 11,
                    borderRadius: '50%',
                    background: 'var(--neon-amber)',
                    boxShadow: '0 0 8px var(--neon-amber)',
                    display: 'inline-block',
                  }}
                />
              )}
              <span style={{ color: '#38bdf8', fontWeight: 'bold', fontSize: 20 }}>
                {guestName} {role === 'guest' ? '(SIZ)' : ''}
              </span>
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 2, alignItems: 'center', justifyContent: 'flex-end' }}>
              {Array.from({ length: setsNeeded }).map((_, i) => (
                <span
                  key={i}
                  style={{
                    width: 10,
                    height: 10,
                    border: '1px solid var(--neon-cyan)',
                    background: i < score.guestSets ? 'var(--neon-cyan)' : 'transparent',
                    display: 'inline-block',
                  }}
                />
              ))}
              <span style={{ color: 'var(--text-dim)', fontSize: 16 }}>:PARTIYA</span>
            </div>
          </div>
        </div>
      </div>

      {/* 3D CANVAS AREA */}
      <div
        ref={mountRef}
        onMouseMove={(e) => handlePointerMove(e.clientX, e.clientY)}
        onTouchMove={(e) => {
          if (e.touches[0]) handlePointerMove(e.touches[0].clientX, e.touches[0].clientY);
        }}
        onClick={() => triggerServe()}
        style={{
          position: 'relative',
          flex: 1,
          cursor: 'crosshair',
          touchAction: 'none',
          overflow: 'hidden',
        }}
      >
        {/* P2P CONNECTING OVERLAY */}
        {mode === 'p2p' && p2pStatus !== 'connected' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(6, 9, 22, 0.84)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 15,
              padding: 20,
              textAlign: 'center',
            }}
          >
            <div className="retro-box" style={{ padding: 24, maxWidth: 440 }}>
              <div className="pixel-title blink-retro" style={{ fontSize: 13, color: 'var(--neon-cyan)', marginBottom: 12 }}>
                {p2pStatus === 'failed' || p2pStatus === 'disconnected'
                  ? 'P2P ALOQA UZILDI'
                  : 'WEBRTC P2P ULANMOQDA...'}
              </div>
              <p style={{ margin: '0 0 16px', color: 'var(--text-dim)' }}>
                {p2pStatus === 'signaling' && "Firebase RTDB orqali signal almashinmoqda..."}
                {p2pStatus === 'connecting' && "Raqib bilan to'g'ridan-to'g'ri P2P kanal ochilmoqda..."}
                {(p2pStatus === 'failed' || p2pStatus === 'disconnected') &&
                  "Raqib chiqib ketdi yoki tarmoq P2P ulanishni blokladi."}
              </p>
              <button className="retro-btn retro-btn-danger" onClick={onExit}>
                LOBBIGA QAYTISH
              </button>
            </div>
          </div>
        )}

        {/* SERVE PROMPT */}
        {isMyServe && (mode === 'ai' || p2pStatus === 'connected') && (
          <div
            style={{
              position: 'absolute',
              bottom: 68,
              left: '50%',
              transform: 'translateX(-50%)',
              pointerEvents: 'none',
              zIndex: 10,
            }}
          >
            <div
              className="retro-box-amber blink-retro"
              style={{ padding: '8px 18px', fontSize: 12 }}
            >
              <span className="pixel-title" style={{ color: 'var(--neon-amber)' }}>
                SERVIS BERISH UCHUN BOSING (YOKI SPACE)
              </span>
            </div>
          </div>
        )}

        {phase === 'WAITING_SERVE' && !isMyServe && (mode === 'ai' || p2pStatus === 'connected') && (
          <div
            style={{
              position: 'absolute',
              bottom: 68,
              left: '50%',
              transform: 'translateX(-50%)',
              pointerEvents: 'none',
              zIndex: 10,
            }}
          >
            <div className="retro-inset" style={{ padding: '6px 14px', color: 'var(--neon-cyan)' }}>
              RAQIB SERVIS BERMOQDA...
            </div>
          </div>
        )}

        {/* POINT / RULE ANNOUNCEMENT */}
        {announcement && (
          <div
            style={{
              position: 'absolute',
              top: '22%',
              left: '50%',
              transform: 'translateX(-50%)',
              pointerEvents: 'none',
              zIndex: 12,
              textAlign: 'center',
            }}
          >
            <div
              className="retro-box"
              style={{
                padding: '14px 24px',
                borderColor:
                  announcement.winner === 'let'
                    ? 'var(--neon-amber)'
                    : announcement.winner === role
                      ? 'var(--neon-green)'
                      : 'var(--neon-red)',
              }}
            >
              <div
                className="pixel-title"
                style={{
                  fontSize: 14,
                  color:
                    announcement.winner === 'let'
                      ? 'var(--neon-amber)'
                      : announcement.winner === role
                        ? 'var(--neon-green)'
                        : 'var(--neon-red)',
                }}
              >
                {announcement.reasonUz}
              </div>
              {announcement.subTextUz && (
                <div style={{ marginTop: 6, fontSize: 20, color: '#e2e8f0' }}>
                  {announcement.subTextUz}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAUNT TOAST */}
        {tauntBanner && (
          <div
            style={{
              position: 'absolute',
              top: 16,
              right: 16,
              zIndex: 12,
              pointerEvents: 'none',
            }}
          >
            <div className="retro-box-amber" style={{ padding: '6px 14px', color: 'var(--neon-amber)' }}>
              {tauntBanner}
            </div>
          </div>
        )}

        {/* MATCH OVER MODAL */}
        {phase === 'MATCH_OVER' && score.winner && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(6, 9, 22, 0.82)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 18,
              padding: 16,
            }}
          >
            <div className="retro-box" style={{ padding: 26, maxWidth: 460, width: '100%', textAlign: 'center' }}>
              <div
                className="pixel-title"
                style={{
                  fontSize: 18,
                  color: score.winner === role ? 'var(--neon-green)' : 'var(--neon-pink)',
                  marginBottom: 14,
                }}
              >
                {score.winner === role ? "G'ALABA! YOU WIN!" : "MAG'LUBIYAT! GAME OVER"}
              </div>
              <div style={{ fontSize: 26, marginBottom: 12 }}>
                {hostName} <strong style={{ color: 'var(--neon-amber)' }}>{score.hostSets} : {score.guestSets}</strong> {guestName}
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap', marginBottom: 20 }}>
                {score.setHistory.map((sh, i) => (
                  <span key={i} className="retro-inset" style={{ padding: '4px 10px', color: 'var(--neon-cyan)' }}>
                    {i + 1}-set: {sh.host}-{sh.guest}
                  </span>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 12, justifyContent: 'center' }}>
                <button className="retro-btn retro-btn-green" disabled={rematchWaiting} onClick={handleRematch}>
                  {rematchWaiting ? 'KUTILMOQDA...' : "QAYTA O'YNASH"}
                </button>
                <button className="retro-btn retro-btn-dark" onClick={onExit}>
                  CHIQISH
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* BOTTOM RETRO CONTROL BAR */}
      <div
        style={{
          background: '#090e21',
          borderTop: '3px solid #334155',
          padding: '6px 12px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
          zIndex: 20,
        }}
      >
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ color: 'var(--text-dim)', fontSize: 17 }}>KAMERA:</span>
          {(['classic', 'arcade', 'broadcast'] as CameraMode[]).map((cm, idx) => (
            <button
              key={cm}
              className={`retro-btn ${cameraMode === cm ? 'retro-btn-amber' : 'retro-btn-dark'}`}
              style={{ padding: '5px 8px', fontSize: 9 }}
              onClick={() => {
                retroAudio.play('click');
                setCameraMode(cm);
              }}
            >
              {idx + 1}:{cm.toUpperCase()}
            </button>
          ))}
          <button
            className={`retro-btn ${muted ? 'retro-btn-dark' : 'retro-btn-green'}`}
            style={{ padding: '5px 8px', fontSize: 9 }}
            onClick={toggleMute}
          >
            {muted ? 'OVOZ: OFF' : 'OVOZ: ON'}
          </button>
        </div>

        {mode === 'p2p' && p2pStatus === 'connected' && (
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            {TAUNTS.map((t) => (
              <button
                key={t}
                className="retro-btn retro-btn-dark"
                style={{ padding: '4px 7px', fontSize: 9 }}
                onClick={() => sendTaunt(t)}
              >
                {t}
              </button>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span style={{ color: 'var(--text-dim)', fontSize: 16 }}>
            Sichqoncha = Raketka | Click/Space = Servis
          </span>
          <button
            className="retro-btn retro-btn-danger"
            style={{ padding: '5px 10px', fontSize: 9 }}
            onClick={() => {
              retroAudio.play('click');
              onExit();
            }}
          >
            CHIQISH
          </button>
        </div>
      </div>
    </div>
  );
}

import type {
  AIDifficulty,
  BallState,
  MatchPhase,
  PaddleState,
  PlayerRole,
  Vec3,
} from '../types/game';
import {
  AIR_DRAG,
  BALL_RADIUS,
  FLOOR_RESTITUTION,
  GRAVITY,
  GUEST_PADDLE_Z,
  HALF_LENGTH,
  HALF_WIDTH,
  HOST_PADDLE_Z,
  NET_HALF_WIDTH,
  NET_TOP_Y,
  PADDLE_HIT_THICKNESS,
  PADDLE_RADIUS,
  TABLE_RESTITUTION,
  TABLE_Y,
} from './constants';

export type PhysicsEvent =
  | { type: 'SOUND'; sound: 'hit' | 'bounce' | 'net' }
  | { type: 'HIT'; by: PlayerRole; speed: number; pos: Vec3 }
  | { type: 'POINT'; winner: PlayerRole | 'let'; reasonUz: string; subTextUz?: string };

export function createWaitingBall(server: PlayerRole, serverPaddle: PaddleState): BallState {
  const side = server === 'host' ? 1 : -1;
  return {
    pos: {
      x: clamp(serverPaddle.x, -HALF_WIDTH + 0.1, HALF_WIDTH - 0.1),
      y: TABLE_Y + 0.24,
      z: side * (HALF_LENGTH - 0.14),
    },
    vel: { x: 0, y: 0, z: 0 },
    spin: { x: 0, y: 0, z: 0 },
    lastHitter: server,
    bouncesOnHost: 0,
    bouncesOnGuest: 0,
    touchedNetSinceHit: false,
  };
}

export function createDefaultPaddle(role: PlayerRole): PaddleState {
  return {
    x: 0,
    y: TABLE_Y + 0.18,
    z: role === 'host' ? HOST_PADDLE_Z : GUEST_PADDLE_Z,
    vx: 0,
    vy: 0,
    vz: 0,
    rotX: 0,
    rotZ: 0,
  };
}

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function isOnTableXZ(x: number, z: number): boolean {
  return Math.abs(x) <= HALF_WIDTH + BALL_RADIUS * 0.4 && Math.abs(z) <= HALF_LENGTH + BALL_RADIUS * 0.4;
}

/**
 * Computes a realistic ITTF serve velocity that bounces FIRST on server's side,
 * then clears the net and lands on receiver's half.
 * Mouse X / paddle velocity steers left/right & short/deep.
 */
export function computeServeLaunch(
  server: PlayerRole,
  ballPos: Vec3,
  paddle: PaddleState
): { vel: Vec3; spin: Vec3 } {
  const side = server === 'host' ? 1 : -1; // host=+1 (+Z), guest=-1 (-Z)
  // Target bounce on own half: ~0.48m to 0.78m from net on server's side
  const powerBias = clamp(-paddle.vz * side * 0.08, -0.15, 0.22);
  const ownBounceZ = side * (0.62 - powerBias * 0.45);
  const targetX = clamp(paddle.x * 0.55 + paddle.vx * 0.12, -HALF_WIDTH + 0.12, HALF_WIDTH - 0.12);

  // Choose flight time to own side bounce (~0.24s - 0.30s)
  const tOwn = 0.27 - powerBias * 0.18;
  const vz = (ownBounceZ - ballPos.z) / tOwn;
  const vx = (targetX - ballPos.x) / (tOwn * 2.1);

  // Solve vy so y(tOwn) = TABLE_Y + BALL_RADIUS
  const targetY = TABLE_Y + BALL_RADIUS;
  const vy = (targetY - ballPos.y - 0.5 * GRAVITY * tOwn * tOwn) / tOwn;

  return {
    vel: { x: vx, y: vy, z: vz },
    spin: {
      x: clamp(paddle.vx * 2.5, -12, 12),
      y: 0,
      z: clamp(-side * 8, -14, 14),
    },
  };
}

/**
 * Computes a crisp, controllable return shot onto the opponent's half,
 * influenced by paddle position, tilt, and swing velocity.
 */
export function computeReturnShot(
  hitter: PlayerRole,
  ballPos: Vec3,
  paddle: PaddleState
): { vel: Vec3; spin: Vec3 } {
  const side = hitter === 'host' ? 1 : -1; // host hits toward -Z, guest hits toward +Z
  const forwardSwing = clamp(-paddle.vz * side, -1.5, 4.5);

  // Aim X based on paddle angle/velocity & lateral offset
  const aimOffset = paddle.vx * 0.22 - paddle.rotZ * 0.65;
  const targetX = clamp(
    -paddle.x * 0.28 + aimOffset,
    -HALF_WIDTH + 0.08,
    HALF_WIDTH - 0.08
  );

  // Depth on opponent's half (from 0.45m to 1.24m past the net)
  const depth = clamp(0.86 + forwardSwing * 0.09, 0.45, HALF_LENGTH - 0.09);
  const targetZ = -side * depth;

  // Flight duration: faster swing = flatter faster shot
  const distZ = Math.abs(targetZ - ballPos.z);
  const speedFactor = clamp(1.0 + forwardSwing * 0.16, 0.85, 1.55);
  const tFlight = clamp(distZ / (4.4 * speedFactor), 0.28, 0.62);

  // Ensure enough arc to clear the net cleanly while allowing fast drives to clip/fault if too low
  const vx = (targetX - ballPos.x) / tFlight;
  const vz = (targetZ - ballPos.z) / tFlight;

  // Slight topspin on aggressive swings helps ball dip onto table
  const topspin = clamp(4 + forwardSwing * 3.2, 0, 18);
  const effectiveG = GRAVITY - topspin * 0.18;
  const targetY = TABLE_Y + BALL_RADIUS + 0.015;
  let vy = (targetY - ballPos.y - 0.5 * effectiveG * tFlight * tFlight) / tFlight;

  // Check height at net crossing time and boost minimally only if ball was hit from low below table
  const tNet = Math.abs((0 - ballPos.z) / (vz || 0.001));
  if (tNet > 0 && tNet < tFlight) {
    const yAtNet = ballPos.y + vy * tNet + 0.5 * effectiveG * tNet * tNet;
    const minClearY = NET_TOP_Y + BALL_RADIUS + 0.035;
    if (yAtNet < minClearY && ballPos.y < TABLE_Y + 0.12) {
      vy += (minClearY - yAtNet) / tNet;
    }
  }

  return {
    vel: { x: vx, y: vy, z: vz },
    spin: {
      x: topspin * -side, // topspin along travel direction
      y: clamp(paddle.vx * 3.0, -14, 14), // sidespin
      z: 0,
    },
  };
}

/**
 * Advances ball physics and checks ITTF rules for one fixed substep `dt`.
 */
export function stepBallPhysics(
  ball: BallState,
  phase: MatchPhase,
  hostPaddle: PaddleState,
  guestPaddle: PaddleState,
  dt: number
): { nextPhase: MatchPhase; events: PhysicsEvent[] } {
  const events: PhysicsEvent[] = [];
  let nextPhase = phase;

  if (phase === 'WAITING_SERVE' || phase === 'POINT_PAUSE' || phase === 'MATCH_OVER') {
    return { nextPhase, events };
  }

  if (phase === 'SERVE_TOSS') {
    ball.vel.y += GRAVITY * dt;
    ball.pos.y += ball.vel.y * dt;
    return { nextPhase, events };
  }

  const prevPos = { ...ball.pos };

  // Magnus + air drag + gravity
  const dragFactor = Math.max(0, 1 - AIR_DRAG * dt);
  ball.vel.x = ball.vel.x * dragFactor + ball.spin.y * 0.22 * dt;
  ball.vel.z = ball.vel.z * dragFactor;
  // Topspin pulls downward along flight
  const topspinPull = -Math.abs(ball.spin.x) * 0.18;
  ball.vel.y += (GRAVITY + topspinPull) * dt;

  ball.pos.x += ball.vel.x * dt;
  ball.pos.y += ball.vel.y * dt;
  ball.pos.z += ball.vel.z * dt;

  // 1. Check Net Collision (crossing z = 0)
  if ((prevPos.z > 0 && ball.pos.z <= 0) || (prevPos.z < 0 && ball.pos.z >= 0)) {
    const tCross = Math.abs(prevPos.z) / (Math.abs(prevPos.z - ball.pos.z) || 1e-6);
    const crossX = prevPos.x + (ball.pos.x - prevPos.x) * tCross;
    const crossY = prevPos.y + (ball.pos.y - prevPos.y) * tCross;

    // Serve rule: cannot cross net before bouncing on server's own side!
    if (phase === 'SERVE_FLIGHT_OWN') {
      const receiver: PlayerRole = ball.lastHitter === 'host' ? 'guest' : 'host';
      events.push({ type: 'SOUND', sound: 'net' });
      events.push({
        type: 'POINT',
        winner: receiver,
        reasonUz: 'SERVIS XATOSI!',
        subTextUz: "To'p avval o'z stolingizga tegmadi",
      });
      return { nextPhase: 'POINT_PAUSE', events };
    }

    if (
      Math.abs(crossX) <= NET_HALF_WIDTH &&
      crossY >= TABLE_Y - BALL_RADIUS &&
      crossY <= NET_TOP_Y + BALL_RADIUS
    ) {
      ball.touchedNetSinceHit = true;
      events.push({ type: 'SOUND', sound: 'net' });

      // If it clipped the very top cord of the net, deflect upward/slow down slightly so Let serves can happen!
      if (crossY >= NET_TOP_Y - 0.025) {
        ball.vel.z *= 0.68;
        ball.vel.y = Math.max(ball.vel.y * 0.4, 0.95);
        ball.pos.z = prevPos.z < 0 ? 0.015 : -0.015;
      } else {
        // Hit lower into the net -> bounces back
        ball.vel.z = -ball.vel.z * 0.25;
        ball.vel.y *= 0.35;
        ball.pos.z = prevPos.z < 0 ? -0.02 : 0.02;
      }
    }
  }

  // 2. Check Table Surface Collision (descending through TABLE_Y + BALL_RADIUS)
  const surfaceY = TABLE_Y + BALL_RADIUS;
  if (prevPos.y >= surfaceY && ball.pos.y <= surfaceY && ball.vel.y < 0) {
    const tHit = (prevPos.y - surfaceY) / (prevPos.y - ball.pos.y || 1e-6);
    const hitX = prevPos.x + (ball.pos.x - prevPos.x) * tHit;
    const hitZ = prevPos.z + (ball.pos.z - prevPos.z) * tHit;

    if (isOnTableXZ(hitX, hitZ)) {
      ball.pos.x = hitX;
      ball.pos.y = surfaceY;
      ball.pos.z = hitZ;
      ball.vel.y = Math.abs(ball.vel.y) * TABLE_RESTITUTION;
      ball.vel.x *= 0.95;
      ball.vel.z *= 0.95;
      events.push({ type: 'SOUND', sound: 'bounce' });

      const landedSide: PlayerRole = hitZ >= 0 ? 'host' : 'guest';
      if (landedSide === 'host') ball.bouncesOnHost += 1;
      else ball.bouncesOnGuest += 1;

      if (phase === 'SERVE_FLIGHT_OWN') {
        const server = ball.lastHitter!;
        if (landedSide === server) {
          // Valid first bounce on server's own side!
          nextPhase = 'SERVE_FLIGHT_OPP';
        } else {
          events.push({
            type: 'POINT',
            winner: other(server),
            reasonUz: 'SERVIS XATOSI!',
            subTextUz: "To'p avval o'z maydoningizga tegishi shart",
          });
          return { nextPhase: 'POINT_PAUSE', events };
        }
      } else if (phase === 'SERVE_FLIGHT_OPP') {
        const server = ball.lastHitter!;
        const receiver = other(server);
        if (landedSide === server) {
          // Bounced twice on server's own side
          events.push({
            type: 'POINT',
            winner: receiver,
            reasonUz: 'SERVIS XATOSI!',
            subTextUz: "To'p o'z tomoningizda 2 marta sakradi",
          });
          return { nextPhase: 'POINT_PAUSE', events };
        }
        // Landed validly on receiver's half!
        if (ball.touchedNetSinceHit) {
          // Official ITTF LET SERVE rule!
          events.push({
            type: 'POINT',
            winner: 'let',
            reasonUz: 'LET! (QAYTA SERVIS)',
            subTextUz: "To'p to'rga tegib raqib stoliga tushdi",
          });
          return { nextPhase: 'POINT_PAUSE', events };
        }
        nextPhase = 'RALLY';
      } else if (phase === 'RALLY') {
        const hitter = ball.lastHitter!;
        const target = other(hitter);

        if (landedSide === hitter) {
          // Hitter hit their own side!
          const bounces = hitter === 'host' ? ball.bouncesOnHost : ball.bouncesOnGuest;
          events.push({
            type: 'POINT',
            winner: target,
            reasonUz: bounces > 1 ? 'IKKI MARTA SAKRASH!' : "O'Z STOLIGA TEGDI!",
            subTextUz: "To'p raqib tomoniga o'tishi kerak",
          });
          return { nextPhase: 'POINT_PAUSE', events };
        }

        const targetBounces = target === 'host' ? ball.bouncesOnHost : ball.bouncesOnGuest;
        if (targetBounces >= 2) {
          events.push({
            type: 'POINT',
            winner: hitter,
            reasonUz: 'IKKI MARTA SAKRADI!',
            subTextUz: "Raqib to'pni ulgurib qaytara olmadi",
          });
          return { nextPhase: 'POINT_PAUSE', events };
        }
      }
    }
  }

  // 3. Check Floor / Out of Bounds
  if (ball.pos.y <= BALL_RADIUS) {
    ball.pos.y = BALL_RADIUS;
    ball.vel.y = Math.abs(ball.vel.y) * FLOOR_RESTITUTION;
    events.push({ type: 'SOUND', sound: 'bounce' });

    const pointWinner = resolveOutOrFloorWinner(ball, phase);
    events.push({
      type: 'POINT',
      winner: pointWinner.winner,
      reasonUz: pointWinner.reasonUz,
      subTextUz: pointWinner.subTextUz,
    });
    return { nextPhase: 'POINT_PAUSE', events };
  }

  if (Math.abs(ball.pos.z) > HALF_LENGTH + 2.1 || Math.abs(ball.pos.x) > HALF_WIDTH + 1.8) {
    const pointWinner = resolveOutOrFloorWinner(ball, phase);
    events.push({
      type: 'POINT',
      winner: pointWinner.winner,
      reasonUz: pointWinner.reasonUz,
      subTextUz: pointWinner.subTextUz,
    });
    return { nextPhase: 'POINT_PAUSE', events };
  }

  // 4. Check Paddle Collision during RALLY
  if (nextPhase === 'RALLY') {
    const awaiting: PlayerRole = ball.lastHitter === 'host' ? 'guest' : 'host';
    const paddle = awaiting === 'host' ? hostPaddle : guestPaddle;
    const hitDetected = checkSweptPaddleHit(prevPos, ball.pos, paddle);

    if (hitDetected) {
      const bouncesOnAwaitingSide = awaiting === 'host' ? ball.bouncesOnHost : ball.bouncesOnGuest;

      // ITTF Obstruction / Volley rule: hitting ball before it bounces on your side while still over/before endline
      if (bouncesOnAwaitingSide === 0 && Math.abs(ball.pos.z) <= HALF_LENGTH + 0.06) {
        events.push({ type: 'SOUND', sound: 'net' });
        events.push({
          type: 'POINT',
          winner: other(awaiting),
          reasonUz: 'QOIDABUZARLIK (VOLLEY)!',
          subTextUz: "To'p stolingizga sakramasdan urish mumkin emas",
        });
        return { nextPhase: 'POINT_PAUSE', events };
      }

      // Valid return hit!
      const shot = computeReturnShot(awaiting, ball.pos, paddle);
      ball.vel = shot.vel;
      ball.spin = shot.spin;
      ball.lastHitter = awaiting;
      ball.bouncesOnHost = 0;
      ball.bouncesOnGuest = 0;
      ball.touchedNetSinceHit = false;
      // Nudge ball slightly forward to avoid double collision
      ball.pos.z += (awaiting === 'host' ? -1 : 1) * 0.04;

      const speed = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
      events.push({ type: 'SOUND', sound: 'hit' });
      events.push({ type: 'HIT', by: awaiting, speed, pos: { ...ball.pos } });
    }
  }

  return { nextPhase, events };
}

function resolveOutOrFloorWinner(
  ball: BallState,
  phase: MatchPhase
): { winner: PlayerRole; reasonUz: string; subTextUz: string } {
  const hitter = ball.lastHitter || 'host';
  const opponent = other(hitter);

  if (phase === 'SERVE_FLIGHT_OWN' || phase === 'SERVE_FLIGHT_OPP') {
    return {
      winner: opponent,
      reasonUz: 'SERVIS AUT!',
      subTextUz: "To'p raqib stoliga tushmadi",
    };
  }

  const bouncesOnOpp = opponent === 'host' ? ball.bouncesOnHost : ball.bouncesOnGuest;
  if (bouncesOnOpp >= 1) {
    // Ball already bounced on opponent's table and opponent failed to return it!
    return {
      winner: hitter,
      reasonUz: 'OCHKO!',
      subTextUz: "Raqib to'pni qaytara olmadi",
    };
  }

  // Ball never bounced on opponent's half -> OUT by hitter!
  return {
    winner: opponent,
    reasonUz: 'AUT! (TASHQARIGA)',
    subTextUz: "To'p stol maydonidan tashqariga tushdi",
  };
}

export function checkSweptPaddleHit(prevPos: Vec3, currPos: Vec3, paddle: PaddleState): boolean {
  const minZ = Math.min(prevPos.z, currPos.z) - PADDLE_HIT_THICKNESS;
  const maxZ = Math.max(prevPos.z, currPos.z) + PADDLE_HIT_THICKNESS;
  if (paddle.z < minZ || paddle.z > maxZ) {
    return false;
  }

  const dz = currPos.z - prevPos.z;
  const t = Math.abs(dz) < 1e-5 ? 0.5 : clamp((paddle.z - prevPos.z) / dz, 0, 1);
  const atX = prevPos.x + (currPos.x - prevPos.x) * t;
  const atY = prevPos.y + (currPos.y - prevPos.y) * t;

  const dist = Math.hypot(atX - paddle.x, atY - paddle.y);
  return dist <= PADDLE_RADIUS + BALL_RADIUS;
}

function other(role: PlayerRole): PlayerRole {
  return role === 'host' ? 'guest' : 'host';
}

/**
 * Retro 90s CPU AI Opponent controller (runs on guest side -Z when mode === 'ai')
 */
export function updateAIPaddle(
  aiPaddle: PaddleState,
  ball: BallState,
  phase: MatchPhase,
  difficulty: AIDifficulty,
  dt: number
): void {
  const speedMap: Record<AIDifficulty, number> = {
    easy: 2.6,
    medium: 4.1,
    hard: 6.2,
  };
  const maxSpeed = speedMap[difficulty];

  let targetX = 0;
  let targetY = TABLE_Y + 0.18;
  let targetZ = GUEST_PADDLE_Z;

  const ballHeadingToAI =
    (phase === 'RALLY' || phase === 'SERVE_FLIGHT_OPP') && ball.vel.z < 0;

  if (ballHeadingToAI) {
    targetX = clamp(ball.pos.x + ball.vel.x * 0.08, -HALF_WIDTH - 0.35, HALF_WIDTH + 0.35);
    targetY = clamp(ball.pos.y + ball.vel.y * 0.04, TABLE_Y + 0.02, TABLE_Y + 0.55);
    if (ball.bouncesOnGuest >= 1) {
      targetZ = clamp(ball.pos.z - 0.04, GUEST_PADDLE_Z - 0.32, GUEST_PADDLE_Z + 0.25);
    } else {
      targetZ = GUEST_PADDLE_Z;
    }
  } else if (phase === 'WAITING_SERVE') {
    targetX = Math.sin(performance.now() * 0.002) * 0.35;
    targetY = TABLE_Y + 0.2;
    targetZ = GUEST_PADDLE_Z;
  }

  const prevX = aiPaddle.x;
  const prevY = aiPaddle.y;
  const prevZ = aiPaddle.z;

  const step = maxSpeed * dt;
  const dx = targetX - aiPaddle.x;
  const dy = targetY - aiPaddle.y;
  const dz = targetZ - aiPaddle.z;
  const dist = Math.hypot(dx, dy, dz);

  if (dist > step && dist > 1e-5) {
    aiPaddle.x += (dx / dist) * step;
    aiPaddle.y += (dy / dist) * step;
    aiPaddle.z += (dz / dist) * step;
  } else {
    aiPaddle.x = targetX;
    aiPaddle.y = targetY;
    aiPaddle.z = targetZ;
  }

  const invDt = dt > 0 ? 1 / dt : 60;
  aiPaddle.vx = (aiPaddle.x - prevX) * invDt;
  aiPaddle.vy = (aiPaddle.y - prevY) * invDt;
  aiPaddle.vz = (aiPaddle.z - prevZ) * invDt;

  // Add slight intentional forward punch when striking
  if (ballHeadingToAI && ball.bouncesOnGuest >= 1 && Math.abs(ball.pos.z - aiPaddle.z) < 0.28) {
    aiPaddle.vz = difficulty === 'hard' ? 2.4 : difficulty === 'medium' ? 1.4 : 0.6;
  }

  aiPaddle.rotZ = clamp(-aiPaddle.vx * 0.06, -0.45, 0.45);
  aiPaddle.rotX = clamp(aiPaddle.vz * 0.05, -0.35, 0.35);
}

export type PlayerRole = 'host' | 'guest';

export type GameMode = 'p2p' | 'ai';

export type MatchPhase =
  | 'WAITING_SERVE'
  | 'SERVE_TOSS'
  | 'SERVE_FLIGHT_OWN'
  | 'SERVE_FLIGHT_OPP'
  | 'RALLY'
  | 'POINT_PAUSE'
  | 'MATCH_OVER';

export type CameraMode = 'classic' | 'arcade' | 'broadcast';

export type AIDifficulty = 'easy' | 'medium' | 'hard';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface PaddleState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotZ: number;
}

export interface BallState {
  pos: Vec3;
  vel: Vec3;
  spin: Vec3;
  lastHitter: PlayerRole | null;
  bouncesOnHost: number;
  bouncesOnGuest: number;
  touchedNetSinceHit: boolean;
}

export interface ScoreState {
  hostPoints: number;
  guestPoints: number;
  hostSets: number;
  guestSets: number;
  currentSet: number;
  bestOf: 3 | 5;
  server: PlayerRole;
  firstServerOfSet: PlayerRole;
  isDeuce: boolean;
  setHistory: Array<{ host: number; guest: number }>;
  winner: PlayerRole | null;
}

export interface PointAnnouncement {
  id: number;
  winner: PlayerRole | 'let';
  reasonUz: string;
  subTextUz?: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  emailLower: string;
  displayName: string;
  online: boolean;
  lastSeen: number;
  wins: number;
  losses: number;
}

export interface MatchChallenge {
  id: string;
  fromUid: string;
  fromEmail: string;
  fromName: string;
  toUid: string;
  toEmail: string;
  bestOf: 3 | 5;
  status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  matchId: string;
  createdAt: number;
}

export interface ActiveMatchRoom {
  matchId: string;
  hostUid: string;
  guestUid: string;
  hostEmail: string;
  guestEmail: string;
  hostName: string;
  guestName: string;
  bestOf: 3 | 5;
  status: 'connecting' | 'playing' | 'finished';
  createdAt: number;
}

export type P2PConnectionStatus =
  | 'idle'
  | 'signaling'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'failed';

export interface FirebaseConfigData {
  apiKey: string;
  authDomain: string;
  databaseURL: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

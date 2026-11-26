import { ref, set, push, onValue, onChildAdded, remove } from 'firebase/database';
import { getFirebaseServices } from '../firebase/config';
import type {
  BallState,
  MatchPhase,
  P2PConnectionStatus,
  PaddleState,
  PlayerRole,
  PointAnnouncement,
  ScoreState,
} from '../types/game';

export type FastPacket =
  | {
      type: 'PADDLE';
      paddle: PaddleState;
      seq: number;
    }
  | {
      type: 'WORLD';
      ball: BallState;
      hostPaddle: PaddleState;
      phase: MatchPhase;
      seq: number;
    };

export type ReliablePacket =
  | { type: 'PING'; ts: number }
  | { type: 'PONG'; ts: number }
  | { type: 'SERVE_TRIGGER'; paddle: PaddleState }
  | {
      type: 'GUEST_HIT';
      ballPos: { x: number; y: number; z: number };
      ballVel: { x: number; y: number; z: number };
      spin: { x: number; y: number; z: number };
      paddle: PaddleState;
    }
  | {
      type: 'STATE_SYNC';
      score: ScoreState;
      phase: MatchPhase;
      announcement?: PointAnnouncement | null;
    }
  | { type: 'SOUND_EVENT'; sound: 'hit' | 'bounce' | 'net' | 'point' | 'fault' | 'let' | 'win' }
  | { type: 'REMATCH_REQUEST' }
  | { type: 'REMATCH_ACCEPT' }
  | { type: 'CHAT_TAUNT'; text: string };

interface P2POptions {
  matchId: string;
  role: PlayerRole;
  onStatus: (status: P2PConnectionStatus) => void;
  onFastPacket: (packet: FastPacket) => void;
  onReliablePacket: (packet: ReliablePacket) => void;
  onLatency: (rttMs: number) => void;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

export class P2PConnection {
  private pc: RTCPeerConnection;
  private fastChannel: RTCDataChannel | null = null;
  private reliableChannel: RTCDataChannel | null = null;
  private unsubscribers: Array<() => void> = [];
  private pendingCandidates: RTCIceCandidateInit[] = [];
  private remoteDescSet = false;
  private destroyed = false;
  private pingInterval: number | null = null;
  private opts: P2POptions;

  constructor(opts: P2POptions) {
    this.opts = opts;
    this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    this.setupPeerEvents();
  }

  private setupPeerEvents(): void {
    const { db } = getFirebaseServices();
    const myCandPath =
      this.opts.role === 'host'
        ? `matches/${this.opts.matchId}/signal/hostCandidates`
        : `matches/${this.opts.matchId}/signal/guestCandidates`;

    this.pc.onicecandidate = (event) => {
      if (event.candidate && !this.destroyed) {
        push(ref(db, myCandPath), event.candidate.toJSON()).catch(() => {});
      }
    };

    this.pc.onconnectionstatechange = () => {
      if (this.destroyed) return;
      const state = this.pc.connectionState;
      if (state === 'connected') {
        this.opts.onStatus('connected');
      } else if (state === 'connecting') {
        this.opts.onStatus('connecting');
      } else if (state === 'disconnected') {
        this.opts.onStatus('disconnected');
      } else if (state === 'failed' || state === 'closed') {
        this.opts.onStatus('failed');
      }
    };

    if (this.opts.role === 'guest') {
      this.pc.ondatachannel = (event) => {
        this.attachDataChannel(event.channel);
      };
    }
  }

  private attachDataChannel(channel: RTCDataChannel): void {
    if (channel.label === 'fast') {
      this.fastChannel = channel;
    } else if (channel.label === 'reliable') {
      this.reliableChannel = channel;
    }

    channel.onopen = () => {
      if (this.destroyed) return;
      if (this.fastChannel?.readyState === 'open' && this.reliableChannel?.readyState === 'open') {
        this.opts.onStatus('connected');
        this.startPingLoop();
      }
    };

    channel.onclose = () => {
      if (!this.destroyed) {
        this.opts.onStatus('disconnected');
      }
    };

    channel.onmessage = (event) => {
      if (this.destroyed || typeof event.data !== 'string') return;
      try {
        const parsed = JSON.parse(event.data) as FastPacket | ReliablePacket;
        if (parsed.type === 'PING') {
          this.sendReliable({ type: 'PONG', ts: parsed.ts });
          return;
        }
        if (parsed.type === 'PONG') {
          const rtt = Math.max(1, Math.round(performance.now() - parsed.ts));
          this.opts.onLatency(rtt);
          return;
        }
        if (parsed.type === 'PADDLE' || parsed.type === 'WORLD') {
          this.opts.onFastPacket(parsed);
        } else {
          this.opts.onReliablePacket(parsed);
        }
      } catch {
        // Ignore malformed packets
      }
    };
  }

  private startPingLoop(): void {
    if (this.pingInterval !== null) return;
    this.pingInterval = window.setInterval(() => {
      this.sendReliable({ type: 'PING', ts: performance.now() });
    }, 2000);
  }

  async start(): Promise<void> {
    const { db } = getFirebaseServices();
    this.opts.onStatus('signaling');

    const offerRef = ref(db, `matches/${this.opts.matchId}/signal/offer`);
    const answerRef = ref(db, `matches/${this.opts.matchId}/signal/answer`);
    const remoteCandPath =
      this.opts.role === 'host'
        ? `matches/${this.opts.matchId}/signal/guestCandidates`
        : `matches/${this.opts.matchId}/signal/hostCandidates`;

    const unsubCand = onChildAdded(ref(db, remoteCandPath), (snap) => {
      const cand = snap.val() as RTCIceCandidateInit | null;
      if (!cand || this.destroyed) return;
      if (this.remoteDescSet) {
        this.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
      } else {
        this.pendingCandidates.push(cand);
      }
    });
    this.unsubscribers.push(unsubCand);

    if (this.opts.role === 'host') {
      // Clear stale signaling data if any
      await remove(ref(db, `matches/${this.opts.matchId}/signal`)).catch(() => {});

      const fast = this.pc.createDataChannel('fast', {
        ordered: false,
        maxRetransmits: 0,
      });
      const reliable = this.pc.createDataChannel('reliable', {
        ordered: true,
      });
      this.attachDataChannel(fast);
      this.attachDataChannel(reliable);

      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      await set(offerRef, { type: offer.type, sdp: offer.sdp });

      const unsubAnswer = onValue(answerRef, async (snap) => {
        if (!snap.exists() || this.destroyed || this.remoteDescSet) return;
        const answer = snap.val() as RTCSessionDescriptionInit;
        await this.pc.setRemoteDescription(new RTCSessionDescription(answer));
        this.remoteDescSet = true;
        this.flushCandidates();
        this.opts.onStatus('connecting');
      });
      this.unsubscribers.push(unsubAnswer);
    } else {
      let answered = false;
      const unsubOffer = onValue(offerRef, async (snap) => {
        if (!snap.exists() || this.destroyed || answered) return;
        answered = true;
        const offer = snap.val() as RTCSessionDescriptionInit;
        await this.pc.setRemoteDescription(new RTCSessionDescription(offer));
        this.remoteDescSet = true;
        this.flushCandidates();

        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        await set(answerRef, { type: answer.type, sdp: answer.sdp });
        this.opts.onStatus('connecting');
      });
      this.unsubscribers.push(unsubOffer);
    }
  }

  private flushCandidates(): void {
    for (const cand of this.pendingCandidates) {
      this.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
    }
    this.pendingCandidates = [];
  }

  sendFast(packet: FastPacket): void {
    if (this.fastChannel?.readyState === 'open') {
      this.fastChannel.send(JSON.stringify(packet));
    }
  }

  sendReliable(packet: ReliablePacket): void {
    if (this.reliableChannel?.readyState === 'open') {
      this.reliableChannel.send(JSON.stringify(packet));
    }
  }

  destroy(): void {
    this.destroyed = true;
    if (this.pingInterval !== null) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
    try {
      this.fastChannel?.close();
      this.reliableChannel?.close();
      this.pc.close();
    } catch {
      // Ignore close errors
    }
  }
}

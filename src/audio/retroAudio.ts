type RetroSound = 'hit' | 'bounce' | 'net' | 'point' | 'fault' | 'let' | 'win' | 'click';

class RetroAudioEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  play(sound: RetroSound): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    switch (sound) {
      case 'hit':
        this.tone(ctx, now, 520, 220, 0.065, 'triangle', 0.24);
        break;
      case 'bounce':
        this.tone(ctx, now, 880, 620, 0.045, 'square', 0.14);
        break;
      case 'net':
        this.tone(ctx, now, 180, 95, 0.09, 'sawtooth', 0.18);
        break;
      case 'click':
        this.tone(ctx, now, 1100, 900, 0.03, 'square', 0.09);
        break;
      case 'point':
        this.tone(ctx, now, 523.25, 523.25, 0.08, 'square', 0.14);
        this.tone(ctx, now + 0.085, 659.25, 659.25, 0.08, 'square', 0.14);
        this.tone(ctx, now + 0.17, 783.99, 783.99, 0.14, 'square', 0.15);
        break;
      case 'fault':
        this.tone(ctx, now, 260, 190, 0.12, 'sawtooth', 0.16);
        this.tone(ctx, now + 0.13, 180, 120, 0.18, 'sawtooth', 0.16);
        break;
      case 'let':
        this.tone(ctx, now, 660, 660, 0.07, 'triangle', 0.14);
        this.tone(ctx, now + 0.1, 660, 660, 0.07, 'triangle', 0.14);
        break;
      case 'win':
        this.tone(ctx, now, 523.25, 523.25, 0.1, 'square', 0.15);
        this.tone(ctx, now + 0.11, 659.25, 659.25, 0.1, 'square', 0.15);
        this.tone(ctx, now + 0.22, 783.99, 783.99, 0.1, 'square', 0.15);
        this.tone(ctx, now + 0.33, 1046.5, 1046.5, 0.28, 'square', 0.18);
        break;
    }
  }

  private tone(
    ctx: AudioContext,
    startTime: number,
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    volume: number
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + duration);

    gain.gain.setValueAtTime(volume, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.01);
  }
}

export const retroAudio = new RetroAudioEngine();

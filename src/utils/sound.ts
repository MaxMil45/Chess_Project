class ChessSoundManager {
  private ctx: AudioContext | null = null;
  public enabled = true;

  private getCtx(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freq: number,
    endFreq: number,
    duration: number,
    volume: number,
    type: OscillatorType = 'triangle',
    delay = 0
  ) {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  playMove() {
    this.playTone(170, 85, 0.065, 0.22, 'triangle');
    this.playTone(420, 180, 0.025, 0.08, 'sine');
  }

  playCapture() {
    this.playTone(260, 95, 0.08, 0.28, 'sawtooth');
    this.playTone(620, 210, 0.035, 0.12, 'triangle');
  }

  playCheck() {
    this.playTone(540, 380, 0.11, 0.18, 'sine');
    this.playTone(200, 90, 0.07, 0.18, 'triangle');
  }

  playCastle() {
    this.playTone(165, 85, 0.055, 0.2, 'triangle', 0);
    this.playTone(195, 95, 0.055, 0.2, 'triangle', 0.075);
  }

  playPromote() {
    this.playTone(523.25, 523.25, 0.09, 0.14, 'sine', 0);
    this.playTone(659.25, 659.25, 0.09, 0.14, 'sine', 0.07);
    this.playTone(783.99, 783.99, 0.16, 0.16, 'sine', 0.14);
  }

  playError() {
    this.playTone(190, 130, 0.1, 0.18, 'sawtooth', 0);
    this.playTone(145, 95, 0.14, 0.18, 'sawtooth', 0.09);
  }

  playSuccess() {
    this.playTone(523.25, 523.25, 0.1, 0.13, 'triangle', 0);
    this.playTone(659.25, 659.25, 0.1, 0.13, 'triangle', 0.08);
    this.playTone(783.99, 783.99, 0.12, 0.15, 'triangle', 0.16);
    this.playTone(1046.5, 1046.5, 0.22, 0.16, 'sine', 0.24);
  }
}

export const soundFX = new ChessSoundManager();

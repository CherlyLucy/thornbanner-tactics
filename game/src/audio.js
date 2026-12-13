// Synthesized WebAudio: no assets, everything is oscillators and filtered noise.
export class Sfx {
  constructor() { this.ctx = null; this.muted = false; this.musicOn = true; this.musicTimer = null; this.step = 0; }
  ensure() {
    if (!this.ctx) {
      try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return false; }
      this.master = this.ctx.createGain(); this.master.gain.value = 0.5; this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return true;
  }
  tone(freq, dur = 0.15, type = 'sine', vol = 0.2, slideTo = null, delay = 0) {
    if (this.muted || !this.ensure()) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  noise(dur = 0.2, vol = 0.2, freq = 1200, delay = 0) {
    if (this.muted || !this.ensure()) return;
    const t = this.ctx.currentTime + delay;
    const len = Math.max(1, this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.8;
    const g = this.ctx.createGain(); g.gain.value = vol;
    src.connect(f); f.connect(g); g.connect(this.master); src.start(t);
  }
  play(name) {
    if (this.muted) return;
    switch (name) {
      case 'select': this.tone(660, 0.07, 'triangle', 0.12); break;
      case 'move': this.noise(0.12, 0.06, 500); this.tone(220, 0.1, 'triangle', 0.05, 180); break;
      case 'sword': this.noise(0.16, 0.22, 2600); this.tone(180, 0.14, 'square', 0.08, 90); break;
      case 'bow': this.noise(0.1, 0.14, 3400); this.tone(900, 0.12, 'sine', 0.08, 500); break;
      case 'fire': this.noise(0.45, 0.26, 700); this.tone(140, 0.4, 'sawtooth', 0.1, 60); break;
      case 'heal': [523, 659, 784].forEach((f, i) => this.tone(f, 0.22, 'sine', 0.12, null, i * 0.07)); break;
      case 'miss': this.noise(0.12, 0.1, 2000); break;
      case 'crit': this.tone(1200, 0.18, 'square', 0.12, 300); this.noise(0.2, 0.2, 1800); break;
      case 'death': this.tone(320, 0.5, 'triangle', 0.16, 70); break;
      case 'shield': this.tone(440, 0.2, 'triangle', 0.12, 660); break;
      case 'rally': [392, 523, 659, 784].forEach((f, i) => this.tone(f, 0.35, 'triangle', 0.16, null, i * 0.1)); break;
      case 'banner': this.tone(784, 0.3, 'triangle', 0.14); this.tone(1046, 0.4, 'triangle', 0.12, null, 0.12); break;
      case 'coin': this.tone(988, 0.1, 'square', 0.07); this.tone(1319, 0.18, 'square', 0.07, null, 0.08); break;
      case 'turn': this.tone(392, 0.18, 'triangle', 0.12); break;
      case 'enemyTurn': this.tone(233, 0.25, 'triangle', 0.12, 196); break;
      case 'win': [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.45, 'triangle', 0.16, null, i * 0.14)); break;
      case 'lose': [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.15, null, i * 0.18)); break;
      case 'error': this.tone(160, 0.15, 'square', 0.08); break;
    }
  }
  // A slow frontier loop: plucked minor arpeggio over a soft drone.
  startMusic() {
    if (this.musicTimer || !this.musicOn) return;
    const chords = [[220, 261.6, 329.6], [174.6, 220, 261.6], [196, 246.9, 293.7], [164.8, 220, 261.6]];
    const tick = () => {
      if (!this.muted && this.musicOn && this.ctx) {
        const bar = Math.floor(this.step / 8) % 4;
        const chord = chords[bar];
        const note = chord[this.step % 3] * (this.step % 8 >= 6 ? 2 : 1);
        this.tone(note, 0.5, 'triangle', 0.045);
        if (this.step % 8 === 0) this.tone(chord[0] / 2, 2.4, 'sine', 0.05);
        this.step++;
      }
    };
    this.musicTimer = setInterval(tick, 340);
  }
  toggleMute() {
    this.muted = !this.muted;
    if (!this.muted) { this.ensure(); this.startMusic(); }
    return this.muted;
  }
}

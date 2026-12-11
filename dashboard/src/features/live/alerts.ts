// The sound of a new order. Browsers allow sound only after the first click or key on the page.
const MUTE_KEY = 'mishwar.muted';

export function readMuted(): boolean {
  return localStorage.getItem(MUTE_KEY) === '1';
}

export function saveMuted(muted: boolean): void {
  localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
}

export function createChime() {
  let context: AudioContext | null = null;
  const wake = () => {
    context ??= new AudioContext();
    if (context.state === 'suspended') void context.resume();
  };
  window.addEventListener('pointerdown', wake);
  window.addEventListener('keydown', wake);

  return {
    play(): void {
      if (!context || context.state !== 'running') return;
      for (const [i, hz] of [660, 880].entries()) {
        const at = context.currentTime + i * 0.16;
        const tone = context.createOscillator();
        const volume = context.createGain();
        tone.frequency.value = hz;
        volume.gain.setValueAtTime(0, at);
        volume.gain.linearRampToValueAtTime(0.2, at + 0.02);
        volume.gain.exponentialRampToValueAtTime(0.001, at + 0.4);
        tone.connect(volume).connect(context.destination);
        tone.start(at);
        tone.stop(at + 0.42);
      }
    },
    close(): void {
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', wake);
      void context?.close();
    },
  };
}

export function scheduleMetronomeClick(context: AudioContext, destination: AudioNode, at: number, accent: boolean): void {
  const oscillator = context.createOscillator(), gain = context.createGain();
  oscillator.frequency.value = accent ? 1200 : 800;
  gain.gain.setValueAtTime(0.12, at);
  gain.gain.exponentialRampToValueAtTime(0.001, at + 0.04);
  oscillator.connect(gain);
  gain.connect(destination);
  oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  oscillator.start(at);
  oscillator.stop(at + 0.05);
}

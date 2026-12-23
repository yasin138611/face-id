export type AlertKind = 'welcome' | 'vip' | 'unknown' | 'exit';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {
      // Ignore autoplay resume blocks before user gesture
    });
  }
  return audioCtx;
}

function playTone(
  ctx: AudioContext,
  frequency: number,
  startOffsetSec: number,
  durationSec: number,
  type: OscillatorType = 'sine',
  peakGain = 0.08,
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(frequency, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

/**
 * Plays a distinct gentle Web Audio API chime with zero external audio files.
 */
export function playAlertChime(kind: AlertKind): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    if (kind === 'welcome') {
      // Pleasant rising two-note greeting
      playTone(ctx, 523.25, 0, 0.16, 'sine', 0.07);
      playTone(ctx, 659.25, 0.11, 0.22, 'sine', 0.07);
    } else if (kind === 'vip') {
      // Warm bright three-note triad for VIP / special people
      playTone(ctx, 523.25, 0, 0.14, 'triangle', 0.08);
      playTone(ctx, 659.25, 0.1, 0.14, 'triangle', 0.08);
      playTone(ctx, 783.99, 0.2, 0.28, 'triangle', 0.08);
    } else if (kind === 'exit') {
      // Calm gentle descending two-note tone when a person leaves
      playTone(ctx, 523.25, 0, 0.14, 'sine', 0.055);
      playTone(ctx, 392.0, 0.12, 0.22, 'sine', 0.05);
    } else {
      // Subtle low double-pulse alert for unknown faces
      playTone(ctx, 311.13, 0, 0.14, 'triangle', 0.075);
      playTone(ctx, 261.63, 0.16, 0.2, 'triangle', 0.075);
    }
  } catch {
    // Ignore audio context errors silently
  }
}

/**
 * Speaks a short Persian greeting using SpeechSynthesis if supported by the browser.
 */
export function speakPersianMessage(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const faVoice = voices.find((v) => v.lang.toLowerCase().startsWith('fa'));
    if (faVoice) {
      utterance.voice = faVoice;
      utterance.lang = faVoice.lang;
    } else {
      utterance.lang = 'fa-IR';
    }
    utterance.rate = 0.98;
    utterance.pitch = 1;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore speech synthesis failures gracefully
  }
}

import type { ClipName } from "./clips";

/** Sound for a call: the recorded clips, the fan's own voice and the
 *  microphone. Browser only, made on the first press. Nothing here sends
 *  anything anywhere. */

/** Longest a fan can talk for, in seconds. */
export const TURN_SECONDS = 15;

export class SilentRecording extends Error {}

export type Recording = {
  /** Resolves with the sound, or null when it was cancelled. */
  done: Promise<Blob | null>;
  stop: () => void;
};

type AudioSession = { type: string };

/** An iPhone on silent mutes page audio unless the page says it is playback.
 *  Playback ends a live microphone, and a page left in play-and-record gives
 *  the daily show the sound of a phone call, so every use puts it back. */
function session(type: "auto" | "playback" | "play-and-record") {
  const audio = (navigator as unknown as { audioSession?: AudioSession }).audioSession;
  if (audio) audio.type = type;
}

export class CallAudio {
  private context: AudioContext | null = null;
  private playing: AudioBufferSourceNode[] = [];
  private recording: (Recording & { cancel: () => void }) | null = null;
  private mic: MediaStream | null = null;
  private closed = false;
  private clips = new Map<ClipName, Promise<AudioBuffer>>();
  /** Changes whenever something is stopped, so an older step can tell. */
  turn = 0;

  /** Call this from a press: a browser keeps sound off until then. */
  open(): AudioContext {
    // A clip can still be loading when the page is left.
    if (this.closed) throw new DOMException("This call has ended.", "AbortError");
    this.context ??= new AudioContext();
    if (this.context.state !== "running") void this.context.resume().catch(() => {});
    return this.context;
  }

  stop(): number {
    this.turn += 1;
    for (const source of this.playing) {
      try {
        source.stop();
      } catch {
        // It had not started.
      }
    }
    this.playing = [];
    this.recording?.cancel();
    this.letGo();
    return this.turn;
  }

  /** Whether the microphone is live, recording or not. */
  get listening() {
    return this.mic !== null;
  }

  /** Turns the microphone off. Every way out of a call comes through here. */
  private letGo() {
    if (!this.mic) return;
    for (const track of this.mic.getTracks()) track.stop();
    this.mic = null;
    session("auto");
  }

  close() {
    this.stop();
    this.closed = true;
    session("auto");
    void this.context?.close().catch(() => {});
    this.context = null;
    this.clips.clear();
  }

  clip(name: ClipName): Promise<AudioBuffer> {
    const known = this.clips.get(name);
    if (known) return known;
    const loading = fetch(`/youre-on/${name}.mp3`, { signal: AbortSignal.timeout(15_000) })
      .then((response) => {
        if (!response.ok) throw new Error(`Clip ${name} answered ${response.status}.`);
        return response.arrayBuffer();
      })
      .then((bytes) => this.open().decodeAudioData(bytes));
    this.clips.set(name, loading);
    // A failed load is tried again on the next press.
    loading.catch(() => this.clips.delete(name));
    return loading;
  }

  /** Plays to the end. Resolves false when something else took over first.
   *  `tick` gets the seconds since the start, for captions and the film. */
  play(
    buffer: AudioBuffer,
    {
      tick,
      voice = false,
      film,
    }: { tick?: (seconds: number) => void; voice?: boolean; film?: AudioNode } = {},
  ): Promise<boolean> {
    const context = this.open();
    const turn = this.turn;
    if (!this.mic) session("playback");
    const source = context.createBufferSource();
    source.buffer = buffer;
    const out = voice ? this.phoneLine(source) : source;
    out.connect(context.destination);
    if (film) out.connect(film);
    this.playing.push(source);
    const start = context.currentTime + 0.06;
    source.start(start);
    return new Promise((resolve) => {
      const step = () => {
        if (turn !== this.turn) return resolve(false);
        const seconds = context.currentTime - start;
        tick?.(Math.max(0, seconds));
        if (seconds >= buffer.duration) return resolve(true);
        // A hidden tab gets no animation frames.
        if (document.hidden) setTimeout(step, 60);
        else requestAnimationFrame(step);
      };
      step();
    });
  }

  /** A little of the sound of a caller: less rumble, clearer words, even level. */
  private phoneLine(source: AudioNode): AudioNode {
    const context = this.open();
    const rumble = context.createBiquadFilter();
    rumble.type = "highpass";
    rumble.frequency.value = 130;
    const words = context.createBiquadFilter();
    words.type = "peaking";
    words.frequency.value = 2_600;
    words.gain.value = 4;
    const level = context.createDynamicsCompressor();
    level.threshold.value = -26;
    level.ratio.value = 5;
    const gain = context.createGain();
    gain.gain.value = 1.25;
    return source.connect(rumble).connect(words).connect(level).connect(gain);
  }

  /** Turns the microphone on. Throws an AbortError, with the microphone off
   *  again, when the person has moved on or put the page away meanwhile. */
  async openMic(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia)
      throw new DOMException("No microphone here.", "NotSupportedError");
    const turn = this.turn;
    session("play-and-record");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (error) {
      if (!this.mic) session("auto");
      throw error;
    }
    if (turn !== this.turn || document.hidden) {
      for (const track of stream.getTracks()) track.stop();
      if (!this.mic) session("auto");
      throw new DOMException("Nobody is waiting for the microphone.", "AbortError");
    }
    this.mic = stream;
  }

  /** Records the open microphone until `stop`, or until the turn is up, then
   *  turns it off. `tick` gets how much of the turn has gone, 0 to 1. Throws,
   *  with the microphone off, when this browser will not record. */
  record(tick: (gone: number) => void): Recording {
    const parts: Blob[] = [];
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(this.mic!);
      recorder.start(200);
    } catch (error) {
      this.letGo();
      throw error;
    }
    const started = performance.now();
    let keep = true;
    const stop = () => {
      if (recorder.state !== "inactive") recorder.stop();
    };
    const timer = setInterval(() => {
      const gone = Math.min(1, (performance.now() - started) / 1_000 / TURN_SECONDS);
      tick(gone);
      if (gone >= 1) stop();
    }, 60);
    const done = new Promise<Blob | null>((resolve) => {
      const finish = () => {
        clearInterval(timer);
        this.letGo();
        if (this.recording?.done === done) this.recording = null;
        resolve(keep && parts.length ? new Blob(parts, { type: recorder.mimeType }) : null);
      };
      recorder.ondataavailable = (event) => {
        if (event.data.size) parts.push(event.data);
      };
      recorder.onstop = finish;
      recorder.onerror = stop;
    });
    this.recording = {
      done,
      stop,
      cancel: () => {
        keep = false;
        stop();
      },
    };
    return this.recording;
  }

  /** A recording or a voice note as sound: quiet ends cut off, one level.
   *  Throws SilentRecording when there is nothing to hear. */
  async voice(blob: Blob): Promise<AudioBuffer> {
    const context = this.open();
    const heard = await context.decodeAudioData(await blob.arrayBuffer());
    const [from, to, peak] = soundEdges(heard.getChannelData(0), heard.sampleRate);
    if (!peak) throw new SilentRecording();
    const cut = context.createBuffer(1, to - from, heard.sampleRate);
    const samples = heard.getChannelData(0);
    const out = cut.getChannelData(0);
    for (let i = 0; i < out.length; i += 1) out[i] = (samples[from + i]! * 0.85) / peak;
    return cut;
  }
}

/** Longest voice note used, in seconds. WhatsApp notes can run for minutes. */
const LONGEST_NOTE = 25;

/** Where the talking starts and ends, and how loud it gets. A peak of zero
 *  means there is nothing to hear. */
export function soundEdges(
  samples: Float32Array,
  rate: number,
): [from: number, to: number, peak: number] {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  if (peak < 0.004) return [0, 0, 0];
  const quiet = peak * 0.06;
  let from = 0;
  let to = samples.length - 1;
  while (from < to && Math.abs(samples[from]!) < quiet) from += 1;
  while (to > from && Math.abs(samples[to]!) < quiet) to -= 1;
  from = Math.max(0, from - Math.round(rate * 0.12));
  to = Math.min(samples.length, to + Math.round(rate * 0.25), from + rate * LONGEST_NOTE);
  return [from, to, peak];
}

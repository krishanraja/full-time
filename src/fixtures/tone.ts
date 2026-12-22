/** A quiet 220 Hz WAV for the offline preview and browser rehearsals. */
export const TONE_SECONDS = 12;

export function fixtureTone() {
  const sampleRate = 8_000;
  const samples = sampleRate * TONE_SECONDS;
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset + index, value.charCodeAt(index));
    }
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples * 2, true);
  for (let index = 0; index < samples; index += 1) {
    const envelope = Math.min(1, index / 400, (samples - index) / 400);
    const tone = Math.sin((index / sampleRate) * Math.PI * 2 * 220);
    view.setInt16(44 + index * 2, Math.round(tone * envelope * 900), true);
  }
  return buffer;
}

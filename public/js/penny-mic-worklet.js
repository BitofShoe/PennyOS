// Hands the microphone's sound to the page in 20 ms pieces.
class PennyMic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.piece = new Float32Array(Math.round(sampleRate * 0.02));
    this.filled = 0;
  }

  process([input]) {
    const sound = input?.[0];
    if (sound) {
      for (const sample of sound) {
        this.piece[this.filled++] = sample;
        if (this.filled === this.piece.length) {
          this.port.postMessage(this.piece);
          this.filled = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('penny-mic', PennyMic);

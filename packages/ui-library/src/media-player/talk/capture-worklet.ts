/**
 * What runs beside the page and takes the samples out of the audio graph. It is loaded from its own
 * text: a library has no file of its own on the page's server, and the web view of an iPhone does not
 * load one from a `blob:` address.
 */
export const CAPTURE_NAME = 'dominevo-voice'

/** A hundred times a second: soon enough to talk, seldom enough for a page that draws. */
const SOURCE = `registerProcessor('${CAPTURE_NAME}', class extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = Math.round(sampleRate / 100)
    this.block = new Float32Array(this.size)
    this.filled = 0
  }
  process([input]) {
    const samples = input[0]
    if (samples === undefined) return true
    for (const sample of samples) {
      this.block[this.filled++] = sample
      if (this.filled < this.size) continue
      this.port.postMessage(this.block, [this.block.buffer])
      this.block = new Float32Array(this.size)
      this.filled = 0
    }
    return true
  }
})`

export const CAPTURE_ADDRESS: string = `data:text/javascript;charset=utf-8,${encodeURIComponent(SOURCE)}`

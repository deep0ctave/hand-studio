/** One Euro filter (Casiez et al. 2012): low jitter when still, low lag when moving fast. */
class LowPass {
  y: number | null = null;
  filter(x: number, alpha: number): number {
    this.y = this.y === null ? x : alpha * x + (1 - alpha) * this.y;
    return this.y;
  }
}

export class OneEuro {
  private x = new LowPass();
  private dx = new LowPass();
  private last: number | null = null;

  constructor(
    private minCutoff = 1.2,
    private beta = 12,
    private dCutoff = 1,
  ) {}

  private alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  /** @param t timestamp in seconds */
  filter(v: number, t: number): number {
    const dt = this.last === null ? 1 / 30 : Math.max(t - this.last, 1e-3);
    this.last = t;
    const prev = this.x.y;
    const d = prev === null ? 0 : (v - prev) / dt;
    const edx = this.dx.filter(d, this.alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    return this.x.filter(v, this.alpha(cutoff, dt));
  }
}

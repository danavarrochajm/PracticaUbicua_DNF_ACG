import { MUXES, SQUARE_MAP } from '../configuration/hardware_pins.js';

export class SensorManager {
  constructor({ hardware, calibration, filterWindow = 3 } = {}) {
    this.hardware = hardware;
    this.calibration = calibration;
    this.filterWindow = filterWindow;
    this.samples = Object.fromEntries(MUXES.flatMap(mux => mux.squares.map(square => [square, []])));
    this.occupancy = Object.fromEntries(Object.keys(this.samples).map(square => [square, false]));
    this.events = [];
    this.lastScanUs = 0;
    this.invalid = {};
  }
  async readAll() {
    const readings = {};
    for (let channel = 0; channel < 16; channel++) {
      await this.hardware.selectMuxChannel?.(channel);
      const voltages = await Promise.all(MUXES.map(mux => this.hardware.readMux(mux.index, channel)));
      for (const mux of MUXES) readings[mux.squares[channel]] = voltages[mux.index];
    }
    return readings;
  }
  async prime() {
    const readings = await this.readAll();
    for (const [square, mv] of Object.entries(readings)) {
      const result = this.calibration.classify(square, mv, false);
      this.samples[square] = Array(this.filterWindow).fill(mv);
      this.occupancy[square] = result.occupied;
      if (result.valid) delete this.invalid[square];
      else this.invalid[square] = mv;
    }
    this.events.length = 0;
    return this.snapshot();
  }
  async scan() {
    const start = process.hrtime.bigint();
    const readings = await this.readAll();
    for (const [square, rawMv] of Object.entries(readings)) {
      const history = this.samples[square];
      history.push(rawMv);
      if (history.length > this.filterWindow) history.shift();
      const filteredMv = history.reduce((sum, value) => sum + value, 0) / history.length;
      if (!Number.isFinite(rawMv) || rawMv < 20 || rawMv > 3400) {
        this.invalid[square] = rawMv;
        continue;
      }
      const result = this.calibration.classify(square, filteredMv, this.occupancy[square]);
      if (!result.valid) this.invalid[square] = filteredMv;
      else {
        delete this.invalid[square];
        if (result.occupied !== this.occupancy[square]) {
          this.occupancy[square] = result.occupied;
          this.events.push({ square, occupied: result.occupied, mv: filteredMv, timestamp: Date.now() });
          if (this.events.length > 256) this.events.shift();
        }
      }
    }
    this.lastScanUs = Number(process.hrtime.bigint() - start) / 1000;
    return this.snapshot();
  }
  snapshot() {
    return { ...this.occupancy };
  }
  drainEvents() {
    return this.events.splice(0);
  }
  getDiagnostics() {
    const sensors = Object.keys(this.samples).map(square => {
      const location = SQUARE_MAP[square];
      const calibration = this.calibration.get(square);
      const filteredMv = this.samples[square].length
        ? this.samples[square].reduce((sum, value) => sum + value, 0) / this.samples[square].length
        : null;
      const rawMv = this.samples[square].at(-1) ?? null;
      const classified = filteredMv == null ? { valid: false } : this.calibration.classify(square, filteredMv, this.occupancy[square]);
      return {
        square, ...location, rawMv, filteredMv, emptyMv: calibration.emptyMv,
        occupiedMv: calibration.occupiedMv, thresholdMv: (calibration.emptyMv + calibration.occupiedMv) / 2,
        occupied: this.occupancy[square], valid: Boolean(classified.valid), faulty: square in this.invalid,
      };
    });
    return { sensors, lastScanUs: this.lastScanUs, faultySquares: Object.keys(this.invalid) };
  }
  diagnostics() {
    return this.getDiagnostics();
  }
}

export default SensorManager;

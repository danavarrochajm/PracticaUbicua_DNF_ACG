import { readFileSync, writeFileSync } from 'node:fs';
import { MUXES } from '../configuration/hardware_pins.js';

const squares = MUXES.flatMap(mux => mux.squares);

export class CalibrationManager {
  constructor({ emptyMv = 550, occupiedMv = 3260, hysteresisMv = 80, minDeltaMv = 400, calibrations = {} } = {}) {
    this.defaults = { emptyMv, occupiedMv, hysteresisMv, minDeltaMv };
    this.calibrations = { ...calibrations };
    for (const square of squares) this.calibrations[square] ??= { ...this.defaults };
  }
  calibrate(square, { emptyMv, occupiedMv }) {
    const readingsValid = Number.isFinite(emptyMv) && Number.isFinite(occupiedMv)
      && emptyMv >= 20 && emptyMv <= 3400 && occupiedMv >= 20 && occupiedMv <= 3400;
    if (!squares.includes(square) || !readingsValid || occupiedMv - emptyMv < this.defaults.minDeltaMv) {
      throw new RangeError(`Impossible or insufficient calibration for ${square}`);
    }
    this.calibrations[square] = { ...this.defaults, emptyMv, occupiedMv };
    return this.calibrations[square];
  }
  classify(square, mv, previous = false) {
    if (!Number.isFinite(mv) || mv < 20 || mv > 3400) return { occupied: previous, valid: false };
    const calibration = this.calibrations[square];
    if (Math.abs(calibration.occupiedMv - calibration.emptyMv) < calibration.minDeltaMv) return { occupied: previous, valid: false };
    const threshold = (calibration.emptyMv + calibration.occupiedMv) / 2;
    const occupied = previous
      ? mv >= threshold - calibration.hysteresisMv
      : mv > threshold + calibration.hysteresisMv;
    return { occupied, valid: true };
  }
  get(square) {
    return { ...this.calibrations[square] };
  }
  save(path) {
    writeFileSync(path, JSON.stringify(this.calibrations, null, 2));
  }
  load(path) {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    for (const [square, calibration] of Object.entries(data)) {
      if (squares.includes(square)) this.calibrations[square] = { ...this.defaults, ...calibration };
    }
    return this;
  }
}

export default CalibrationManager;

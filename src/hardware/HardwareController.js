import { HARDWARE_PINS, MUXES } from '../configuration/hardware_pins.js';

const allSquares = MUXES.flatMap(mux => mux.squares);

export class HardwareController {
  constructor({ pins = HARDWARE_PINS } = {}) {
    this.pins = pins;
    this.connected = false;
  }
  async initialize() {
    this.connected = true;
    return this;
  }
  async selectMuxChannel(channel) {
    if (!Number.isInteger(channel) || channel < 0 || channel > 15) throw new RangeError(`Invalid MUX channel: ${channel}`);
  }
  async readMux() {
    throw new Error('Implement readMux in a hardware adapter');
  }
  async readMuxes() {
    const values = Array.from({ length: 16 }, () => []);
    for (let channel = 0; channel < 16; channel++) {
      values[channel] = await Promise.all(MUXES.map(mux => this.readMux(mux.index, channel)));
    }
    return values;
  }
  async showOLED(address, lines) {
    return { address, lines };
  }
  async connectWiFi() {
    return false;
  }
  async close() {
    this.connected = false;
  }
}

export class SimulatedHardwareController extends HardwareController {
  constructor(options = {}) {
    super(options);
    this.values = Object.fromEntries(MUXES.flatMap(mux => mux.squares.map(square => [
      square, options.occupied?.includes(square) ? 3260 : 550,
    ])));
    this.displays = {};
  }
  async readMux(mux, channel) {
    return this.values[MUXES[mux].squares[channel]];
  }
  setSquare(square, occupied) {
    if (!allSquares.includes(square)) throw new RangeError(`Invalid square: ${square}`);
    this.values[square] = occupied ? 3260 : 550;
  }
  setSquareVoltage(square, mv) {
    if (!(square in this.values)) throw new RangeError(`Invalid square: ${square}`);
    this.values[square] = mv;
  }
  setOccupancyMap(map) {
    for (const [square, occupied] of Object.entries(map)) this.setSquare(square, occupied);
  }
  async showOLED(address, lines) {
    this.displays[address] = [...lines];
    return this.displays[address];
  }
}

export default HardwareController;

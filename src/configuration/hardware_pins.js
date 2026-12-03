export const PINOUT_CONFIGURABLE = true;

export const HARDWARE_PINS = Object.freeze({
  s0: 21, s1: 22, s2: 23, s3: 16,
  muxSig: [0, 1, 2, 4], spareAdc1: [5, 6],
  i2c: { sda: 19, scl: 20 }, oled: { DESDE: 0x3c, HASTA: 0x3d },
});

export const ADC1_GPIO = new Set([0, 1, 2, 4, 5, 6]);

export function validateAdc1Pin(pin) {
  if (!ADC1_GPIO.has(pin)) throw new RangeError(`GPIO${pin} is not an exposed ADC1 pin`);
  return true;
}

export const MUXES = Object.freeze([0, 1, 2, 3].map(index => Object.freeze({
  index,
  gpio: HARDWARE_PINS.muxSig[index],
  squares: Object.freeze(Array.from({ length: 16 }, (_, channel) => {
    const file = String.fromCharCode(65 + (index % 2) * 4 + Math.floor(channel / 4));
    const rank = Math.floor(index / 2) * 4 + channel % 4 + 1;
    return `${file.toLowerCase()}${rank}`;
  })),
})));

export const SQUARE_MAP = Object.freeze(Object.fromEntries(MUXES.flatMap(mux => mux.squares.map((square, channel) => [
  square, Object.freeze({ mux: mux.index, channel, gpio: mux.gpio }),
]))));

export function squareToSensor(square) {
  const result = SQUARE_MAP[String(square).toLowerCase()];
  if (!result) throw new RangeError(`Invalid square: ${square}`);
  return result;
}

export function sensorToSquare(mux, channel) {
  const square = MUXES[mux]?.squares[channel];
  if (!square) throw new RangeError(`Invalid mux/channel: ${mux}/${channel}`);
  return square;
}

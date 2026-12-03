import { readFileSync, existsSync } from 'node:fs';

function readEnvFile(path = '.env') {
  if (!existsSync(path)) return {};
  return Object.fromEntries(readFileSync(path, 'utf8').split(/\r?\n/).flatMap(line => {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][\w]*)\s*=\s*(.*?)\s*$/);
    if (!match) return [];
    const value = match[2].replace(/^(['"])(.*)\1$/, '$2').replace(/\s+#.*$/, '');
    return [[match[1], value]];
  }));
}

const bool = (value, fallback) => value == null ? fallback : /^(1|true|yes|on)$/i.test(String(value));
const num = (value, fallback) => value == null || value === '' ? fallback : Number(value);

export function loadConfig(overrides = {}, env = process.env) {
  const source = { ...readEnvFile(), ...env, ...overrides };
  return Object.freeze({
    WIFI_SSID: source.WIFI_SSID || '',
    WIFI_PASSWORD: source.WIFI_PASSWORD || '',
    MQTT_HOST: source.MQTT_HOST || '',
    MQTT_PORT: num(source.MQTT_PORT, 1883),
    MQTT_QOS: num(source.MQTT_QOS, 1),
    MQTT_USE_WILDCARDS: bool(source.MQTT_USE_WILDCARDS, false),
    BOARD_ID: source.BOARD_ID || `board-${process.pid}`,
    MATCH_ID: source.MATCH_ID || '',
    calibration: Object.freeze({
      emptyMv: num(source.CALIBRATION_EMPTY_MV, 550),
      occupiedMv: num(source.CALIBRATION_OCCUPIED_MV, 3260),
      hysteresisMv: num(source.CALIBRATION_HYSTERESIS_MV, 80),
      minDeltaMv: num(source.CALIBRATION_MIN_DELTA_MV, 400),
    }),
    timing: Object.freeze({
      scanIntervalMs: num(source.SCAN_INTERVAL_MS, 40),
      debounceMs: num(source.DEBOUNCE_MS, 35),
      reconnectPeriodMs: num(source.MQTT_RECONNECT_MS, 1000),
    }),
  });
}

export const config = loadConfig();
export default config;

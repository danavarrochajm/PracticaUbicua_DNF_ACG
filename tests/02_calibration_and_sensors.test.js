import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CalibrationManager } from '../src/sensors/CalibrationManager.js';
import { SensorManager } from '../src/sensors/SensorManager.js';
import { SimulatedHardwareController } from '../src/hardware/HardwareController.js';

test('per-square calibration, persistence, voltage validation, filtering and diagnostics', async () => {
  const hardware = new SimulatedHardwareController({ occupied: ['e4'] });
  const calibration = new CalibrationManager();
  calibration.calibrate('e4', { emptyMv: 500, occupiedMv: 3000 });
  assert.equal(calibration.classify('e4', 1750).occupied, false);
  assert.equal(calibration.classify('e4', 2000).occupied, true);
  assert.equal(calibration.classify('e4', 1740, true).occupied, true);
  assert.equal(calibration.classify('e4', 1650, true).occupied, false);
  assert.equal(calibration.classify('e4', 0).valid, false);
  assert.equal(calibration.classify('e4', 3500).valid, false);
  const folder = mkdtempSync(join(tmpdir(), 'chess-cal-'));
  try {
    calibration.save(join(folder, 'cal.json'));
    assert.equal(new CalibrationManager().load(join(folder, 'cal.json')).get('e4').occupiedMv, 3000);
  } finally { rmSync(folder, { recursive: true, force: true }); }

  const sensors = new SensorManager({ hardware, calibration, filterWindow: 3 });
  const initial = await sensors.prime();
  assert.equal(initial.e4, true);
  assert.deepEqual(sensors.drainEvents(), []);
  assert.equal((await sensors.scan()).e4, true);
  const diagnostics = sensors.getDiagnostics();
  assert.equal(diagnostics.sensors.length, 64);
  assert.ok(diagnostics.lastScanUs > 0);
  assert.deepEqual(Object.keys(diagnostics.sensors.find(sensor => sensor.square === 'e4')).sort(), ['channel', 'emptyMv', 'faulty', 'filteredMv', 'gpio', 'occupied', 'occupiedMv', 'rawMv', 'square', 'thresholdMv', 'valid', 'mux'].sort());

  hardware.setSquareVoltage('a1', 0);
  await sensors.scan();
  assert.ok(sensors.getDiagnostics().faultySquares.includes('a1'));
  hardware.setSquareVoltage('a1', 550);
  hardware.setSquareVoltage('a2', 3500);
  await sensors.scan();
  assert.ok(sensors.getDiagnostics().faultySquares.includes('a2'));
});

test('simulator accepts exact occupancy maps and voltage injection', () => {
  const hardware = new SimulatedHardwareController();
  hardware.setOccupancyMap({ a1: true, h8: true });
  hardware.setSquareVoltage('b2', 1234);
  assert.equal(hardware.values.a1, 3260);
  assert.equal(hardware.values.h8, 3260);
  assert.equal(hardware.values.b2, 1234);
});

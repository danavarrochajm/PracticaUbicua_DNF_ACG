#pragma once

#include "HardwareController.h"
#include <Preferences.h>

struct SensorEvent {
  uint8_t square;
  bool occupied;
  uint16_t mv;
  uint32_t at;
};

class SensorManager {
public:
  bool occupancy[64]{};
  int empty[64], full[64];
  float history[64][3]{};
  uint8_t samples[64]{};
  bool invalid[64]{};
  int lastRawMv[64]{}, lastFilteredMv[64]{};
  uint32_t lastScanUs = 0;
  SensorEvent events[256]{};
  uint16_t head = 0, tail = 0;
  Preferences prefs;
  bool sim = false;
  bool simValues[64]{};
  HardwareController *hardware = nullptr;

  SensorManager() {
    for (int i = 0; i < 64; ++i) {
      empty[i] = hw::emptyMv;
      full[i] = hw::occupiedMv;
    }
  }

  void begin() {
    prefs.begin("chesscal", false);
    for (int i = 0; i < 64; ++i) {
      String key = "e" + String(i);
      empty[i] = prefs.getUShort(key.c_str(), empty[i]);
      key = "f" + String(i);
      full[i] = prefs.getUShort(key.c_str(), full[i]);
    }
  }

  int scan(bool out[64]) {
    const uint32_t start = micros();
    int raw[64]{};
    scanChannels(raw);
    for (int i = 0; i < 64; ++i) {
      const int mv =
          sim ? (simValues[i] ? hw::occupiedMv : hw::emptyMv) : raw[i];
      lastRawMv[i] = mv;
      if (mv < hw::invalidMinMv || mv > hw::invalidMaxMv) {
        invalid[i] = true;
        lastFilteredMv[i] = mv;
        out[i] = occupancy[i];
        continue;
      }

      invalid[i] = false;
      history[i][samples[i] % 3] = mv;
      if (samples[i] < 3)
        ++samples[i];
      float avg = 0;
      for (int j = 0; j < samples[i]; ++j)
        avg += history[i][j];
      avg /= samples[i];
      lastFilteredMv[i] = int(avg);
      const int mid = (empty[i] + full[i]) / 2;
      const bool next = occupancy[i] ? avg >= mid - hw::hysteresisMv
                                     : avg > mid + hw::hysteresisMv;
      if (next != occupancy[i]) {
        occupancy[i] = next;
        const uint16_t n = (head + 1) % 256;
        if (n != tail) {
          events[head] = {uint8_t(i), next, uint16_t(avg), millis()};
          head = n;
        }
      }
      out[i] = occupancy[i];
    }
    lastScanUs = micros() - start;
    return 64;
  }

  void prime(bool out[64]) {
    const uint32_t start = micros();
    scanChannels(lastRawMv);
    for (int i = 0; i < 64; ++i) {
      const int mv =
          sim ? (simValues[i] ? hw::occupiedMv : hw::emptyMv) : lastRawMv[i];
      lastRawMv[i] = mv;
      invalid[i] = mv < hw::invalidMinMv || mv > hw::invalidMaxMv;
      history[i][0] = history[i][1] = history[i][2] = mv;
      samples[i] = 3;
      lastFilteredMv[i] = mv;
      occupancy[i] = !invalid[i] && mv >= (empty[i] + full[i]) / 2;
      out[i] = occupancy[i];
    }
    head = tail = 0;
    lastScanUs = micros() - start;
  }

  void scanChannels(int raw[64]) {
    if (!hardware)
      return;
    for (int channel = 0; channel < 16; ++channel) {
      hardware->selectChannel(channel);
      for (int mux = 0; mux < 4; ++mux)
        raw[hw::squareIndex(mux, channel)] = hardware->readMv(mux);
    }
  }

  void attach(HardwareController &h) {
    hardware = &h;
  }
  bool popEvent(SensorEvent &event) {
    if (tail == head)
      return false;
    event = events[tail];
    tail = (tail + 1) % 256;
    return true;
  }

  bool calibrate(bool occupiedSample, const bool mask[64]) {
    int raw[64]{};
    scanChannels(raw);
    for (int i = 0; i < 64; ++i) {
      if (!mask[i])
        continue;
      if (occupiedSample)
        full[i] = raw[i];
      else
        empty[i] = raw[i];
      if (full[i] - empty[i] < hw::minCalibrationDeltaMv)
        return false;
    }
    return true;
  }

  void save() {
    for (int i = 0; i < 64; ++i) {
      String key = "e" + String(i);
      prefs.putUShort(key.c_str(), empty[i]);
      key = "f" + String(i);
      prefs.putUShort(key.c_str(), full[i]);
    }
  }

  void reset() {
    for (int i = 0; i < 64; ++i) {
      empty[i] = hw::emptyMv;
      full[i] = hw::occupiedMv;
    }
    prefs.clear();
  }

  void dump() const {
    for (int i = 0; i < 64; ++i) {
      const int row = i / 8, column = i % 8;
      const int mux = (row / 4) * 2 + column / 4;
      const int channel = (row % 4) * 4 + column % 4;
      Serial.printf(
          "%s mv=%d filtered=%d threshold=%d mux=%d channel=%d gpio=%d %s%s\n",
          hw::squareName(i).c_str(), lastRawMv[i], lastFilteredMv[i],
          (empty[i] + full[i]) / 2, mux + 1, channel,
          hardware ? hw::signalPins[mux] : -1,
          occupancy[i] ? "occupied" : "empty", invalid[i] ? " INVALID" : "");
    }
    Serial.printf("lastScanUs=%lu\n", (unsigned long)lastScanUs);
  }
};

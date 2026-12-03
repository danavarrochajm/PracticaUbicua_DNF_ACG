#pragma once

#include "ChessEngine.h"

struct OccupancyChange {
  uint8_t square;
  bool from, to;
};

struct AuditEntry {
  uint8_t type;
  uint32_t at;
  uint16_t seq;
};

struct PendingRemoteMove {
  bool active = false;
  String json, uci;
  uint16_t seq = 0;
  bool expected[64]{};
};

class BoardState {
public:
  ChessEngine engine;
  bool live[64]{}, confirmed[64]{};
  PendingRemoteMove pending;
  String lastMove;
  AuditEntry audit[32]{};
  uint8_t auditHead = 0;

  BoardState() {
    engine.occupancy(live);
    memcpy(confirmed, live, sizeof(live));
  }

  void record(uint8_t type, uint16_t seq = 0) {
    audit[auditHead] = {type, millis(), seq};
    auditHead = (auditHead + 1) % 32;
  }

  uint8_t diff(const bool *a, const bool *b, OccupancyChange *out,
               uint8_t capacity = 64) const {
    uint8_t count = 0;
    for (int i = 0; i < 64; ++i)
      if (a[i] != b[i] && count < capacity)
        out[count++] = {uint8_t(i), a[i], b[i]};
    return count;
  }
};

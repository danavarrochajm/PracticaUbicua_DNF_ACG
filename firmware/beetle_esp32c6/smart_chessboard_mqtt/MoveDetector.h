#pragma once

#include "BoardState.h"
#include "SensorManager.h"

struct MoveDetectionResult {
  enum Status { NONE, CANCELED, INCOMPLETE, COMPLETE, ILLEGAL } status = NONE;
  String uci;
  String hint;
  int errorSquare = -1;
};

class MoveDetector {
public:
  char promotion = hw::defaultPromotion;
  bool baseline[64]{};
  String hint;
  SensorEvent transient[256]{};
  uint16_t transientCount = 0;

  void reset(const bool *occupancy) {
    memcpy(baseline, occupancy, 64);
    transientCount = 0;
    hint = "";
  }

  void setPromotion(char value) {
    if (value == 'q' || value == 'r' || value == 'b' || value == 'n')
      promotion = value;
  }

  MoveDetectionResult detect(const bool *occupancy, ChessEngine &engine,
                             const SensorEvent *events, uint8_t count) {
    for (uint8_t i = 0; i < count && transientCount < 256; ++i)
      transient[transientCount++] = events[i];

    if (memcmp(occupancy, baseline, 64) == 0) {
      if (transientCount) {
        transientCount = 0;
        return {MoveDetectionResult::CANCELED};
      }
      return {};
    }

    const auto moves = engine.legalMoves();
    for (const ChessMove &move : moves) {
      if (move.promotion && move.promotion != promotion)
        continue;
      ChessEngine simulated = engine;
      simulated.applyUnchecked(move);
      bool expected[64];
      simulated.occupancy(expected);
      if (memcmp(expected, occupancy, 64) != 0)
        continue;
      if (move.capture && !move.ep && !wasVacated(move.to))
        continue;
      return {MoveDetectionResult::COMPLETE, move.uci(), "", -1};
    }

    int removed[4], added[4], nr = 0, na = 0;
    for (int i = 0; i < 64; ++i) {
      if (baseline[i] && !occupancy[i] && nr < 4)
        removed[nr++] = i;
      if (!baseline[i] && occupancy[i] && na < 4)
        added[na++] = i;
    }
    for (const ChessMove &move : moves) {
      if (move.promotion && move.promotion != promotion)
        continue;
      if (move.castle && nr == 1 && na == 1 && removed[0] == move.from &&
          added[0] == move.to)
        return {MoveDetectionResult::INCOMPLETE, "", "MOVER TORRE", move.to};
      if (move.ep && nr == 1 && na == 1 && removed[0] == move.from &&
          added[0] == move.to) {
        const int victim = move.to + (engine.white ? -8 : 8);
        return {MoveDetectionResult::INCOMPLETE, "",
                "RETIRAR " + hw::squareName(victim), victim};
      }
      if (nr == 1 && na == 1 && removed[0] == move.from && added[0] == move.to)
        return {MoveDetectionResult::INCOMPLETE, "", "COMPLETAR MOVIMIENTO",
                move.to};
      if (move.ep && nr == 1 && na == 0) {
        const int victim = move.to + (engine.white ? -8 : 8);
        if (removed[0] == victim)
          return {MoveDetectionResult::INCOMPLETE, "", "MOVER PEON", move.to};
      }
      if (move.ep && nr == 2 && na == 1) {
        const int victim = move.to + (engine.white ? -8 : 8);
        bool fromRemoved = false, victimRemoved = false,
             destinationAdded = false;
        for (int i = 0; i < nr; ++i) {
          fromRemoved |= removed[i] == move.from;
          victimRemoved |= removed[i] == victim;
        }
        for (int i = 0; i < na; ++i)
          destinationAdded |= added[i] == move.to;
        if (fromRemoved && victimRemoved && destinationAdded)
          return {MoveDetectionResult::INCOMPLETE, "", "COMPLETAR MOVIMIENTO",
                  move.to};
      }
    }
    int errorSquare = -1;
    for (int i = 0; i < 64; ++i) {
      if (baseline[i] != occupancy[i]) {
        errorSquare = i;
        break;
      }
    }
    return {MoveDetectionResult::ILLEGAL, "", "MOVIMIENTO ILEGAL", errorSquare};
  }

private:
  bool wasVacated(int square) const {
    for (int i = 0; i < transientCount; ++i)
      if (transient[i].square == square && !transient[i].occupied)
        return true;
    return false;
  }
};

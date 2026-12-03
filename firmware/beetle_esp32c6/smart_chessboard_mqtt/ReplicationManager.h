#pragma once

#include "BoardState.h"

enum class ReplicationStatus { COMPLETED, IN_PROGRESS, ERROR };

struct ReplicationResult {
  ReplicationStatus status;
  int errorSquare = -1;
  int expectedSquare = -1;
};

struct ReplicationStep {
  enum Type { NONE, REMOVE, MOVE } type = NONE;
  int fromSq = -1;
  int toSq = -1;
  char promotedTo = 0;
};

class ReplicationManager {
public:
  PendingRemoteMove p;
  bool before[64]{};
  String removals[4], movesFrom[4], movesTo[4];
  char promotions[4]{};
  uint8_t removalCount = 0, moveCount = 0, moveIndex = 0, removeIndex = 0;

  void begin(JsonVariantConst msg, const bool *expected,
             const bool *initial = nullptr) {
    p.active = true;
    p.uci = msg["uci"].as<String>();
    p.seq = msg["seq"] | 0;
    memcpy(p.expected, expected, 64);
    memcpy(before, initial ? initial : expected, 64);
    removeIndex = moveIndex = removalCount = moveCount = 0;
    JsonArrayConst removalsIn =
        msg["atomic_actions"]["removals"].as<JsonArrayConst>();
    for (JsonVariantConst item : removalsIn)
      if (removalCount < 4)
        removals[removalCount++] = item["at"].as<String>();
    JsonArrayConst movesIn =
        msg["atomic_actions"]["moves"].as<JsonArrayConst>();
    for (JsonVariantConst item : movesIn) {
      if (moveCount >= 4)
        break;
      movesFrom[moveCount] = item["from"].as<String>();
      movesTo[moveCount] = item["to"].as<String>();
      const String promotion = item["promoted_to"] | "";
      promotions[moveCount] = promotion.length()
                                  ? promotion.charAt(0)
                                  : (p.uci.length() > 4 ? p.uci.charAt(4) : 0);
      ++moveCount;
    }
  }

  ReplicationStep nextStep() const {
    if (!p.active)
      return {};
    if (removeIndex < removalCount)
      return {ReplicationStep::REMOVE, hw::squareIndex(removals[removeIndex]),
              -1, 0};
    if (moveIndex < moveCount)
      return {ReplicationStep::MOVE, hw::squareIndex(movesFrom[moveIndex]),
              hw::squareIndex(movesTo[moveIndex]), promotions[moveIndex]};
    return {};
  }

  ReplicationResult observe(const bool *occupancy) {
    if (!p.active)
      return {ReplicationStatus::ERROR};
    for (int square = 0; square < 64; ++square) {
      bool allowed = false;
      for (int i = 0; i < removalCount; ++i)
        allowed |= hw::squareIndex(removals[i]) == square;
      for (int i = 0; i < moveCount; ++i)
        allowed |= hw::squareIndex(movesFrom[i]) == square ||
                   hw::squareIndex(movesTo[i]) == square;
      if (!allowed && occupancy[square] != before[square])
        return {ReplicationStatus::ERROR, square,
                !occupancy[square] && p.expected[square]
                    ? square
                    : currentDestination()};
    }

    while (removeIndex < removalCount) {
      const int square = hw::squareIndex(removals[removeIndex]);
      if (square >= 0 && !occupancy[square])
        ++removeIndex;
      else
        break;
    }
    while (removeIndex == removalCount && moveIndex < moveCount) {
      const int from = hw::squareIndex(movesFrom[moveIndex]);
      const int to = hw::squareIndex(movesTo[moveIndex]);
      if (from >= 0 && to >= 0 && !occupancy[from] && occupancy[to])
        ++moveIndex;
      else
        break;
    }

    if (removeIndex == removalCount && moveIndex == moveCount &&
        memcmp(occupancy, p.expected, 64) == 0) {
      p.active = false;
      return {ReplicationStatus::COMPLETED};
    }
    for (int square = 0; square < 64; ++square) {
      if (occupancy[square] == p.expected[square])
        continue;
      if (occupancy[square])
        return {ReplicationStatus::ERROR, square, currentDestination()};
      return {ReplicationStatus::IN_PROGRESS, -1, square};
    }
    return {ReplicationStatus::IN_PROGRESS};
  }

  void clear() {
    p.active = false;
  }

private:
  int currentDestination() const {
    if (moveIndex < moveCount)
      return hw::squareIndex(movesTo[moveIndex]);
    return -1;
  }
};

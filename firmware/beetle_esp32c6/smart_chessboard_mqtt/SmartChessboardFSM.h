#pragma once

#include "DisplayManager.h"
#include "MQTTManager.h"
#include "MoveDetector.h"
#include "ReplicationManager.h"

enum class FSMState {
  WAIT_GAME,
  WAIT_REMOTE_MOVE,
  VALIDATE_REMOTE_MESSAGE,
  PREPARE_REMOTE_REPLICATION,
  SHOW_REMOTE_MOVE,
  REPLICATE_REMOTE_MOVE,
  VERIFY_REMOTE_MOVE,
  ERROR_CORRECTION,
  LOCAL_TURN,
  DETECT_LOCAL_MOVE,
  VALIDATE_LOCAL_MOVE,
  LOCAL_ERROR,
  PUBLISH_LOCAL_MOVE,
  GAME_OVER
};

static const char *FSM_NAMES[] = {"WAIT_GAME",
                                  "WAIT_REMOTE_MOVE",
                                  "VALIDATE_REMOTE_MESSAGE",
                                  "PREPARE_REMOTE_REPLICATION",
                                  "SHOW_REMOTE_MOVE",
                                  "REPLICATE_REMOTE_MOVE",
                                  "VERIFY_REMOTE_MOVE",
                                  "ERROR_CORRECTION",
                                  "LOCAL_TURN",
                                  "DETECT_LOCAL_MOVE",
                                  "VALIDATE_LOCAL_MOVE",
                                  "LOCAL_ERROR",
                                  "PUBLISH_LOCAL_MOVE",
                                  "GAME_OVER"};

class SmartChessboardFSM {
public:
  BoardState board;
  SensorManager &sensors;
  MQTTManager &mqtt;
  DisplayManager &display;
  MoveDetector detector;
  ReplicationManager replication;
  FSMState state = FSMState::WAIT_GAME;
  String match = MATCH_ID, color = "white", peerBoardId;
  uint16_t seq = 0;
  bool running = false;
  ReplicationStep shownStep{};

  SmartChessboardFSM(SensorManager &sensorManager, MQTTManager &mqttManager,
                     DisplayManager &displayManager)
      : sensors(sensorManager), mqtt(mqttManager), display(displayManager) {
  }

  void refreshDisplay() {
    const String turn = board.engine.white ? "BLANCAS" : "NEGRAS";
    if (state == FSMState::GAME_OVER) {
      display.showGameOver(board.engine.isCheckmate() ? "JAQUE MATE" : "TABLAS",
                           board.engine.isCheckmate()
                               ? (board.engine.white ? "NEGRAS" : "BLANCAS")
                               : "-");
      return;
    }
    if (state == FSMState::LOCAL_TURN)
      display.showLocalTurn(color, board.engine.full,
                            board.engine.inCheck(board.engine.white));
    else
      display.showConnection(WiFi.isConnected(), mqtt.connected, match,
                             BOARD_ID, color, turn);
  }

  void startGame(JsonDocument &document) {
    const String whiteBoard = document["white_board_id"] | "";
    const String blackBoard = document["black_board_id"] | "";
    if (whiteBoard == BOARD_ID) {
      color = "white";
      peerBoardId = blackBoard;
    } else if (blackBoard == BOARD_ID) {
      color = "black";
      peerBoardId = whiteBoard;
    } else {
      return;
    }
    match = document["match_id"].as<String>();
    mqtt.match = match;
    if (document["initial_fen"].is<const char *>())
      board.engine.loadFen(document["initial_fen"].as<String>());
    seq = 0;
    board.pending.active = false;
    replication.clear();
    discardSensorEvents();
    detector.reset(board.live);
    memcpy(board.confirmed, board.live, 64);
    state = board.engine.white == (color == "white")
                ? FSMState::LOCAL_TURN
                : FSMState::WAIT_REMOTE_MOVE;
    refreshDisplay();
  }

  void handle(MQTTMessage &message) {
    JsonDocument document;
    if (deserializeJson(document, message.payload) || !mqtt.valid(document))
      return;
    const String eventType = document["event_type"].as<String>();
    if (eventType == "game_start") {
      startGame(document);
      return;
    }
    if (eventType == "resync_request" &&
        match == document["match_id"].as<String>()) {
      JsonDocument response;
      response["event_type"] = "resync_state";
      response["match_id"] = match;
      response["seq"] = seq;
      response["fen"] = board.engine.fen();
      mqtt.publishJson("chess/match/" + match + "/sync", response);
      return;
    }
    if (eventType != "move" || state == FSMState::REPLICATE_REMOTE_MOVE ||
        state == FSMState::ERROR_CORRECTION)
      return;

    const FSMState previousState = state;
    state = FSMState::VALIDATE_REMOTE_MESSAGE;
    const String messageMatch = document["match_id"].as<String>();
    const String senderBoard = document["board_id"].as<String>();
    const String playerColor = document["player_color"].as<String>();
    const uint16_t messageSeq = document["seq"] | 0;
    const String uci = document["uci"].as<String>();
    if (messageMatch != match || senderBoard != peerBoardId ||
        playerColor == color ||
        (playerColor != "white" && playerColor != "black") ||
        messageSeq <= seq) {
      state = previousState;
      return;
    }
    if (messageSeq != seq + 1) {
      JsonDocument request;
      request["event_type"] = "resync_request";
      request["match_id"] = match;
      request["expected_seq"] = seq + 1;
      mqtt.publishJson("chess/match/" + match + "/sync", request);
      state = previousState;
      return;
    }
    const String expectedColor = board.engine.white ? "white" : "black";
    if (playerColor != expectedColor || !board.engine.validate(uci) ||
        !board.engine.verifyMove(document.as<JsonVariantConst>())) {
      state = previousState;
      return;
    }

    state = FSMState::PREPARE_REMOTE_REPLICATION;
    ChessEngine next = board.engine;
    next.buildMove(uci);
    next.occupancy(board.pending.expected);
    board.pending.active = true;
    board.pending.uci = uci;
    board.pending.seq = messageSeq;
    board.pending.json = message.payload;
    replication.begin(document.as<JsonVariantConst>(), board.pending.expected,
                      board.live);
    state = FSMState::SHOW_REMOTE_MOVE;
    shownStep = {};
    updateReplicationDisplay();
    state = FSMState::REPLICATE_REMOTE_MOVE;
  }

  void tick() {
    MQTTMessage message;
    while (mqtt.poll(message))
      handle(message);
    bool occupancy[64];
    sensors.scan(occupancy);
    memcpy(board.live, occupancy, 64);

    if (mqtt.justReconnected) {
      mqtt.justReconnected = false;
      if (board.pending.active) {
        JsonDocument request;
        request["event_type"] = "resync_request";
        request["match_id"] = match;
        request["seq"] = board.pending.seq;
        request["pending_uci"] = board.pending.uci;
        mqtt.publishJson("chess/match/" + match + "/sync", request);
      }
    }

    if (state == FSMState::REPLICATE_REMOTE_MOVE ||
        state == FSMState::ERROR_CORRECTION) {
      const bool correcting = state == FSMState::ERROR_CORRECTION;
      const ReplicationResult result = replication.observe(occupancy);
      if (result.status == ReplicationStatus::COMPLETED) {
        state = FSMState::VERIFY_REMOTE_MOVE;
        board.engine.buildMove(board.pending.uci);
        seq = board.pending.seq;
        memcpy(board.confirmed, occupancy, 64);
        board.pending.active = false;
        discardSensorEvents();
        detector.reset(occupancy);
        state = board.engine.isGameOver()
                    ? FSMState::GAME_OVER
                    : (board.engine.white == (color == "white")
                           ? FSMState::LOCAL_TURN
                           : FSMState::WAIT_REMOTE_MOVE);
        refreshDisplay();
      } else if (result.status == ReplicationStatus::ERROR) {
        state = FSMState::ERROR_CORRECTION;
        display.showError(result.errorSquare, result.expectedSquare);
      } else {
        state = FSMState::REPLICATE_REMOTE_MOVE;
        if (correcting)
          shownStep = {};
        updateReplicationDisplay();
      }
      return;
    }

    if (state == FSMState::LOCAL_ERROR) {
      if (memcmp(occupancy, board.confirmed, 64) == 0) {
        discardSensorEvents();
        detector.reset(occupancy);
        state = FSMState::LOCAL_TURN;
        refreshDisplay();
      }
      return;
    }
    if (state != FSMState::LOCAL_TURN && state != FSMState::DETECT_LOCAL_MOVE)
      return;

    SensorEvent events[32];
    uint8_t eventCount = 0;
    SensorEvent sensorEvent;
    while (eventCount < 32 && sensors.popEvent(sensorEvent))
      events[eventCount++] = sensorEvent;
    state = FSMState::DETECT_LOCAL_MOVE;
    const MoveDetectionResult result =
        detector.detect(occupancy, board.engine, events, eventCount);
    if (result.status == MoveDetectionResult::CANCELED) {
      state = FSMState::LOCAL_TURN;
      refreshDisplay();
      return;
    }
    if (result.status == MoveDetectionResult::INCOMPLETE) {
      display.showLocalHint(result.hint);
      return;
    }
    if (result.status == MoveDetectionResult::ILLEGAL) {
      state = FSMState::LOCAL_ERROR;
      display.showLocalError(result.hint,
                             result.errorSquare >= 0 ? result.errorSquare : 0);
      return;
    }
    if (result.status != MoveDetectionResult::COMPLETE)
      return;

    state = FSMState::VALIDATE_LOCAL_MOVE;
    JsonDocument moveData;
    if (!board.engine.buildMove(result.uci, &moveData)) {
      state = FSMState::LOCAL_ERROR;
      display.showLocalError("MOVIMIENTO ILEGAL", 0);
      return;
    }
    state = FSMState::PUBLISH_LOCAL_MOVE;
    JsonDocument outgoing;
    outgoing["event_type"] = "move";
    outgoing["match_id"] = match;
    outgoing["seq"] = ++seq;
    outgoing["timestamp"] = time(nullptr);
    outgoing["board_id"] = BOARD_ID;
    outgoing["player_color"] = color;
    outgoing["uci"] = result.uci;
    outgoing["atomic_actions"] = moveData["atomic_actions"];
    outgoing["game_context"] = moveData["game_context"];
    mqtt.publishJson("chess/match/" + match + "/move", outgoing);
    memcpy(board.confirmed, occupancy, 64);
    detector.reset(occupancy);
    state = board.engine.isGameOver() ? FSMState::GAME_OVER
                                      : FSMState::WAIT_REMOTE_MOVE;
    refreshDisplay();
  }

private:
  void discardSensorEvents() {
    SensorEvent event;
    while (sensors.popEvent(event)) {
    }
  }

  void updateReplicationDisplay() {
    const ReplicationStep step = replication.nextStep();
    if (step.type == shownStep.type && step.fromSq == shownStep.fromSq &&
        step.toSq == shownStep.toSq && step.promotedTo == shownStep.promotedTo)
      return;
    shownStep = step;
    if (step.type == ReplicationStep::REMOVE)
      display.showRemoval(step.fromSq);
    else if (step.type == ReplicationStep::MOVE) {
      String promotion;
      switch (step.promotedTo) {
      case 'q':
        promotion = "DAMA";
        break;
      case 'r':
        promotion = "TORRE";
        break;
      case 'b':
        promotion = "ALFIL";
        break;
      case 'n':
        promotion = "CABALLO";
        break;
      }
      display.showRemoteMove(step.fromSq, step.toSq, promotion);
    }
  }
};

#include "SmartChessboardFSM.h"

HardwareController hardware;
SensorManager sensors;
MQTTManager mqtt;
DisplayManager display;
SmartChessboardFSM fsm(sensors, mqtt, display);
String command;
bool sampleMask[64];

void help() {
  Serial.println(
      F("status | diag | cal empty | cal occ | cal save | cal reset | promo "
        "q|r|b|n | sim on|off | lift <sq> | place <sq> | help"));
}

void handleCommand(String input) {
  input.trim();
  input.toLowerCase();
  if (input == "help") {
    help();
    return;
  }
  if (input == "status") {
    Serial.printf("state=%s wifi=%s mqtt=%s match=%s seq=%u scan=%luus\n",
                  FSM_NAMES[(int)fsm.state], WiFi.isConnected() ? "up" : "down",
                  mqtt.connected ? "up" : "down", fsm.match.c_str(), fsm.seq,
                  (unsigned long)sensors.lastScanUs);
    return;
  }
  if (input == "diag") {
    sensors.dump();
    return;
  }
  if (input == "cal save") {
    sensors.save();
    Serial.println("calibration saved");
    return;
  }
  if (input == "cal reset") {
    sensors.reset();
    Serial.println("calibration reset");
    return;
  }
  if (input == "cal empty" || input == "cal occ") {
    bool occupancy[64];
    sensors.scan(occupancy);
    memset(sampleMask, 1, sizeof(sampleMask));
    const bool ok = sensors.calibrate(input.endsWith("occ"), sampleMask);
    Serial.println(ok ? "sample accepted" : "invalid calibration delta");
    return;
  }
  if (input.startsWith("promo ")) {
    fsm.detector.setPromotion(input.charAt(6));
    return;
  }
  if (input == "sim on" || input == "sim off") {
    sensors.sim = input.endsWith("on");
    Serial.printf("simulation %s\n", sensors.sim ? "on" : "off");
    return;
  }
  if (input.startsWith("lift ") || input.startsWith("place ")) {
    const String square = input.substring(input.indexOf(' ') + 1);
    const int index = hw::squareIndex(square);
    if (index < 0) {
      Serial.println("invalid square");
      return;
    }
    sensors.simValues[index] = input.startsWith("place ");
    sensors.sim = true;
    return;
  }
  Serial.println("unknown command");
}

void setup() {
  Serial.begin(115200);
  delay(250);
  hardware.begin();
  display.begin();
  sensors.attach(hardware);
  sensors.begin();
  bool occupancy[64];
  sensors.prime(occupancy);
  memcpy(fsm.board.live, occupancy, 64);
  memcpy(fsm.board.confirmed, occupancy, 64);
  fsm.detector.reset(occupancy);
  mqtt.begin();
  Serial.println(F("Beetle ESP32-C6 smart chessboard"));
  help();
}

void loop() {
  hardware.maintainWiFi();
  fsm.tick();
  while (Serial.available()) {
    const char character = Serial.read();
    if (character == '\n' || character == '\r') {
      if (command.length()) {
        handleCommand(command);
        command = "";
      }
    } else if (command.length() < 120) {
      command += character;
    }
  }
  delay(1);
}

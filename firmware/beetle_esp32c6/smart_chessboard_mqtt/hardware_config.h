#pragma once
#include <Arduino.h>
#include <array>
#if __has_include("secrets.h")
#include "secrets.h"
#endif
#ifndef WIFI_SSID
#define WIFI_SSID ""
#define WIFI_PASSWORD ""
#define MQTT_HOST ""
#define MQTT_PORT 1883
#define MQTT_USERNAME ""
#define MQTT_PASSWORD ""
#define BOARD_ID "beetle-c6"
#define MATCH_ID ""
#endif
#ifndef MUX_S0
#define MUX_S0 21
#define MUX_S1 22
#define MUX_S2 23
#define MUX_S3 16
#endif
#ifndef MUX_SIG1
#define MUX_SIG1 0
#define MUX_SIG2 1
#define MUX_SIG3 2
#define MUX_SIG4 4
#endif
#ifndef OLED_SDA
#define OLED_SDA 19
#define OLED_SCL 20
#endif
namespace hw {
constexpr int selectPins[4] = {MUX_S0, MUX_S1, MUX_S2, MUX_S3};
constexpr int signalPins[4] = {MUX_SIG1, MUX_SIG2, MUX_SIG3, MUX_SIG4};
constexpr int allowedAdc1[6] = {0, 1, 2, 4, 5, 6};
constexpr bool exposedAdc(int p) {
  for (int v : allowedAdc1)
    if (v == p)
      return true;
  return false;
}
static_assert(exposedAdc(MUX_SIG1) && exposedAdc(MUX_SIG2) &&
                  exposedAdc(MUX_SIG3) && exposedAdc(MUX_SIG4),
              "MUX signal must use an exposed ADC1 GPIO (0,1,2,4,5,6)");
constexpr uint8_t oledFrom = 0x3c, oledTo = 0x3d;
constexpr uint32_t settleUs = 15;
constexpr int emptyMv = 550, occupiedMv = 3260, hysteresisMv = 80,
              minCalibrationDeltaMv = 400;
constexpr int invalidMinMv = 20, invalidMaxMv = 3400;
constexpr char defaultPromotion = 'q';
constexpr int squareIndex(int mux, int channel) {
  return (((mux / 2) * 4 + channel % 4) * 8) + ((mux % 2) * 4 + channel / 4);
}
inline String squareName(int i) {
  String s;
  s += char('a' + i % 8);
  s += char('1' + i / 8);
  return s;
}
inline int squareIndex(const String &s) {
  if (s.length() != 2 || s[0] < 'a' || s[0] > 'h' || s[1] < '1' || s[1] > '8')
    return -1;
  return (s[1] - '1') * 8 + s[0] - 'a';
}
} // namespace hw

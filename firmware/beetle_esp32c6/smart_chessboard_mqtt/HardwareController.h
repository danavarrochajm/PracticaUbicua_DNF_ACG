#pragma once

#include "hardware_config.h"
#include <WiFi.h>
#include <Wire.h>

class HardwareController {
public:
  bool oledFromOk = false, oledToOk = false;

  void begin() {
    for (int pin : hw::selectPins)
      pinMode(pin, OUTPUT);
    analogReadResolution(12);
    analogSetAttenuation(ADC_11db);
    Wire.begin(OLED_SDA, OLED_SCL);
    WiFi.mode(WIFI_STA);
  }

  void selectChannel(uint8_t channel) {
    for (int bit = 0; bit < 4; ++bit)
      digitalWrite(hw::selectPins[bit], (channel >> bit) & 1);
    delayMicroseconds(hw::settleUs);
  }

  int readMv(uint8_t mux) {
    return analogReadMilliVolts(hw::signalPins[mux]);
  }

  void maintainWiFi() {
    static uint32_t retry = 0;
    if (WiFi.status() == WL_CONNECTED || millis() - retry < 5000)
      return;
    retry = millis();
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  }
};

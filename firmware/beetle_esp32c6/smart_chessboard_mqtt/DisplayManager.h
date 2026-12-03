#pragma once

#include "hardware_config.h"
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

class DisplayManager {
  Adafruit_SSD1306 oled1{128, 64, &Wire, -1}, oled2{128, 64, &Wire, -1};
  bool oled1Ok = false, oled2Ok = false;

  void show(Adafruit_SSD1306 &display, bool ok, const String &title,
            const String &line) {
    if (!ok)
      return;
    display.clearDisplay();
    display.setTextColor(SSD1306_WHITE);
    display.setTextSize(1);
    display.setCursor(0, 0);
    display.println(title);
    display.setTextSize(2);
    display.setCursor(0, 25);
    display.println(line);
    display.display();
  }

public:
  void begin() {
    oled1Ok = oled1.begin(SSD1306_SWITCHCAPVCC, hw::oledFrom);
    oled2Ok = oled2.begin(SSD1306_SWITCHCAPVCC, hw::oledTo);
  }

  void showConnection(bool wifiOk, bool mqttOk, const String &matchId,
                      const String &boardId, const String &color,
                      const String &turn) {
    show(oled1, oled1Ok, String("WiFi ") + (wifiOk ? "OK" : "OFF"),
         String("MQTT ") + (mqttOk ? "OK" : "OFF"));
    show(oled2, oled2Ok, matchId + " " + boardId, color + " " + turn);
  }

  void showRemoteMove(int fromSq, int toSq, const String &promoName) {
    show(oled1, oled1Ok, "DESDE", hw::squareName(fromSq));
    show(oled2, oled2Ok, "HASTA",
         hw::squareName(toSq) + (promoName.length() ? " " + promoName : ""));
  }

  void showRemoval(int square) {
    const String name = hw::squareName(square);
    show(oled1, oled1Ok, "RETIRAR", "PIEZA " + name);
    show(oled2, oled2Ok, "ESPERAR", "");
  }

  void showError(int errorSquare, int expectedSquare) {
    show(oled1, oled1Ok, "ERROR", "CASILLA " + hw::squareName(errorSquare));
    show(oled2, oled2Ok, "ESPERADO", hw::squareName(expectedSquare));
  }

  void showLocalTurn(const String &color, int moveNum, bool isCheck) {
    show(oled1, oled1Ok, "TU TURNO " + color, "JUGADA " + String(moveNum));
    show(oled2, oled2Ok, isCheck ? "JAQUE" : "TABLERO",
         isCheck ? "REY EN JAQUE" : "MOVER PIEZA");
  }

  void showLocalHint(const String &hint) {
    show(oled1, oled1Ok, "INDICACION", hint);
  }

  void showLocalError(const String &reason, int restoreSquare) {
    show(oled1, oled1Ok, "ERROR LOCAL", reason);
    show(oled2, oled2Ok, "RESTAURAR", hw::squareName(restoreSquare));
  }

  void showGameOver(const String &reason, const String &winner) {
    show(oled1, oled1Ok, reason, "FIN DE PARTIDA");
    show(oled2, oled2Ok, "GANADOR", winner);
  }
};

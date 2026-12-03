# Guía de Integración de Hardware — DFRobot Beetle ESP32-C6

Este documento detalla la configuración física del circuito, las verificaciones realizadas sobre el pinout real del **DFRobot Beetle ESP32-C6**, las conexiones aún pendientes de fijar en el montaje definitivo y cómo adaptar los pines en un único archivo de configuración.

> **Nota importante sobre placas de prueba:**  
> El controlador definitivo del proyecto es el **DFRobot Beetle ESP32-C6** (RISC-V 32-bit @ 160 MHz, Wi-Fi 6, 3,3 V). La placa **Seeed Studio XIAO nRF52840** utilizada temporalmente en banco sirve exclusivamente para validar LDRs individuales y **no** forma parte de la arquitectura ni del firmware definitivo.

---

## 1. Pinout verificado del DFRobot Beetle ESP32-C6 (SKU: DFR1117)

El ESP32-C6 dispone de un único controlador ADC (**ADC1**, compatible con Wi-Fi sin conflictos de ADC2), con resolución de 12 bits (`0–4095`). En la placa compacta Beetle ESP32-C6 están expuestos físicamente los siguientes GPIOs:

- **Entradas ADC1 expuestas:** `GPIO0` (`ADC1_CH0`), `GPIO1` (`ADC1_CH1`), `GPIO2` (`ADC1_CH2`), `GPIO4` (`ADC1_CH4`), `GPIO5` (`ADC1_CH5`), `GPIO6` (`ADC1_CH6`).
  - ⚠️ **`GPIO3` NO está expuesto** en los pines laterales del Beetle ESP32-C6. El firmware valida en tiempo de compilación (`static_assert`) que nunca se asigne un pin no expuesto o sin ADC1 a `MUX_SIG1..4`.
- **GPIOs digitales expuestos adicionales:** `GPIO7`, `GPIO16` (`U0TXD`), `GPIO17` (`U0RXD`), `GPIO19` (`SDA`), `GPIO20` (`SCL`), `GPIO21` (`MISO`), `GPIO22` (`MOSI`), `GPIO23` (`SCK`), más el LED integrado `GPIO15`.
- **Consideraciones de arranque (strapping / UART):**
  - El firmware se compila con `CDCOnBoot=cdc`, por lo que `Serial` funciona sobre el USB-C nativo (`USB-Serial/JTAG`, pines internos GPIO12/13), dejando **`GPIO16` libre** para `S3`.
  - `GPIO4` (y `GPIO5`–`GPIO7`) comparten función JTAG; con una resistencia pull-up de 10 kΩ a 3,3 V en `SIG4` y programación por USB-C funciona correctamente (verificado experimentalmente en banco), aunque `GPIO5`/`GPIO6` quedan disponibles como alternativa ADC1 configurable.

---

## 2. Tabla de conexiones por defecto (pendientes de confirmación final)

| Señal lógica | Pin Beetle ESP32-C6 | Tipo | Destino físico | Estado |
|---|---|---|---|---|
| `MUX_S0` (LSB) | `GPIO21` | DO | Pin `S0` compartido de los 4× CD74HC4067 | Configurable |
| `MUX_S1` | `GPIO22` | DO | Pin `S1` compartido de los 4× CD74HC4067 | Configurable |
| `MUX_S2` | `GPIO23` | DO | Pin `S2` compartido de los 4× CD74HC4067 | Configurable |
| `MUX_S3` (MSB) | `GPIO16` | DO | Pin `S3` compartido de los 4× CD74HC4067 | Configurable |
| `MUX_SIG1` | `GPIO0` (`ADC1_CH0`) | AI (ADC1) | Salida `SIG` de **MUX 1** (`A1–D4`) + pull-up 10 kΩ a 3,3 V | Configurable |
| `MUX_SIG2` | `GPIO1` (`ADC1_CH1`) | AI (ADC1) | Salida `SIG` de **MUX 2** (`E1–H4`) + pull-up 10 kΩ a 3,3 V | Configurable |
| `MUX_SIG3` | `GPIO2` (`ADC1_CH2`) | AI (ADC1) | Salida `SIG` de **MUX 3** (`A5–D8`) + pull-up 10 kΩ a 3,3 V | Configurable |
| `MUX_SIG4` | `GPIO4` (`ADC1_CH4`) | AI (ADC1) | Salida `SIG` de **MUX 4** (`E5–H8`) + pull-up 10 kΩ a 3,3 V | Configurable |
| `OLED_SDA` | `GPIO19` | I2C SDA | Pin `SDA` compartido de OLED 1 y OLED 2 | Configurable |
| `OLED_SCL` | `GPIO20` | I2C SCL | Pin `SCL` compartido de OLED 1 y OLED 2 | Configurable |
| `OLED 1 (ORIGEN)` | Bus I2C | Dirección `0x3C` | Pantalla 0,96" SSD1306 128×64 (`DESDE`) | Fijo por jumper I2C |
| `OLED 2 (DESTINO)` | Bus I2C | Dirección `0x3D` | Pantalla 0,96" SSD1306 128×64 (`HASTA`) | Puente de soldadura a `0x3D` |
| `MUX EN` (×4) | `GND` | Activo LOW | Habilita permanentemente los 4 CD74HC4067 | Fijo a masa |
| Alimentación | `3V3` / `GND` | 3,3 V | `VCC` de los 4 MUX, 2 OLED y 4 pull-ups de 10 kΩ; masa común de los 64 LDR | **No inyectar 5 V en GPIO** |

---

## 3. Topología óptica y eléctrica de los 64 LDR

- **64 fotorresistencias GL5528** bajo orificios ciegos de 2,5 mm; las piezas llevan fieltro negro mate opaco en la base.
- **Divisor de tensión compartido (4 resistencias pull-up de 10 kΩ en lugar de 64):**
  - Un terminal de cada uno de los 64 LDR va a una **masa común GND**.
  - El otro terminal entra a su canal (`C0..C15`) del CD74HC4067 correspondiente.
  - Cada línea `SIG` lleva una única resistencia de **10 kΩ entre 3,3 V y `SIG`**.
- **Comportamiento eléctrico esperado:**
  $$V_{SIG} = 3.3\,\text{V} \cdot \frac{R_{LDR}}{10\,\text{k}\Omega + R_{LDR}}$$
  - Casilla vacía (luz ambiente, $R_{LDR} \approx 2\,\text{k}\Omega$): $V_{SIG} \approx 0.55\,\text{V}$ (`~550 mV`).
  - Casilla ocupada (tapada, $R_{LDR} > 1\,\text{M}\Omega$): $V_{SIG} \approx 3.26\,\text{V}$ (`~3260 mV`).
- **Estabilización y barrido:** retardo configurable de **15 µs** (`settleUs`) tras conmutar `S0–S3` antes del muestreo ADC1 paralelo de los 4 cuadrantes (16 pasos = 64 casillas, objetivo ~1,5 ms medido dinámicamente con `micros()`).

---

## 4. Mapeo de los 4 multiplexores (64 casillas)

| Multiplexor | Pin SIG | Cuadrante | Canales `C0..C15` |
|---|---|---|---|
| **MUX 1** (índice `0`) | `GPIO0` | `A1–D4` | `C0–C3: a1..a4`, `C4–C7: b1..b4`, `C8–C11: c1..c4`, `C12–C15: d1..d4` |
| **MUX 2** (índice `1`) | `GPIO1` | `E1–H4` | `C0–C3: e1..e4`, `C4–C7: f1..f4`, `C8–C11: g1..g4`, `C12–C15: h1..h4` |
| **MUX 3** (índice `2`) | `GPIO2` | `A5–D8` | `C0–C3: a5..a8`, `C4–C7: b5..b8`, `C8–C11: c5..c8`, `C12–C15: d5..d8` |
| **MUX 4** (índice `3`) | `GPIO4` | `E5–H8` | `C0–C3: e5..e8`, `C4–C7: f5..f8`, `C8–C11: g5..g8`, `C12–C15: h5..h8` |

---

## 5. Cómo modificar pines y cableado al terminar el montaje físico

Los GPIOs **no** están hardcodeados en la lógica de negocio; basta editar un único punto:

1. **En el firmware del Beetle ESP32-C6**: editar [hardware_config.h](../firmware/beetle_esp32c6/smart_chessboard_mqtt/hardware_config.h):
   - Ajustar `#define MUX_S0 .. MUX_S3`, `#define MUX_SIG1 .. MUX_SIG4`, `#define OLED_SDA / OLED_SCL`.
   - Si el orden físico de los canales `C0..C15` en tus PCBs/cables difiere del cuadrante por columnas, modifica únicamente la función `hw::squareIndex(int mux, int channel)`.
   - Copiar [secrets.h.example](../firmware/beetle_esp32c6/smart_chessboard_mqtt/secrets.h.example) a `secrets.h` (ignorado por `.gitignore`) y rellenar `WIFI_SSID`, `WIFI_PASSWORD`, `MQTT_HOST`, `MQTT_PORT`, `BOARD_ID` y `MATCH_ID`.
2. **En el software host / simulador**: actualizar [hardware_pins.js](../src/configuration/hardware_pins.js) para mantener sincronizado el diagnóstico de 64 sensores.

---

## 6. Procedimiento de puesta en marcha en el hardware real

1. **Verificar alimentación sin corto**: comprobar con multímetro que `3V3` y `GND` no tienen cortocircuito antes de conectar USB-C.
2. **Compilar y subir el firmware**:
   ```bash
   cp firmware/beetle_esp32c6/smart_chessboard_mqtt/secrets.h.example \
      firmware/beetle_esp32c6/smart_chessboard_mqtt/secrets.h
   # Editar secrets.h con la IP del portátil del profesor (Mosquitto puerto 1883) y BOARD_ID (tablero_A o tablero_B)
   bash firmware/beetle_esp32c6/compile_firmware.sh
   arduino-cli upload -p /dev/ttyACM0 \
     --fqbn esp32:esp32:dfrobot_beetle_esp32c6 \
     --board-options CDCOnBoot=cdc,PartitionScheme=huge_app \
     firmware/beetle_esp32c6/smart_chessboard_mqtt
   ```
3. **Diagnosticar los 64 sensores por Serial (115200 baudios)**:
   - Ejecutar `diag` para listar las 64 casillas (`mux`, `ch`, `gpio`, `rawMv`, `filteredMv`, umbral, estado y `lastScanUs`).
   - Verificar que ninguna casilla marque `INVALID` (`<20 mV` cortocircuito o `>3400 mV` circuito abierto).
4. **Calibración individual persistente en NVS**:
   - Retirar todas las piezas (tablero vacío con iluminación real de la sala) y enviar `cal empty`.
   - Cubrir todas las casillas (o colocar las piezas) y enviar `cal occ`.
   - Guardar en memoria no volátil con `cal save`.
5. **Confirmar conexión Wi-Fi y MQTT**:
   - Ejecutar `status` por Serial y comprobar en las OLED `WiFi OK` / `MQTT CONECTADO` antes de lanzar `game_start`.

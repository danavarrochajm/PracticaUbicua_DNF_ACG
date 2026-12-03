# IoT Smart Chessboard — PracticaUbicua_DNF_ACG

Sistema completo de **dos tableros físicos de ajedrez inteligentes** conectados a distancia mediante **MQTT (JSON v2.0 + extensiones de partida)**, con detección óptica por **64 fotorresistencias LDR**, **4 multiplexores CD74HC4067**, **doble pantalla OLED I2C** y microcontrolador **DFRobot Beetle ESP32-C6**.

---

## Concepto fundamental

Este proyecto **no** sincroniza tableros digitales automáticamente. Ambos jugadores tienen delante un **tablero físico real** que debe mantenerse exactamente en la misma posición:

1. El jugador local mueve físicamente una pieza en su tablero.
2. Los 64 LDR detectan el cambio; `MoveDetector` reconstruye la jugada y `ChessEngine` valida su legalidad.
3. El tablero publica el JSON v2.0 por MQTT (`chess/match/<match_id>/move`, QoS 1).
4. El tablero remoto recibe la jugada, muestra las instrucciones en sus dos pantallas OLED (`DESDE` / `HASTA` o `RETIRAR PIEZA` en capturas) y **bloquea su turno local**.
5. El rival debe reproducir físicamente la jugada en su propio tablero.
6. `ReplicationManager` verifica los 64 sensores LDR:
   - Si comete un error (por ejemplo, coloca el peón en `e3` en lugar de `e4`), las OLED muestran `ERROR / CASILLA e3` y `ESPERADO / e4` hasta que lo corrige.
   - Solo cuando las 64 casillas coinciden y todas las retiradas han sido observadas físicamente, se confirma la posición y se habilita su turno local.

---

## Requisitos e instalación

- **Node.js** `>= 20` (probado en `v26.1.0`) y `npm`.
- **Docker** (opcional, recomendado para ejecutar un broker **Eclipse Mosquitto 2** real en local; el simulador y los tests incluyen además broker MQTT embebido `aedes` como respaldo automático).
- **`arduino-cli`** + core `esp32:esp32` (probado en `4.0.0`) + librerías `ArduinoJson` (7.x), `Adafruit SSD1306` y `Adafruit GFX Library` para compilar el firmware del **DFRobot Beetle ESP32-C6**.

```bash
git clone https://github.com/danavarrochajm/PracticaUbicua_DNF_ACG.git
cd PracticaUbicua_DNF_ACG
npm install
cp .env.example .env
```

> **Seguridad:** `.env` y `firmware/**/secrets.h` están excluidos en `.gitignore`. Nunca subas contraseñas Wi-Fi, credenciales MQTT ni tokens al repositorio.

---

## Ejecución rápida

### 1. Levantar el broker Eclipse Mosquitto (Docker)

```bash
npm run broker:up
# Equivale a: docker compose up -d mosquitto (puertos 1883 TCP y 9001 WS)
```

La configuración de referencia está en [mosquitto/mosquitto.conf](mosquitto/mosquitto.conf). Si prefieres usar el broker del portátil del profesor, edita `MQTT_HOST` y `MQTT_PORT` en `.env`.

### 2. Ejecutar el Simulador Visual Web de Dos Tableros

```bash
npm run simulator
```

Abre `http://127.0.0.1:3000` en tu navegador. El simulador levanta **dos instancias independientes** de `SmartChessboardController` (`tablero_A` blancas y `tablero_B` negras) conectadas al mismo broker MQTT (conecta automáticamente a Mosquitto si está corriendo en `MQTT_HOST:MQTT_PORT`, o inicia un broker MQTT embebido si `USE_EMBEDDED_BROKER=true`).

Funciones disponibles en la interfaz web:
- Botón **Iniciar Partida** (publica un `game_start` real en `chess/match/mesa_01/state`).
- Dos tableros 8×8 interactivos con estado lógico + indicador físico de cada uno de los 64 LDR.
- Dos pantallas OLED monocromáticas en tiempo real por cada tablero (`0x3C ORIGEN/DESDE` y `0x3D DESTINO/HASTA`).
- Modos físicos: **Mover (2 clics)**, **Retirar (Lift)**, **Colocar (Place)** y **Alternar LDR**.
- **Nunca auto-actualiza el tablero remoto**: tras mover en `tablero_A`, debes mover manualmente en `tablero_B` para desbloquear su turno.
- **Inyectar Error** (simula una colocación errónea como `e3` en lugar de `e4` para probar `ERROR_CORRECTION`), **Restaurar Físico**, selector de **Coronación** (`Q/R/B/N`), **Desconectar/Reconectar MQTT**, modal de **Diagnóstico de 64 LDRs** e **Inspector de tráfico MQTT JSON en vivo**.

### 3. Ejecutar la demostración CLI (10 jugadas + error y recuperación)

```bash
npm run demo
# O versión rápida sin pausas:
node simulator/cli_demo.js --fast
```

### 4. Lanzar dos instancias independientes desde terminal (dos procesos)

```bash
# Terminal 1 — Tablero A
BOARD_ID=tablero_A MATCH_ID=mesa_01 MQTT_HOST=127.0.0.1 npm run board

# Terminal 2 — Tablero B
BOARD_ID=tablero_B MATCH_ID=mesa_01 MQTT_HOST=127.0.0.1 npm run board
```

---

## Pruebas automatizadas

### Ejecutar todas las suites (broker local automático)

```bash
npm test
```

### Ejecutar todas las suites contra un broker Eclipse Mosquitto real

```bash
npm run broker:up
npm run test:mosquitto
npm run broker:down
```

Cobertura de las 6 suites en [tests/](tests/):
- `01_protocol_and_chess.test.js`: esquema JSON v2.0 + extensiones, topics, reglas completas de ajedrez, `atomic_actions`, jaque, mate, ahogado y tablas.
- `02_calibration_and_sensors.test.js`: calibración individual de los 64 LDR, histéresis, filtrado, lecturas imposibles (`<20 mV` / `>3400 mV`), persistencia JSON, diagnóstico individual y medición de barrido en µs.
- `03_ten_move_integration.test.js`: partida completa de 10 medias jugadas (`e2e4`, `e7e5`, `g1f3`, `b8c6`, `f1c4`, `f8c5`, `c2c3`, `g8f6`, `d2d4`, `e5d4`) sobre MQTT, incluyendo prueba end-to-end usando únicamente sensores físicos (`simulateLift` / `simulatePlace`), verificación de captura en 2 pasos (`e5xd4`), FEN idéntico, 64/64 sensores sincronizados, `seq === 10` y 0 duplicados.
- `04_replication_errors.test.js`: casilla equivocada (`e3` vs `e4`), pieza sin retirar, pieza sin colocar, movimiento incompleto, alteración múltiple de casillas, bloqueo del turno local durante replicación y recuperación sin reiniciar la partida.
- `05_special_moves.test.js`: captura normal en ambos órdenes + desambiguación por eventos transitorios, enroque corto y largo, captura al paso en ambos órdenes, coronaciones (`queen`, `rook`, `bishop`, `knight`), movimiento cancelado y jugada ilegal con restauración.
- `06_mqtt_resilience.test.js`: filtrado de mensajes propios, duplicados, otras partidas, multipartida simultánea (`mesa_01` y `mesa_02`), brechas de secuencia (`resync_request`), desconexión/reconexión conservando la jugada pendiente y caída temporal del broker.

---

## Firmware del DFRobot Beetle ESP32-C6

El firmware modular en C++17 reside en [firmware/beetle_esp32c6/smart_chessboard_mqtt/](firmware/beetle_esp32c6/smart_chessboard_mqtt/):

- **Pines centralizados y configurables** en `hardware_config.h` (con `static_assert` sobre los pines ADC1 expuestos del Beetle ESP32-C6).
- **Escaneo paralelo 4× CD74HC4067** con calibración individual en NVS (`Preferences`), histéresis, filtrado de ruido, buffer de eventos transitorios y medición real de tiempo de barrido en µs.
- **Motor de ajedrez C++ embebido completo** (`ChessEngine.h`), `MoveDetector.h`, `ReplicationManager.h` y FSM de 14 estados (`SmartChessboardFSM.h`).
- **Cliente MQTT QoS 1 no bloqueante** usando `esp_mqtt_client` nativo de ESP-IDF (tarea FreeRTOS independiente que nunca bloquea la lectura de sensores) + `ArduinoJson` v7.
- **Doble pantalla OLED I2C** (`0x3C` y `0x3D`) con `Adafruit_SSD1306`.
- **Consola serie de diagnóstico y calibración** (`115200` baudios): `status`, `diag`, `cal empty`, `cal occ`, `cal save`, `cal reset`, `promo q|r|b|n`, `sim on|off`, `lift <sq>`, `place <sq>`.

### Compilación del firmware

```bash
cp firmware/beetle_esp32c6/smart_chessboard_mqtt/secrets.h.example \
   firmware/beetle_esp32c6/smart_chessboard_mqtt/secrets.h
# Edita secrets.h con tus credenciales de laboratorio
npm run firmware:build
```

---

## Documentación técnica

- [Arquitectura del software](docs/ARCHITECTURE.md)
- [Máquina de estados FSM (14 estados)](docs/FSM_STATES.md)
- [Integración de hardware y mapeo de pines (Beetle ESP32-C6)](docs/HARDWARE_INTEGRATION.md)
- [Especificación y ejemplos JSON MQTT v2.0](docs/MQTT_EXAMPLES.md)

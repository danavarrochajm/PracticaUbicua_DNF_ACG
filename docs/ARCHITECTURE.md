# Arquitectura del Software — IoT Smart Chessboard

Este documento describe la arquitectura modular del sistema **IoT Smart Chessboard**, diseñado para sincronizar **dos tableros físicos de ajedrez** a distancia mediante **MQTT (JSON v2.0 + extensiones de partida)**.

---

## 1. Principio arquitectónico fundamental

El sistema **no** es un tablero digital que sincroniza coordenadas automáticamente. Cada jugador tiene delante un tablero físico real equipado con 64 fotorresistencias LDR y dos pantallas OLED:

1. **Estado lógico confirmado (`ChessEngine` / `BoardState`)**: representa la posición oficial de la partida (FEN, turno, derechos de enroque, captura al paso, contador de jugadas, estado de jaque/mate/tablas).
2. **Estado físico en tiempo real (`SensorManager` / `BoardState.livePhysicalOccupancy`)**: lectura de ocupación de los 64 sensores LDR (solo presencia/ausencia, nunca identidad física de la pieza).
3. **Movimiento remoto pendiente (`BoardState.pendingRemoteMove` / `ReplicationManager`)**: cuando llega una jugada legal del rival por MQTT, **nunca** se muta inmediatamente la posición lógica confirmada ni se habilita el turno local; el sistema genera un plan físico paso a paso, guía al usuario en las dos OLED y verifica que los 64 LDR coincidan con la nueva posición esperada.

Flujo obligatorio por cada media jugada:

```text
Movimiento físico local
  → Detección LDR (SensorManager + MoveDetector)
  → Validación legal (ChessEngine)
  → Publicación MQTT QoS 1 (MQTTManager)
  → Recepción y validación remota (MQTTManager + SmartChessboardController)
  → Plan físico paso a paso y guía OLED (ReplicationManager + DisplayManager)
  → Reproducción física del rival y verificación 64/64 (ReplicationManager)
  → Confirmación de estado y habilitación del turno local
```

---

## 2. Organización del repositorio

```text
PracticaUbicua_DNF_ACG/
├── src/                                  # Núcleo modular compartido (Node.js ESM)
│   ├── configuration/
│   │   ├── config.js                     # Carga .env / entorno / overrides (MQTT, Wi-Fi, timing, calibración)
│   │   └── hardware_pins.js              # Pinout centralizado Beetle ESP32-C6 + mapa 4x16 MUX
│   ├── hardware/
│   │   └── HardwareController.js         # Abstracción hardware + SimulatedHardwareController (sin reglas de ajedrez)
│   ├── sensors/
│   │   ├── CalibrationManager.js         # Calibración individual de 64 LDR, histéresis, lecturas imposibles, persistencia JSON
│   │   └── SensorManager.js              # Escaneo paralelo 4x16 MUX, filtrado de ruido, buffer de eventos transitorios, diagnóstico
│   ├── board/
│   │   └── BoardState.js                 # Separación estado lógico vs físico, pendiente remoto, último confirmado, auditoría
│   ├── chess/
│   │   └── ChessEngine.js                # Wrapper fiable de chess.js (legalidad, FEN, UCI, atomic_actions, game_context)
│   ├── move_detector/
│   │   └── MoveDetector.js               # Reconstrucción de jugadas desde eventos físicos + historial transitorio
│   ├── replication/
│   │   └── ReplicationManager.js         # Plan físico secuencial (retiradas -> desplazamientos), verificación 64/64 y recuperación
│   ├── mqtt/
│   │   ├── ProtocolSchema.js             # Validación y construcción JSON v2.0 + extensiones (match_id, seq, player_color, uci)
│   │   └── MQTTManager.js                # Cliente MQTT QoS 1, filtrado propio/duplicado/otro match, brechas seq y resync
│   ├── displays/
│   │   └── DisplayManager.js             # Renderizado minimalista para OLED 1 (0x3C DESDE) y OLED 2 (0x3D HASTA)
│   ├── main/
│   │   ├── SmartChessboardController.js  # FSM principal de 14 estados que orquesta todos los módulos
│   │   └── run_board.js                  # Ejecutable CLI para levantar un tablero independiente contra Mosquitto
│   └── index.js                          # Exportaciones públicas del núcleo
├── simulator/                            # Simulador de dos tableros reales sobre MQTT (sin auto-replicación)
│   ├── server.js                         # Servidor Express + WebSocket con tablero_A (white) y tablero_B (black)
│   ├── cli_demo.js                       # Demostración de 10 jugadas + error deliberado en consola
│   └── public/                           # Dashboard interactivo 8x8 doble, OLEDs, diagnóstico 64 LDR e inspector MQTT
├── firmware/
│   └── beetle_esp32c6/                   # Firmware C++17 modular para DFRobot Beetle ESP32-C6 (Arduino/ESP-IDF)
│       ├── smart_chessboard_mqtt/        # Réplica fiel 1-a-1 de la arquitectura modular y la FSM de 14 estados
│       └── compile_firmware.sh           # Compilación reproducible con arduino-cli
├── mosquitto/
│   └── mosquitto.conf                    # Configuración de ejemplo para Eclipse Mosquitto 2 (puerto 1883 / 9001)
├── tests/                                # 6 suites automatizadas (17 pruebas unitarias y de integración MQTT)
├── docs/                                 # Documentación técnica, FSM, hardware y ejemplos MQTT
└── docker-compose.yml                    # Despliegue en 1 comando del broker Eclipse Mosquitto 2
```

---

## 3. Responsabilidades por módulo

| Módulo | Responsabilidad principal | Qué NO hace |
|---|---|---|
| **HardwareController** | Inicialización de GPIO, ADC1 (12 bits), selección de canales CD74HC4067, I2C OLED y Wi-Fi. | No conoce reglas de ajedrez ni protocolo MQTT. |
| **CalibrationManager** | Calibración individual de los 64 LDR (`emptyMv`, `occupiedMv`, umbral medio, histéresis), detección de voltajes imposibles (`<20 mV` o `>3400 mV`) y persistencia (JSON en host / NVS `Preferences` en ESP32-C6). | No interpreta jugadas ni modifica estado lógico. |
| **SensorManager** | Escaneo paralelo no bloqueante de los 4 multiplexores en 16 pasos, medida del tiempo real de barrido en µs, filtrado de media móvil, snapshot de 64 booleanos y buffer de **eventos transitorios** (imprescindible para no perder capturas). | No valida legalidad ni publica por MQTT. |
| **ChessEngine** | Motor de reglas completo (`chess.js` en Node.js; motor C++ embebido propio en firmware ESP32-C6). Valida jugadas legales, turnos, jaque, mate, tablas, enroques, capturas, captura al paso y coronaciones; construye y verifica coherencia de `atomic_actions` y `game_context`. | No toca hardware ni red. |
| **BoardState** | Mantiene separados: estado lógico confirmado, ocupación física en vivo, ocupación física confirmada, jugada remota pendiente, última jugada confirmada y registro de auditoría (`MESSAGE_RECEIVED`, `REMOTE_PENDING`, `REMOTE_REPLICATED`, `LOCAL_VALIDATED`, `LOCAL_PUBLISHED`, `MOVE_CONFIRMED`, `INCONSISTENCY_DETECTED`). | No decide transiciones FSM ni habla con el broker. |
| **MoveDetector** | Reconstruye jugadas locales a partir de `baseline`, ocupación actual, historial de eventos transitorios y jugadas legales. Soporta ambos órdenes en capturas (retirar víctima primero o levantar atacante primero), desambiguación entre múltiples capturas desde la misma casilla, enroques (esperando la torre si el rey se movió primero), captura al paso en ambos órdenes, coronación configurable (`queen` por defecto), cancelación y detección de ilegalidad. | No actualiza la posición oficial ni publica por MQTT. |
| **ReplicationManager** | Genera el plan secuencial de reproducción física (primero `atomic_actions.removals`, después `atomic_actions.moves`), exige observar físicamente cada retirada antes de dar por completa una captura, compara las 64 casillas contra la ocupación post-jugada esperada y detecta discrepancias (`extraOccupied`, `missingOccupied`, `errorSquare`, `expectedSquare`) permitiendo corrección en sitio sin reiniciar la partida. | Nunca modifica sensores físicos automáticamente. |
| **MQTTManager** | Conexión Wi-Fi/TCP con Mosquitto en **QoS 1** no bloqueante (`mqtt.js` en Node.js; `esp_mqtt_client` en tarea FreeRTOS en ESP32-C6). Filtra mensajes propios (`board_id == BOARD_ID`), otras partidas (`match_id`), duplicados (`seq <= lastSeq`) y bloquea secuencias fuera de orden (`seq > expectedSeq`) solicitando resincronización opcional en `/sync`. | No bloquea el escaneo de sensores ni re-publica mensajes recibidos. |
| **DisplayManager** | Traduce los estados de la FSM y pasos de replicación a instrucciones minimalistas de 128×64 píxeles para OLED 1 (`0x3C`, `DESDE`) y OLED 2 (`0x3D`, `HASTA`). | No contiene lógica de juego. |
| **SmartChessboardController / FSM** | Orquesta los 14 estados de la máquina de estados, garantiza que el turno local permanece bloqueado mientras exista una reproducción remota pendiente y conserva el movimiento pendiente ante desconexiones temporales de MQTT. | Delega validaciones, sensores y transporte a cada módulo. |

---

## 4. Garantías de consistencia y seguridad de estado

1. **Secuencia global ascendente (`seq`)**: compartida por ambos tableros en una misma partida (`1, 2, 3, ..., N`). Previene duplicados y detecta pérdida de paquetes.
2. **Validación triple de mensajes remotos**: formato JSON v2.0 + pertenencia a `match_id` / `peerBoardId` + legalidad UCI y coherencia exacta de `atomic_actions` frente a la posición FEN confirmada.
3. **Separación estricta de confirmación física**: el motor lógico solo consolida una jugada remota en `VERIFY_REMOTE_MOVE` cuando las 64 casillas físicas coinciden y todas las retiradas han sido observadas.
4. **Resiliencia ante desconexión MQTT**: si la conexión con Mosquitto cae durante `REPLICATE_REMOTE_MOVE` o `ERROR_CORRECTION`, el movimiento remoto pendiente se conserva intacto; al reconectar, se re-suscribe y verifica coherencia de secuencia sin perder el estado de la partida.
5. **Multipartida simultánea**: mediante suscripciones `chess/match/+/state` y `chess/match/+/move` y filtrado estricto por `match_id` y `white_board_id`/`black_board_id`, múltiples mesas (`mesa_01`, `mesa_02`, ...) operan sobre el mismo broker sin interferencias.

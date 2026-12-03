#pragma once

#include "hardware_config.h"
#include <ArduinoJson.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <mqtt_client.h>

struct MQTTMessage {
  char topic[128];
  char payload[768];
};

class MQTTManager {
public:
  esp_mqtt_client_handle_t client = nullptr;
  QueueHandle_t incoming = nullptr;
  volatile bool connected = false;
  volatile bool justReconnected = false;
  uint16_t lastSeq = 0;
  String match = MATCH_ID;
  uint32_t gapExpected = 0;

  MQTTManager() {
    incoming = xQueueCreate(6, sizeof(MQTTMessage));
  }

  static void event(void *arg, esp_event_base_t, int32_t id, void *data) {
    auto *self = static_cast<MQTTManager *>(arg);
    auto *event = static_cast<esp_mqtt_event_handle_t>(data);
    if (id == MQTT_EVENT_CONNECTED) {
      self->connected = true;
      self->justReconnected = true;
      const String root =
          "chess/match/" + (self->match.length() ? self->match : String("+"));
      esp_mqtt_client_subscribe(self->client, (root + "/state").c_str(), 1);
      esp_mqtt_client_subscribe(self->client, (root + "/move").c_str(), 1);
      esp_mqtt_client_subscribe(self->client, (root + "/sync").c_str(), 1);
    } else if (id == MQTT_EVENT_DISCONNECTED) {
      self->connected = false;
    } else if (id == MQTT_EVENT_DATA) {
      MQTTMessage message{};
      int length = min(event->topic_len, int(sizeof(message.topic) - 1));
      memcpy(message.topic, event->topic, length);
      length = min(event->data_len, int(sizeof(message.payload) - 1));
      memcpy(message.payload, event->data, length);
      xQueueSend(self->incoming, &message, 0);
    }
  }

  void begin() {
    if (!strlen(MQTT_HOST))
      return;
    esp_mqtt_client_config_t config{};
    String uri = MQTT_HOST;
    if (!uri.startsWith("mqtt://") && !uri.startsWith("mqtts://"))
      uri = "mqtt://" + uri + ":" + String(MQTT_PORT);
    config.broker.address.uri = uri.c_str();
    config.credentials.client_id = BOARD_ID;
    if (strlen(MQTT_USERNAME)) {
      config.credentials.username = MQTT_USERNAME;
      config.credentials.authentication.password = MQTT_PASSWORD;
    }
    client = esp_mqtt_client_init(&config);
    esp_mqtt_client_register_event(client, MQTT_EVENT_ANY, event, this);
    esp_mqtt_client_start(client);
  }

  bool publish(const String &topic, const String &payload) {
    return client &&
           esp_mqtt_client_publish(client, topic.c_str(), payload.c_str(),
                                   payload.length(), 1, 0) >= 0;
  }

  bool publishJson(const String &topic, JsonDocument &document) {
    String payload;
    serializeJson(document, payload);
    return publish(topic, payload);
  }

  bool poll(MQTTMessage &out) {
    return xQueueReceive(incoming, &out, 0) == pdTRUE;
  }

  bool valid(JsonDocument &document) {
    if (!document["event_type"].is<const char *>() ||
        !document["match_id"].is<const char *>())
      return false;
    const char *type = document["event_type"];
    if (!strcmp(type, "move")) {
      if (!document["board_id"].is<const char *>() ||
          !document["player_color"].is<const char *>() ||
          !document["seq"].is<uint16_t>() ||
          !document["uci"].is<const char *>() ||
          !document["atomic_actions"].is<JsonObject>())
        return false;
      JsonVariantConst actions = document["atomic_actions"];
      if (!actions["moves"].is<JsonArrayConst>() ||
          !actions["removals"].is<JsonArrayConst>())
        return false;
      for (JsonVariantConst move : actions["moves"].as<JsonArrayConst>())
        if (!move["from"].is<const char *>() || !move["to"].is<const char *>())
          return false;
      for (JsonVariantConst removal : actions["removals"].as<JsonArrayConst>())
        if (!removal["at"].is<const char *>())
          return false;
      return true;
    }
    return !strcmp(type, "game_start") || !strcmp(type, "resync_request") ||
           !strcmp(type, "resync_state");
  }
};

#include <Arduino.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <PubSubClient.h>
#include <WiFi.h>

// User config (copy include/secrets.h.example -> include/secrets.h)
#include "secrets.h"

// ----------------------------
// Hardware pins (Wokwi diagram.json)
// ----------------------------
static constexpr uint8_t PIN_DHT = 15;
static constexpr uint8_t PIN_HEATER = 26;
static constexpr uint8_t PIN_HUMIDIFIER = 27;
static constexpr uint8_t PIN_HEARTBEAT = 2; // Onboard blue LED

// ----------------------------
// Incubator message schema parity (mirrors previous
// mqtt-simulator/src/index.js)
// ----------------------------
namespace Topics {
static constexpr const char *SENSOR_DATA = "incubator/telemetry/sensor-data";
static constexpr const char *ALERT = "incubator/telemetry/alerts";
static constexpr const char *STATUS = "incubator/device/status";
static constexpr const char *CMD_HEAT = "incubator/control/heater";
static constexpr const char *CMD_HUMIDITY = "incubator/control/humidifier";
static constexpr const char *ACK = "incubator/device/ack";
} // namespace Topics

namespace MessageTypes {
static constexpr const char *READING = "READING";
static constexpr const char *ALERT = "ALERT";
static constexpr const char *STATUS = "STATUS";
static constexpr const char *ACK = "ACK";
} // namespace MessageTypes

namespace Severity {
static constexpr const char *INFO = "INFO";
static constexpr const char *WARNING = "WARNING";
static constexpr const char *CRITICAL = "CRITICAL";
} // namespace Severity

// Matches mqtt-simulator/src/message.js thresholds
static constexpr float TEMP_TARGET = 37.5f;
static constexpr float TEMP_WARNING_BAND = 1.5f;
static constexpr float TEMP_CRITICAL_BAND = 3.0f;
static constexpr float HUMIDITY_MIN = 55.0f;
static constexpr float HUMIDITY_MAX = 65.0f;
static constexpr float HUMIDITY_WARNING_BAND = 5.0f;
static constexpr float HUMIDITY_CRITICAL_BAND = 10.0f;

static const uint32_t PUBLISH_INTERVAL_MS = 5000;

WiFiClient wifiClient;
PubSubClient mqttClient(wifiClient);
DHT dht(PIN_DHT, DHT22);

static uint32_t sequenceNumber = 0;
static bool heaterOn = false;
static bool humidifierOn = false;
static uint32_t bootMillis = 0;

static void setHeater(bool on) {
  heaterOn = on;
  digitalWrite(PIN_HEATER, on ? HIGH : LOW);
}

static void setHumidifier(bool on) {
  humidifierOn = on;
  digitalWrite(PIN_HUMIDIFIER, on ? HIGH : LOW);
}

static const char *classifySensorSeverity(float temperature, float humidity) {
  const float tempDiff = fabsf(temperature - TEMP_TARGET);
  const float humLow = HUMIDITY_MIN - humidity;
  const float humHigh = humidity - HUMIDITY_MAX;
  const float humDiff = fmaxf(fmaxf(humLow, humHigh), 0.0f);

  if (tempDiff >= TEMP_CRITICAL_BAND || humDiff >= HUMIDITY_CRITICAL_BAND) {
    return Severity::CRITICAL;
  }
  if (tempDiff >= TEMP_WARNING_BAND || humDiff >= HUMIDITY_WARNING_BAND) {
    return Severity::WARNING;
  }
  return Severity::INFO;
}

static void isoTimestamp(char *out, size_t outSize) {
  // Wokwi/Arduino doesn't reliably have RTC time; we still include a timestamp
  // field with milliseconds since boot to preserve schema.
  const uint32_t ms = millis();
  snprintf(out, outSize, "uptime_ms:%lu", static_cast<unsigned long>(ms));
}

static bool publishJson(const char *topic, JsonDocument &doc,
                        bool retain = false) {
  char payload[512];
  const size_t n = serializeJson(doc, payload, sizeof(payload));
  if (n == 0)
    return false;
  return mqttClient.publish(topic, payload, retain);
}

static void publishStatus(const char *severity, const char *deviceStatus,
                          bool retain) {
  StaticJsonDocument<256> doc;
  doc["device_id"] = DEVICE_ID;
  doc["type"] = MessageTypes::STATUS;
  doc["severity"] = severity;
  doc["device_status"] = deviceStatus;
  doc["firmware_version"] = "wokwi-esp32-1.0.0";
  doc["uptime_seconds"] = (millis() - bootMillis) / 1000;
  char ts[32];
  isoTimestamp(ts, sizeof(ts));
  doc["timestamp"] = ts;
  publishJson(Topics::STATUS, doc, retain);
}

static void publishAck(const char *actionRef, const char *status,
                       const char *sourceTopic) {
  StaticJsonDocument<256> doc;
  doc["device_id"] = DEVICE_ID;
  doc["type"] = MessageTypes::ACK;
  doc["severity"] = Severity::INFO;
  doc["command_ref"] = actionRef;
  doc["status"] = status;
  doc["source_topic"] = sourceTopic;
  char ts[32];
  isoTimestamp(ts, sizeof(ts));
  doc["timestamp"] = ts;
  publishJson(Topics::ACK, doc, false);
}

static void mqttCallback(char *topic, byte *payload, unsigned int length) {
  Serial.printf("[CMD] Received message on topic: %s\n", topic);

  StaticJsonDocument<384> doc;
  DeserializationError err = deserializeJson(doc, payload, length);
  if (err) {
    Serial.printf("[CMD] *** JSON parse error: %s ***\n", err.c_str());
    publishAck("UNKNOWN", "REJECTED", topic);
    return;
  }

  const char *action = doc["action"] | "";
  bool executed = false;

  Serial.printf("[CMD] Action: '%s'\n", action);

  if (strcmp(topic, Topics::CMD_HEAT) == 0) {
    if (strcmp(action, "HEAT_ON") == 0) {
      Serial.println("[CMD] >>> HEATER LED ON (GPIO 26)");
      setHeater(true);
      executed = true;
    } else if (strcmp(action, "HEAT_OFF") == 0) {
      Serial.println("[CMD] >>> HEATER LED OFF (GPIO 26)");
      setHeater(false);
      executed = true;
    }
  } else if (strcmp(topic, Topics::CMD_HUMIDITY) == 0) {
    if (strcmp(action, "HUMIDIFIER_ON") == 0) {
      Serial.println("[CMD] >>> HUMIDIFIER LED ON (GPIO 27)");
      setHumidifier(true);
      executed = true;
    } else if (strcmp(action, "HUMIDIFIER_OFF") == 0) {
      Serial.println("[CMD] >>> HUMIDIFIER LED OFF (GPIO 27)");
      setHumidifier(false);
      executed = true;
    }
  }

  Serial.printf("[CMD] Result: %s\n", executed ? "EXECUTED" : "REJECTED");
  publishAck(action[0] ? action : "UNKNOWN", executed ? "EXECUTED" : "REJECTED",
             topic);
}

static void ensureWifi() {
  if (WiFi.status() == WL_CONNECTED)
    return;

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  const uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED) {
    delay(250);
    if (millis() - start > 20000)
      break;
  }
}

static void ensureMqtt() {
  if (mqttClient.connected())
    return;

  mqttClient.setServer(MQTT_HOST, MQTT_PORT);
  mqttClient.setCallback(mqttCallback);

  const String clientId = String("esp32_") + DEVICE_ID;
  Serial.println("[MQTT] Attempting connection...");
  while (!mqttClient.connected()) {
    Serial.print(".");
    // Send a valid JSON for the Last Will and Testament instead of nullptr
    const char *willPayload =
        "{\"device_id\":\"incubator_01\",\"type\":\"STATUS\",\"severity\":"
        "\"CRITICAL\",\"status\":\"offline\"}";
    if (mqttClient.connect(clientId.c_str(), nullptr, nullptr, Topics::STATUS,
                           1, true, willPayload)) {
      mqttClient.subscribe(Topics::CMD_HEAT, 1);
      mqttClient.subscribe(Topics::CMD_HUMIDITY, 1);
      publishStatus(Severity::INFO, "online", true);
      Serial.println("\n[MQTT] Connected!");
      break;
    }
    delay(1000);
  }
}

static void publishReadingAndAlert(float temp, float hum) {
  sequenceNumber++;

  const char *severity = classifySensorSeverity(temp, hum);

  StaticJsonDocument<384> reading;
  reading["device_id"] = DEVICE_ID;
  reading["type"] = MessageTypes::READING;
  reading["severity"] = severity;
  reading["seq"] = sequenceNumber;
  reading["temperature"] = temp;
  reading["humidity"] = hum;
  reading["heater_on"] = heaterOn;
  reading["humidifier_on"] = humidifierOn;
  char ts[32];
  isoTimestamp(ts, sizeof(ts));
  reading["timestamp"] = ts;

  publishJson(Topics::SENSOR_DATA, reading, false);

  if (strcmp(severity, Severity::INFO) != 0) {
    StaticJsonDocument<384> alert;
    alert["device_id"] = DEVICE_ID;
    alert["type"] = MessageTypes::ALERT;
    alert["severity"] = severity;
    alert["seq"] = sequenceNumber;
    alert["alert_code"] = (temp < 36.0f || temp > 39.0f)
                              ? "TEMP_OUT_OF_RANGE"
                              : "HUMIDITY_OUT_OF_RANGE";
    alert["message"] = "Temperature/Humidity out of range";
    alert["temperature"] = temp;
    alert["humidity"] = hum;
    alert["timestamp"] = ts;
    publishJson(Topics::ALERT, alert, false);
  }
}

void setup() {
  Serial.begin(115200);
  delay(50);

  Serial.println();
  Serial.println("================================");
  Serial.println("  INCUBATOR ESP32 — BOOT START");
  Serial.println("================================");

  bootMillis = millis();

  // ── GPIO Setup ──
  pinMode(PIN_HEATER, OUTPUT);
  pinMode(PIN_HUMIDIFIER, OUTPUT);
  pinMode(PIN_HEARTBEAT, OUTPUT);
  setHeater(false);
  setHumidifier(false);
  digitalWrite(PIN_HEARTBEAT, LOW);
  Serial.println(
      "[HW] GPIO pins configured (HEATER=26, HUMIDIFIER=27, HEARTBEAT=2)");

  // ── Manual LED Blink Test ──
  // Proves the LEDs are wired correctly, independent of MQTT
  Serial.println("[TEST] Starting LED blink test...");
  for (int i = 0; i < 3; i++) {
    Serial.printf("[TEST] Blink %d/3 — Heater LED ON\n", i + 1);
    setHeater(true);
    delay(300);
    setHeater(false);
    delay(150);

    Serial.printf("[TEST] Blink %d/3 — Humidifier LED ON\n", i + 1);
    setHumidifier(true);
    delay(300);
    setHumidifier(false);
    delay(150);
  }
  Serial.println(
      "[TEST] LED blink test complete. Both LEDs should have flashed.");
  Serial.println("       If NOT, check wiring in diagram.json!");

  // ── DHT Sensor ──
  dht.begin();
  Serial.println("[HW] DHT22 sensor initialized on GPIO 15");

  // ── WiFi ──
  Serial.println("[WIFI] Connecting...");
  ensureWifi();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[WIFI] Connected! IP: %s\n",
                  WiFi.localIP().toString().c_str());
  } else {
    Serial.println("[WIFI] *** FAILED TO CONNECT! Check SSID/password ***");
  }

  // ── MQTT ──
  Serial.printf("[MQTT] Connecting to %s:%d...\n", MQTT_HOST, MQTT_PORT);
  ensureMqtt();
  if (mqttClient.connected()) {
    Serial.println("[MQTT] Connected and subscribed to control topics!");
  } else {
    Serial.println("[MQTT] *** FAILED TO CONNECT! Is Mosquitto running? ***");
  }

  Serial.println("================================");
  Serial.println("  SETUP COMPLETE — entering loop");
  Serial.println("================================");
}

void loop() {
  ensureWifi();
  ensureMqtt();
  mqttClient.loop();

  // Heartbeat LED (blinks every 1 second to show system is alive)
  static uint32_t lastHeartbeat = 0;
  if (millis() - lastHeartbeat >= 1000) {
    lastHeartbeat = millis();
    digitalWrite(PIN_HEARTBEAT, !digitalRead(PIN_HEARTBEAT));
  }

  static uint32_t lastPublish = 0;
  const uint32_t now = millis();
  if (now - lastPublish < PUBLISH_INTERVAL_MS) {
    delay(10);
    return;
  }
  lastPublish = now;

  const float hum = dht.readHumidity();
  const float temp = dht.readTemperature();
  if (isnan(temp) || isnan(hum)) {
    Serial.println("[DHT] *** SENSOR READ FAILED (NaN) — skipping publish ***");
    Serial.println("      Check DHT22 wiring: VCC→3V3, GND→GND, SDA→GPIO15");
    return;
  }

  Serial.printf("[DHT] Read OK → Temp: %.1f°C | Humidity: %.1f%%\n", temp, hum);
  Serial.printf("[PUB] Publishing to %s ...\n", Topics::SENSOR_DATA);
  publishReadingAndAlert(temp, hum);
  Serial.printf("[PUB] Done (seq=%lu). Heater=%s, Humidifier=%s\n",
                static_cast<unsigned long>(sequenceNumber),
                heaterOn ? "ON" : "OFF", humidifierOn ? "ON" : "OFF");
}

# `device` (ESP32 / Wokwi)

This folder replaces the Node-based virtual device with **ESP32 firmware** for **Wokwi ESP32 + DHT22** and remains compatible with:

- `../decision-engine/` (subscribes to sensor telemetry and publishes commands)
- `../kafka-bridge/` (forwards MQTT traffic to Kafka with `_bridge` metadata)

## What it does

- Reads **DHT22** temperature/humidity every **5 seconds**
- Publishes:
  - `incubator/telemetry/sensor-data` (`type=READING`)
  - `incubator/telemetry/alerts` (`type=ALERT`) when severity is `WARNING` or `CRITICAL`
  - `incubator/device/status` (`type=STATUS`) on connect (`online`)
- Subscribes to:
  - `incubator/control/heater` (`HEAT_ON` / `HEAT_OFF`)
  - `incubator/control/humidifier` (`HUMIDIFIER_ON` / `HUMIDIFIER_OFF`)
- Toggles GPIO outputs to represent actuators and publishes:
  - `incubator/device/ack` (`type=ACK`) with `EXECUTED` / `REJECTED`

## Configure secrets

1) Copy:

- `include/secrets.h.example` → `include/secrets.h`

2) Edit `include/secrets.h`:

- `WIFI_SSID`, `WIFI_PASSWORD`
- `MQTT_HOST`, `MQTT_PORT`
- `DEVICE_ID` (default is `incubator_01`)

## Build / run

### Wokwi simulation

See [`WOKWI.md`](WOKWI.md).

### Local build (PlatformIO)

From `eggman/iotside/device/`:

```bash
pio run
```

Serial monitor:

```bash
pio device monitor
```


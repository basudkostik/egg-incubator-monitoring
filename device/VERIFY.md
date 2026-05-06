# Verification checklist (end-to-end)

This checklist verifies that the ESP32 `device/` works with the host services (Mosquitto + decision-engine + kafka-bridge + Kafka).

## 1) Start infrastructure

From `eggman/iotside/`:

```bash
docker-compose up -d
```

Confirm:

- Mosquitto is listening on `1883`
- Kafdrop is available at `http://localhost:9000`

## 2) Start host services

In separate terminals:

```bash
cd kafka-bridge
npm install
npm start
```

```bash
cd decision-engine
npm install
npm start
```

## 3) Start the ESP32 device (Wokwi)

Follow [`WOKWI.md`](WOKWI.md) to ensure the MQTT broker is reachable from the simulator.

## 4) Expected MQTT flow

### Telemetry

- Topic: `incubator/telemetry/sensor-data`
- Must contain fields:
  - `device_id`, `type=READING`, `severity`, `seq`, `temperature`, `humidity`, `heater_on`, `humidifier_on`, `timestamp`

### Alerts (only if severity not INFO)

- Topic: `incubator/telemetry/alerts`
- Must contain fields:
  - `device_id`, `type=ALERT`, `severity`, `seq`, `alert_code`, `temperature`, `humidity`, `timestamp`

### Commands (from decision-engine)

- Topics:
  - `incubator/control/heater` with `action: HEAT_ON|HEAT_OFF`
  - `incubator/control/humidifier` with `action: HUMIDIFIER_ON|HUMIDIFIER_OFF`

### ACKs (from ESP32)

- Topic: `incubator/device/ack`
- Must contain:
  - `command_ref` equal to received `action`
  - `status` is `EXECUTED` (or `REJECTED` if unknown action)
  - `source_topic` equals the command topic

## 5) Expected Kafka flow

Open Kafdrop (`http://localhost:9000`) and confirm messages arrive on:

- `egg-incubator.telemetry.sensor-readings` (from `incubator/telemetry/sensor-data`)
- `egg-incubator.telemetry.threshold-alerts` (from `incubator/telemetry/alerts`)
- `egg-incubator.device.lifecycle-events` (from `incubator/device/status`)
- `egg-incubator.device.command-acknowledgements` (from `incubator/device/ack`)
- `egg-incubator.control.heater-commands` (from `incubator/control/heater`)
- `egg-incubator.control.humidifier-commands` (from `incubator/control/humidifier`)

Confirm enrichment (added by `kafka-bridge`):

- Each Kafka message contains `_bridge.source_topic` and `_bridge.forwarded_at`.


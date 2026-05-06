# Eggman `iotside` (single-root project)

This is the **single folder** version of the project. You can delete `iot-smart-egg-incubator/` after this—everything needed is here.

## Structure

```
iotside/
├── docker-compose.yml
├── mosquitto/config/mosquitto.conf
├── decision-engine/
├── kafka-bridge/
└── device/               # ESP32 (Wokwi) firmware
```

## Quick start (host services)

From this folder (`eggman/iotside/`):

### 1) Start infrastructure

```bash
docker-compose up -d
```

### 2) Install and run services (separate terminals)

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

## ESP32 device (Wokwi)

Firmware + Wokwi wiring is under `device/`.

- See `device/README.md`
- Wokwi setup: `device/WOKWI.md`
- Verification checklist: `device/VERIFY.md`

## Pixel UI dashboard

A standalone 2D pixel-style UI is available under `ui/`.

- Open `ui/index.html` in your browser.
- Toggle buttons simulate actuator commands and show:
  - Air-conditioner animation: hot airflow when heat is ON, cold airflow when heat is OFF
  - Humidifier animation: active mist for Humid ON, minimal/off mist for Humid OFF

The UI script exposes `applyCommand(action)` on `window`, so it can be wired to MQTT/Kafka consumers that emit:

- `HEATER_ON` / `HEATER_OFF`
- `HUMIDIFIER_ON` / `HUMIDIFIER_OFF`

The dashboard is now wired directly to Mosquitto over WebSocket (`ws://localhost:9001`) and uses:

- Subscribe: `incubator/telemetry/sensor-data`, `incubator/control/heater`, `incubator/control/humidifier`
- Publish (button controls): `incubator/control/heater`, `incubator/control/humidifier`


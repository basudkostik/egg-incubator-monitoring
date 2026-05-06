# Wokwi ESP32 simulation

This project includes a ready-to-open Wokwi wiring file: `diagram.json`.

## 1) Open the simulation

- Open Wokwi and create an ESP32 project.
- Replace the project `diagram.json` with this repo’s `device/diagram.json`.

The wiring uses:

- DHT22 data pin: **GPIO 15**
- Heater output (LED): **GPIO 26**
- Humidifier output (LED): **GPIO 27**

## 2) Configure MQTT connectivity

The ESP32 firmware publishes/subscribes via MQTT using values from `include/secrets.h`.

### Option A (recommended): connect to your local Mosquitto

1) Start Mosquitto from the repo:

- From `eggman/iotside/` run:

```bash
docker-compose up -d
```

2) Make the broker reachable to the simulator:

- Wokwi runs in the cloud, so `localhost` from your PC does **not** work directly.
- Use **one** of these approaches:
  - Expose port `1883` via a tunnel (ngrok/cloudflared) and set `MQTT_HOST` to that public hostname.
  - Deploy Mosquitto on a public VM and set `MQTT_HOST` to that VM.

3) Set in `include/secrets.h`:

- `MQTT_HOST` to the public host
- `MQTT_PORT` typically `1883`

### Option B: use a public MQTT broker (quick demo)

Set in `include/secrets.h`:

- `MQTT_HOST` to a public broker (example: `broker.hivemq.com`)
- `MQTT_PORT 1883`

Then run only your Node services locally, but point them to the same broker by setting `MQTT_BROKER_URL` in:

- `decision-engine/.env`
- `kafka-bridge/.env`

## 3) Secrets file

Create:

- `include/secrets.h` (copy from `include/secrets.h.example`)

Fill:

- `WIFI_SSID`, `WIFI_PASSWORD`
- `MQTT_HOST`, `MQTT_PORT`
- `DEVICE_ID`

## 4) Expected behavior

- Every ~5s:
  - `READING` published to `incubator/telemetry/sensor-data`
  - `ALERT` published to `incubator/telemetry/alerts` only when severity is `WARNING`/`CRITICAL`
- When `decision-engine` publishes `COMMAND` to control topics:
  - Heater/humidifier LEDs toggle
  - ESP32 publishes `ACK` to `incubator/device/ack`


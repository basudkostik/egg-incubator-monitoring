require('dotenv').config();
const mqtt = require('mqtt');
const IncubationController = require('./controller');
const { MessageTypes, Severity, createMessage } = require('./message');

const BROKER_URL = process.env.MQTT_BROKER_URL || 'mqtt://localhost:1883';

// MQTT Topics
const TOPICS = {
  SENSOR_DATA: 'incubator/telemetry/sensor-data',
  ALERT: 'incubator/telemetry/alerts',
  STATUS: 'incubator/device/status',
  CMD_HEAT: 'incubator/control/heater',
  CMD_HUMIDITY: 'incubator/control/humidifier',
  ACK: 'incubator/device/ack',
};

const controller = new IncubationController({
  targetTemp: parseFloat(process.env.TARGET_TEMPERATURE) || 37.5,
  targetHumidityMin: parseFloat(process.env.TARGET_HUMIDITY_MIN) || 55.0,
  targetHumidityMax: parseFloat(process.env.TARGET_HUMIDITY_MAX) || 65.0,
  tempHysteresis: parseFloat(process.env.TEMP_HYSTERESIS) || 0.5,
  humidityHysteresis: parseFloat(process.env.HUMIDITY_HYSTERESIS) || 2.0,
});

const client = mqtt.connect(BROKER_URL, {
  clientId: 'decision_engine',
  clean: true,
  connectTimeout: 4000,
  reconnectPeriod: 5000,
});

// Track device heartbeats
const deviceLastSeen = new Map();
const HEARTBEAT_TIMEOUT = parseInt(process.env.HEARTBEAT_TIMEOUT_MS) || 30000;

client.on('connect', () => {
  console.log(`[ENGINE] Connected to MQTT broker at ${BROKER_URL}`);

  client.subscribe([TOPICS.SENSOR_DATA, TOPICS.STATUS, TOPICS.ACK], { qos: 1 }, (err) => {
    if (err) {
      console.error('[ENGINE] Subscribe error:', err);
    } else {
      console.log('[ENGINE] Subscribed to sensor and status topics');
      console.log(`[ENGINE] Target: ${controller.targetTemp}°C | Humidity: ${controller.targetHumidityMin}-${controller.targetHumidityMax}%`);
    }
  });
});

client.on('message', (topic, message) => {
  try {
    const payload = JSON.parse(message.toString());

    if (topic === TOPICS.STATUS) {
      handleStatusMessage(payload);
      return;
    }

    if (topic === TOPICS.ACK) {
      handleAckMessage(payload);
      return;
    }

    if (topic === TOPICS.SENSOR_DATA) {
      handleSensorData(payload);
    }
  } catch (err) {
    console.error('[ENGINE] Error processing message:', err.message);
  }
});

function handleStatusMessage(payload) {
  const { device_id, device_status, type, severity } = payload;
  console.log(`[STATUS] Device ${device_id}: ${device_status} (${type}/${severity})`);

  if (device_status === 'online') {
    deviceLastSeen.set(device_id, Date.now());
  } else if (device_status === 'offline') {
    deviceLastSeen.delete(device_id);
    console.warn(`[ALERT] Device ${device_id} went offline!`);
  }
}

function handleAckMessage(payload) {
  const { device_id, command_ref, status } = payload;
  console.log(`[ACK] Device ${device_id}: ${command_ref} → ${status}`);
}

function handleSensorData(payload) {
  const { device_id, temperature, humidity, type, severity, seq } = payload;
  deviceLastSeen.set(device_id, Date.now());

  console.log(`[DATA] #${seq} Device: ${device_id} | T: ${temperature}°C | H: ${humidity}% | ${type}/${severity}`);

  // Evaluate temperature
  const heatDecision = controller.evaluateTemperature(temperature);
  if (heatDecision) {
    const heatPayload = createMessage(device_id, MessageTypes.COMMAND, heatDecision.severity, {
      action: heatDecision.action,
      target_temp: controller.targetTemp,
      reason: heatDecision.reason,
    });
    client.publish(TOPICS.CMD_HEAT, JSON.stringify(heatPayload), { qos: 1 });
    console.log(`[DECISION] ${heatDecision.action} → ${heatDecision.reason}`);
  }

  // Evaluate humidity
  const humidityDecision = controller.evaluateHumidity(humidity);
  if (humidityDecision) {
    const humidityPayload = createMessage(device_id, MessageTypes.COMMAND, humidityDecision.severity, {
      action: humidityDecision.action,
      target_humidity: humidityDecision.action === 'HUMIDIFIER_ON'
        ? controller.targetHumidityMin
        : controller.targetHumidityMax,
      reason: humidityDecision.reason,
    });
    client.publish(TOPICS.CMD_HUMIDITY, JSON.stringify(humidityPayload), { qos: 1 });
    console.log(`[DECISION] ${humidityDecision.action} → ${humidityDecision.reason}`);
  }
}

// Heartbeat monitor: check for silent devices
setInterval(() => {
  const now = Date.now();
  for (const [deviceId, lastSeen] of deviceLastSeen.entries()) {
    if (now - lastSeen > HEARTBEAT_TIMEOUT) {
      console.warn(`[ALERT] Device ${deviceId} has been silent for ${Math.round((now - lastSeen) / 1000)}s`);
    }
  }
}, HEARTBEAT_TIMEOUT);

client.on('error', (err) => {
  console.error('[ENGINE] MQTT error:', err);
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n[ENGINE] Shutting down...');
  client.end();
  process.exit(0);
});


require('dotenv').config();
const mqtt = require('mqtt');
const { Kafka } = require('kafkajs');

// ── Config ──────────────────────────────────────────────
const MQTT_BROKER_URL = process.env.MQTT_BROKER_URL || 'mqtt://localhost:1883';
const KAFKA_BROKERS = (process.env.KAFKA_BROKERS || 'localhost:29092').split(',');
const KAFKA_CLIENT_ID = process.env.KAFKA_CLIENT_ID || 'mqtt-kafka-bridge';

// MQTT topics to subscribe and their corresponding Kafka topics
const TOPIC_MAP = {
  'incubator/telemetry/sensor-data': 'egg-incubator.telemetry.sensor-readings',
  'incubator/telemetry/alerts': 'egg-incubator.telemetry.threshold-alerts',
  'incubator/device/status': 'egg-incubator.device.lifecycle-events',
  'incubator/control/heater': 'egg-incubator.control.heater-commands',
  'incubator/control/humidifier': 'egg-incubator.control.humidifier-commands',
  'incubator/device/ack': 'egg-incubator.device.command-acknowledgements',
};

// ── Kafka Setup ─────────────────────────────────────────
const kafka = new Kafka({
  clientId: KAFKA_CLIENT_ID,
  brokers: KAFKA_BROKERS,
  retry: {
    initialRetryTime: 1000,
    retries: 10,
  },
});

const producer = kafka.producer();
const admin = kafka.admin();

// ── MQTT Setup ──────────────────────────────────────────
const mqttClient = mqtt.connect(MQTT_BROKER_URL, {
  clientId: 'kafka_bridge',
  clean: true,
  connectTimeout: 4000,
  reconnectPeriod: 5000,
});

// ── Statistics ──────────────────────────────────────────
const stats = {
  messagesForwarded: 0,
  errors: 0,
  startTime: Date.now(),
};

async function createKafkaTopics() {
  await admin.connect();
  console.log('[KAFKA] Admin connected');

  const kafkaTopics = Object.values(TOPIC_MAP).map((topic) => ({
    topic,
    numPartitions: 1,
    replicationFactor: 1,
  }));

  try {
    await admin.createTopics({ topics: kafkaTopics });
    console.log('[KAFKA] Topics created:', Object.values(TOPIC_MAP).join(', '));
  } catch (err) {
    // Topics may already exist
    console.log('[KAFKA] Topics already exist or created');
  }

  await admin.disconnect();
}

function subscribeMqttTopics() {
  const mqttTopics = Object.keys(TOPIC_MAP);
  mqttClient.subscribe(mqttTopics, { qos: 1 }, (err) => {
    if (err) {
      console.error('[MQTT] Subscribe error:', err);
    } else {
      console.log('[MQTT] Subscribed to:', mqttTopics.join(', '));
      console.log('[BRIDGE] Bridge is running. Forwarding messages...\n');
    }
  });
}

async function start() {
  console.log('[BRIDGE] Starting MQTT → Kafka bridge...');
  console.log(`[BRIDGE] MQTT: ${MQTT_BROKER_URL}`);
  console.log(`[BRIDGE] Kafka: ${KAFKA_BROKERS.join(', ')}`);

  // Register MQTT handlers first (before Kafka async setup)
  mqttClient.on('connect', () => {
    console.log('[MQTT] Connected to broker');
    subscribeMqttTopics();
  });

  mqttClient.on('reconnect', () => {
    console.log('[MQTT] Reconnecting...');
  });

  // Forward MQTT messages to Kafka
  mqttClient.on('message', async (mqttTopic, message) => {
    const kafkaTopic = TOPIC_MAP[mqttTopic];
    if (!kafkaTopic) return;

    try {
      const payload = message.toString();
      const parsedPayload = JSON.parse(payload);

      // Add bridge metadata
      const enrichedMessage = {
        ...parsedPayload,
        _bridge: {
          source_topic: mqttTopic,
          forwarded_at: new Date().toISOString(),
          bridge_id: KAFKA_CLIENT_ID,
        },
      };

      await producer.send({
        topic: kafkaTopic,
        messages: [
          {
            key: parsedPayload.device_id || 'unknown',
            value: JSON.stringify(enrichedMessage),
            timestamp: Date.now().toString(),
          },
        ],
      });

      stats.messagesForwarded++;
      const msgType = parsedPayload.type || 'UNKNOWN';
      const msgSeverity = parsedPayload.severity || '-';
      console.log(`[FORWARD] ${mqttTopic} → ${kafkaTopic} | ${msgType}/${msgSeverity} | #${stats.messagesForwarded}`);
    } catch (err) {
      stats.errors++;
      console.error(`[ERROR] Failed to forward message: ${err.message}`);
    }
  });

  mqttClient.on('error', (err) => {
    console.error('[MQTT] Error:', err);
  });

  // If MQTT already connected before handlers were registered
  if (mqttClient.connected) {
    console.log('[MQTT] Already connected to broker');
    subscribeMqttTopics();
  }

  // Create Kafka topics and connect producer
  await createKafkaTopics();
  await producer.connect();
  console.log('[KAFKA] Producer connected');
}

// Print stats periodically
setInterval(() => {
  const uptimeSeconds = Math.round((Date.now() - stats.startTime) / 1000);
  console.log(`[STATS] Uptime: ${uptimeSeconds}s | Forwarded: ${stats.messagesForwarded} | Errors: ${stats.errors}`);
}, 60000);

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('\n[BRIDGE] Shutting down...');
  mqttClient.end();
  await producer.disconnect();
  console.log('[BRIDGE] Disconnected. Bye!');
  process.exit(0);
});

start().catch((err) => {
  console.error('[BRIDGE] Fatal error:', err);
  process.exit(1);
});


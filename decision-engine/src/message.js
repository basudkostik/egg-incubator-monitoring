/**
 * MQTT Message Schema & Classification
 *
 * Standardized message format for all incubator MQTT communication.
 * Every message carries type, severity, and structured metadata.
 */

const MessageTypes = {
  READING: 'READING',       // Periodic sensor data
  ALERT: 'ALERT',           // Threshold breach notification
  COMMAND: 'COMMAND',        // Actuator control instruction
  STATUS: 'STATUS',          // Device online/offline lifecycle
  ACK: 'ACK',               // Command acknowledgement from device
};

const Severity = {
  INFO: 'INFO',             // Normal operation
  WARNING: 'WARNING',       // Approaching threshold limits
  CRITICAL: 'CRITICAL',     // Threshold breached, immediate action needed
};

/**
 * Create a standardized MQTT message.
 */
function createMessage(deviceId, type, severity, data = {}) {
  return {
    device_id: deviceId,
    type,
    severity,
    ...data,
    timestamp: new Date().toISOString(),
  };
}

module.exports = { MessageTypes, Severity, createMessage };


const state = {
  temperature: 37.4,
  humidity: 59,
  heatOn: false,
  humidOn: false,
  mqttConnected: false,
};

const TOPICS = {
  SENSOR_DATA: "incubator/telemetry/sensor-data",
  ALERT: "incubator/telemetry/alerts",
  STATUS: "incubator/device/status",
  CMD_HEAT: "incubator/control/heater",
  CMD_HUMIDITY: "incubator/control/humidifier",
  ACK: "incubator/device/ack",
};

const mqttStatusEl = document.getElementById("mqttStatus");

const els = {
  tempValue: document.getElementById("tempValue"),
  humidityValue: document.getElementById("humidityValue"),
  heatStatus: document.getElementById("heatStatus"),
  humidStatus: document.getElementById("humidStatus"),
  heatFlow: document.getElementById("heatFlow"),
  mistFlow: document.getElementById("mistFlow"),
  acCaption: document.getElementById("acCaption"),
  humidifierCaption: document.getElementById("humidifierCaption"),
  logTerminal: document.getElementById("logTerminal"),
};

let mqttClient = null;

function appendLog(type, message) {
  const div = document.createElement("div");
  div.className = "log-entry";
  
  const time = new Date().toLocaleTimeString('en-US', { hour12: false });
  
  const spanType = document.createElement("span");
  spanType.className = `log-type-${type}`;
  spanType.textContent = `[${type}]`;
  
  div.appendChild(document.createTextNode(`[${time}] `));
  div.appendChild(spanType);
  div.appendChild(document.createTextNode(` ${message}`));
  
  els.logTerminal.appendChild(div);
  els.logTerminal.scrollTop = els.logTerminal.scrollHeight;
}

function render() {
  els.tempValue.textContent = state.temperature.toFixed(1);
  els.humidityValue.textContent = String(state.humidity);

  mqttStatusEl.textContent = state.mqttConnected ? "MQTT connected" : "MQTT disconnected";
  mqttStatusEl.classList.toggle("connected", state.mqttConnected);

  if (state.heatOn) {
    els.heatFlow.className = "air-flow hot";
    els.heatStatus.textContent = "Heat ON";
    els.acCaption.textContent = "Heat ON (hot air)";
  } else {
    els.heatFlow.className = "air-flow cold";
    els.heatStatus.textContent = "Heat OFF";
    els.acCaption.textContent = "Heat OFF (cold air)";
  }

  if (state.humidOn) {
    els.mistFlow.className = "mist on";
    els.humidStatus.textContent = "Humid ON";
    els.humidifierCaption.textContent = "Humid ON (mist active)";
  } else {
    els.mistFlow.className = "mist off";
    els.humidStatus.textContent = "Humid OFF";
    els.humidifierCaption.textContent = "Humid OFF (mist minimal)";
  }
}

function applyCommand(action) {
  switch (action) {
    case "HEAT_ON":
      state.heatOn = true;
      break;
    case "HEAT_OFF":
      state.heatOn = false;
      break;
    case "HUMIDIFIER_ON":
      state.humidOn = true;
      break;
    case "HUMIDIFIER_OFF":
      state.humidOn = false;
      break;
    default:
      return;
  }
  render();
}

function updateSensorData(payload) {
  if (typeof payload.temperature === "number") {
    state.temperature = payload.temperature;
  }
  if (typeof payload.humidity === "number") {
    state.humidity = payload.humidity;
  }
  render();
}

function connectMqtt() {
  if (typeof mqtt === "undefined") {
    console.error("MQTT client library not loaded.");
    return;
  }

  const wsUrl = `ws://${window.location.hostname || "localhost"}:9001`;
  mqttClient = mqtt.connect(wsUrl, {
    clientId: `eggman_ui_${Math.random().toString(16).slice(2, 10)}`,
    clean: true,
    reconnectPeriod: 3000,
    connectTimeout: 5000,
  });

  mqttClient.on("connect", () => {
    state.mqttConnected = true;
    render();
    mqttClient.subscribe([
      TOPICS.SENSOR_DATA,
      TOPICS.CMD_HEAT,
      TOPICS.CMD_HUMIDITY,
      TOPICS.ALERT,
      TOPICS.STATUS,
      TOPICS.ACK
    ], { qos: 1 });
    appendLog("STATUS", "MQTT Connected & Subscribed");
  });

  mqttClient.on("reconnect", () => {
    state.mqttConnected = false;
    render();
  });

  mqttClient.on("close", () => {
    state.mqttConnected = false;
    render();
  });

  mqttClient.on("error", (err) => {
    console.error("MQTT error:", err.message);
  });

  mqttClient.on("message", (topic, message) => {
    try {
      const payload = JSON.parse(message.toString());
      if (topic === TOPICS.SENSOR_DATA) {
        updateSensorData(payload);
        appendLog("DATA", `Sensor reading received: Temp is ${payload.temperature.toFixed(1)}°C, Humidity is ${payload.humidity}%.`);
      } else if (topic === TOPICS.ALERT) {
        const alertMsg = payload.message || payload.reason || payload.alert_code || JSON.stringify(payload);
        appendLog("ALERT", `Alert triggered: ${alertMsg}`);
      } else if (topic === TOPICS.STATUS) {
        appendLog("STATUS", `Device '${payload.device_id}' is now ${payload.device_status}.`);
      } else if (topic === TOPICS.ACK) {
        appendLog("ACK", `Command '${payload.command_ref}' acknowledged (status: ${payload.status}).`);
      } else if (topic === TOPICS.CMD_HEAT || topic === TOPICS.CMD_HUMIDITY) {
        applyCommand(payload.action);
        const actionStr = payload.action.replace('_', ' ');
        appendLog("DECISION", `Controller decided to turn ${actionStr}. Reason: ${payload.reason || 'None specified'}.`);
      }
    } catch (err) {
      console.error("Invalid MQTT payload:", err.message);
    }
  });
}

window.applyCommand = applyCommand;
connectMqtt();
render();

/**
 * IncubationController
 *
 * Implements the decision logic for egg incubation.
 * Uses hysteresis to prevent rapid relay cycling.
 *
 * Chicken egg incubation parameters:
 *   - Temperature: 37.5°C (±0.5°C)
 *   - Humidity: 55-65% (days 1-18), 65-75% (days 19-21 lockdown)
 */
class IncubationController {
  constructor(options = {}) {
    this.targetTemp = options.targetTemp || 37.5;
    this.targetHumidityMin = options.targetHumidityMin || 55.0;
    this.targetHumidityMax = options.targetHumidityMax || 65.0;
    this.tempHysteresis = options.tempHysteresis || 0.5;
    this.humidityHysteresis = options.humidityHysteresis || 2.0;

    // Track current actuator states to avoid redundant commands
    this.heaterState = null;    // null = unknown, true = on, false = off
    this.humidifierState = null;
  }

  /**
   * Evaluate temperature and decide whether to turn heater on/off.
   * Uses hysteresis band: [targetTemp - hysteresis, targetTemp + hysteresis]
   * Returns null if no action needed (state unchanged).
   */
  evaluateTemperature(currentTemp) {
    const lowerBound = this.targetTemp - this.tempHysteresis;
    const upperBound = this.targetTemp + this.tempHysteresis;

    if (currentTemp < lowerBound && this.heaterState !== true) {
      this.heaterState = true;
      return {
        action: 'HEAT_ON',
        severity: currentTemp < this.targetTemp - 3 ? 'CRITICAL' : 'WARNING',
        reason: `Temperature ${currentTemp}°C below threshold ${lowerBound}°C`,
      };
    }

    if (currentTemp > upperBound && this.heaterState !== false) {
      this.heaterState = false;
      return {
        action: 'HEAT_OFF',
        severity: currentTemp > this.targetTemp + 3 ? 'CRITICAL' : 'INFO',
        reason: `Temperature ${currentTemp}°C above threshold ${upperBound}°C`,
      };
    }

    return null;
  }

  /**
   * Evaluate humidity and decide whether to turn humidifier on/off.
   * Uses hysteresis band around min/max targets.
   * Returns null if no action needed.
   */
  evaluateHumidity(currentHumidity) {
    const lowerBound = this.targetHumidityMin - this.humidityHysteresis;
    const upperBound = this.targetHumidityMax + this.humidityHysteresis;

    if (currentHumidity < lowerBound && this.humidifierState !== true) {
      this.humidifierState = true;
      return {
        action: 'HUMIDIFIER_ON',
        severity: currentHumidity < this.targetHumidityMin - 10 ? 'CRITICAL' : 'WARNING',
        reason: `Humidity ${currentHumidity}% below threshold ${lowerBound}%`,
      };
    }

    if (currentHumidity > upperBound && this.humidifierState !== false) {
      this.humidifierState = false;
      return {
        action: 'HUMIDIFIER_OFF',
        severity: currentHumidity > this.targetHumidityMax + 10 ? 'CRITICAL' : 'INFO',
        reason: `Humidity ${currentHumidity}% above threshold ${upperBound}%`,
      };
    }

    return null;
  }
}

module.exports = IncubationController;


function firstFinite(...values) {
  for (const v of values) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return undefined;
}

/**
 * Sync an AllWeatherJS weather state snapshot into a feldenengine WorldSignals blackboard.
 * Only writes signals whose corresponding numeric values are present and finite.
 *
 * @param {object} weatherState - Weather state from createWeather().state / update()
 * @param {{ set: (name: string, value: number) => void }} signals - WorldSignals-compatible blackboard
 * @returns {object} signals
 */
export function syncWorldSignals(weatherState, signals) {
  if (!weatherState || !signals || typeof signals.set !== 'function') return signals;

  const rainIntensity = firstFinite(weatherState.rainIntensity, weatherState.rain);
  if (rainIntensity !== undefined) signals.set('rainIntensity', rainIntensity);

  const snowIntensity = firstFinite(weatherState.snowIntensity, weatherState.snow);
  if (snowIntensity !== undefined) signals.set('snowIntensity', snowIntensity);

  const snowDepth = firstFinite(weatherState.snowDepth, weatherState.snowCover);
  if (snowDepth !== undefined) signals.set('snowDepth', snowDepth);

  const wetness = firstFinite(weatherState.wetness);
  if (wetness !== undefined) signals.set('wetness', wetness);

  const windSpeed = firstFinite(weatherState.windSpeed, weatherState.speed);
  if (windSpeed !== undefined) signals.set('windSpeed', windSpeed);

  const temperatureC = firstFinite(weatherState.temperatureC, weatherState.temperature);
  if (temperatureC !== undefined) signals.set('temperatureC', temperatureC);

  return signals;
}

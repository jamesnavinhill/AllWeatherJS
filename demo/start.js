import {presets} from '../src/weather.js';

// A shared link reopens the same hour, preset and view when reset.
export function initialWeather(search){
  const key=search.get('preset');
  const preset=Object.hasOwn(presets,key)?key:'fair';
  const time=/^([01]?\d|2[0-3]):([0-5]\d)$/.exec(search.get('time'));
  const hour=time?Number(time[1])+Number(time[2])/60:17+40/60;
  return {preset,hour};
}

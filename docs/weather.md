# Weather simulation

Use `allweatherjs/weather` for a headless simulation. It imports no renderer or audio engine. The same state can drive several views. Advance it once per simulation tick.

```js
import { createWeather } from 'allweatherjs/weather'

const weather = createWeather({
  preset: 'fair',
  hour: 15.5,
  seed: 230,
  direction: 275,
  forecastEvery: 240,
  localRain: true,
  onLightning: event => console.log(event.id, event.time)
})

const observer = { x: 42, z: -130 }
weather.set('rain')
const state = weather.update(1 / 60, observer)
console.log(state.sun, state.windX, state.rain, state.wetness)
```

## Coordinates and clocks

All linear units are metres, time steps are seconds and angles passed to the simulation are degrees. Y points up. With `north = 0`, north is −Z and east is +X. `north` rotates the solar compass clockwise. `direction` is the direction the wind **travels towards**, clockwise from world −Z. For a wind coming from the west, pass 90. The wind does not rotate with the camera.

`hour` means local solar time. The sun crosses the meridian at noon. This is a seasonal lighting model, with a 365-day year and a simple offset moon. Civil time zones, longitude, lunar phases, refraction and astronomical ephemerides are outside its scope.

## Creation options

| Option | Default | Meaning |
| --- | --- | --- |
| `preset` | `'fair'` | A preset name or a partial set of controls over fair weather |
| `hour`, `day` | 17:40, 225 | Fractional solar hour and day of year, wrapped on input |
| `latitude`, `north` | 39, 0 | Latitude in [−90, 90] and compass rotation |
| `season` | 0 | Forecast season, summer 0, spring 1, autumn 2, winter 3 |
| `direction` | 249 | Wind bearing in world coordinates |
| `timeScale` | 1 | Solar seconds per real second. Zero holds the sun while the wind moves |
| `transition` | 3 | Exponential time constant in seconds. Zero snaps on update |
| `forecastEvery` | 0 | Automatic forecast in simulation seconds. Zero disables it, otherwise at least one |
| `seed` | 0 | 32-bit seed for field placement, forecast and lightning |
| `localRain` | false | Sample moving rain cells at the observer's X and Z |
| `flashes` | true | Set false to disable pulses and their callback |
| `onLightning` | unset | Receives a copy of the active strike when triggered |

The season selects weather probabilities. Day of year controls solar declination independently. Set both when changing seasons in an application. Pausing an application means suspending the simulation or calling `update(0)`. Holding only the solar clock leaves precipitation and the forecast running.

## Live controls

`weather.set(name)` transitions to one of `clear`, `fair`, `cloudy`, `fog`, `drizzle`, `rain`, `storm` or `snow`. `weather.set({clouds: .55, speed: 6})` patches the current goal. The other targets keep their values. `weather.preset` is the name of the most recently requested goal or `'custom'`. The read-only preset definitions are exported as `presets`.

- `clouds`, `rain`, `snow`, `fog` and `storm` are clamped to [0, 1]. `speed` is clamped to [0, 45] m/s. Rain and snow can coexist. Setting storm intensity alone controls lightning activity, without forcing a particular cloud cover.
- The second argument `{immediate: true}` jumps the specified controls. Materials retain their moisture and snow history. Call `update(0, observer)` to resample local rain after an edit or a teleport.
- `weather.setDirection(degrees)` changes the bearing without rotating or teleporting the entire cloud field. `setHour(hour)` changes the solar hour without rolling the day. Both are immediate.
- `weather.update(dt, observer)` accepts 0 to 86,400 seconds. Pass a world-space position with finite `x` and `z`. The default observer is the world origin. For parented cameras use `camera.getWorldPosition(eye)`.
- `nextWeather({season, hour, day, weather}, index)` is the deterministic transition rule. Supply a changing integer index and the current named weather. A host with its own calendar can leave `forecastEvery` disabled and call this function explicitly.

## Read the state

`weather.state` and the result of `update` are the same mutable object. The controller reuses its vectors. Consume them immediately or copy values into your own snapshots. No Three.js objects are required.

| Channels | Use |
| --- | --- |
| `time`, `day`, `hour`, `season` | Simulation clock and solar calendar |
| `front`, `rain`, `snow`, `fog`, `clouds`, `storm` | Incoming rain strength, rain at the observer and the remaining local weather parameters |
| `speed`, `windX`, `windZ`, `wind` | Reference speed, reduced ground-level velocity and normalized gust drive up to 2 |
| `wetness`, `fabric`, `leafWater`, `snowCover` | Ground, clothing, foliage and accumulated snow, each with a separate response time |
| `sun`, `moon` | Unit vectors from the observer towards the sources |
| `tint`, `horizon` | Linear-sRGB colours with `r`, `g` and `b` |
| `sunlight`, `ambient`, `daylight`, `moonlight`, `sunset`, `night` | Relative lighting factors. The host chooses absolute light intensities |
| `flow`, `airTravel` | Integrated displacement used by the cloud shaders. Flow is a sampling offset |
| `charge`, `flash` | Current light pulse and latest event. Read `charge` for brightness, not the age of an old event |

A lightning callback receives `{id, time, x, y, z, strength}`. Coordinates stay fixed as the observer moves. The callback reports the most recent active event, so a long jump in time does not queue a backlog of thunder. A host can pass that event to [weather sound](sound.md) with the listener position and the camera's right vector.

For replay, store the seed, control changes, observer path and time steps. Continuous wind displacement is integrated during transitions. Wetting, snow, precipitation impacts and local rain sampling also depend on how often you update them. Use a fixed simulation step when these must be repeatable.

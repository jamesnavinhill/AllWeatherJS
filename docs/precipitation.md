# Local rain and snow

The precipitation controller keeps a moving volume of drops and flakes near
one camera. Wind carries both layers in the same direction. Drops can leave
rings and small jets on the ground. Flakes produce a brief puff of powder.
The controller uses instanced quads and generated textures with stock Three.js
materials. WebGLRenderer and WebGPURenderer use the same scene objects.

## Set up the field

Use metres, a positive Y axis pointing up and a scene or group with an
identity world transform. The camera can belong to a moving rig.

```js
import { createPrecipitation } from 'allweatherjs/precipitation'

const precipitation = createPrecipitation({
  scene,
  quality: 'medium',
  seed: 104,
  groundAt: (x, z) => .04 * x,
  roofAt: (x, z) => Math.abs(x) < 3 && Math.abs(z) < 2 ? 3.2 : null
})

function frame(time, dt) {
  const weather = {
    time, rain: .82, snow: 0, wetness: .95,
    windX: 3, windZ: -1, wind: .7, season: 'autumn'
  }
  precipitation.update(camera, weather, dt)
  renderer.render(scene, camera)
}
```

Update after moving the camera and before rendering. Pass seconds for both
`time` and `dt`. When finished, call `precipitation.dispose()` to detach
the group and release its instance buffers, textures, materials and geometries.

## Drive the weather

Pass the current state on each update. Omitted channels use their defaults.
Positive wind components mean motion towards positive world coordinates.

| Field | Default | Meaning |
| --- | --- | --- |
| `rain`, `snow` | 0 | Independent strengths from 0 to 1. Set both for mixed precipitation. |
| `wetness` | Current rain strength | Surface moisture from 0 to 1. Dry ground still gets jets, while wet ground also gets rings. Moisture damps powder. |
| `windX`, `windZ` | 0 | Horizontal wind velocity in metres per second. Flakes drift more than heavy drops. |
| `wind` | 0 | Gust strength from 0 to 2, applied to the supplied velocity. |
| `season` | 0 | `summer` (0), `spring` (1), `autumn` (2) or `winter` (3). Winter powder hangs longer. The caller chooses when it snows. |
| `time` | Accumulated `dt` | Simulation time in seconds. With no `dt`, successive timestamps determine elapsed time. |

Use the same integer seed, camera path, height samples and update sequence for
a repeatable run. The seed defaults to 1 and uses its low 32 bits. A time
reversal, a step longer than 250 ms or a large camera jump repopulates the
volume and discards old impacts. Small camera movements preserve the world
positions of particles. Contacts finish their short lifetime after rain stops.

## Sample the ground and shelter

`groundAt(x, z)` returns a finite world Y height and defaults to zero.
`roofAt(x, z)` returns the upper surface of a shelter or `null` for open
sky. Omit it for an uncovered world. Use inexpensive synchronous height
queries over the full volume, including positions outside the view. The
controller can sample thousands of points per frame. A height map or a
local spatial index works well here.

The sampler checks the fall path during long horizontal steps and suppresses
further impacts from intercepted drops. It checks the centre and corners of
each contact footprint again as roofs move. Rings follow the tangent of
the ground. Sharp height changes suppress contacts that would cross a step.
This represents one ground height and one overhead height per column.
It cannot describe stacked interiors, and very thin obstacles can fall
between samples. The controller leaves surface shading, puddle storage and
snow accumulation to the host.

## Choose a budget

The quality setting sizes the pools at construction. The default is
`medium`. Only visible instances are uploaded. Rain, rings, jets and snow
each use at most one draw in the main view. Powder shares the snow batch.

| Quality | Air radius | Contact radius | Drops | Flakes | Shared contacts |
| --- | ---: | ---: | ---: | ---: | ---: |
| `low` | 13 m | 6 m | 640 | 440 | 80 |
| `medium` | 17 m | 8 m | 1,480 | 1,100 | 160 |
| `high` | 21 m | 10 m | 2,700 | 2,100 | 280 |

The volume extends 6 m below and 10 m above the camera. Ground reactions
are intended for walking and driving views. The controller leaves output
colour space and tone mapping to the host. For comparable translucent
particles across renderers, blend in linear space before the final output
conversion.

`update` returns the same live object as `precipitation.stats`. It holds
`quality`, `budget`, visible counts for `rain`, `snow`, `rings`, `splashes`
and `powder`, the number of active `impacts` including offscreen ones, and
`draws` for nonempty batches. `intercepted` counts newly stopped airborne
particles during that update. `groundSamples` and `roofSamples` count calls
to the supplied functions. Copy the object to retain a snapshot.

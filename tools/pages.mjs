import {copyFile,readFile,writeFile} from 'node:fs/promises';

// The films are served on demand, outside the runtime package.
const root=new URL('../',import.meta.url);
const file=name=>new URL(name,root);
const notices=await Promise.all(['LICENSE','node_modules/three/LICENSE'].map(name=>readFile(file(name))));
await Promise.all([
  writeFile(file('dist/.nojekyll'),''),
  writeFile(file('dist/LICENSE.txt'),Buffer.concat(notices)),
  copyFile(file('docs/media/AllWeatherJS.mp4'),file('dist/AllWeatherJS.mp4')),
  copyFile(file('docs/media/AllWeatherJS-Launch.mp4'),file('dist/AllWeatherJS-Launch.mp4')),
  copyFile(file('docs/media/AllWeatherJS-Lightning.mp4'),file('dist/AllWeatherJS-Lightning.mp4')),
  copyFile(file('docs/media/AllWeatherJS-Skies.mp4'),file('dist/AllWeatherJS-Skies.mp4')),
  copyFile(file('docs/media/skies.jpg'),file('dist/skies.jpg')),
  copyFile(file('docs/media/launch.jpg'),file('dist/launch.jpg'))
]);

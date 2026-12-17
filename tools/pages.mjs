import {copyFile,readFile,writeFile} from 'node:fs/promises';

// Keep the film out of the runtime package. Pages serves it on demand.
const root=new URL('../',import.meta.url);
const file=name=>new URL(name,root);
const notices=await Promise.all(['LICENSE','node_modules/three/LICENSE'].map(name=>readFile(file(name))));
await Promise.all([
  writeFile(file('dist/.nojekyll'),''),
  writeFile(file('dist/LICENSE.txt'),Buffer.concat(notices)),
  copyFile(file('docs/media/AllWeatherJS.mp4'),file('dist/AllWeatherJS.mp4'))
]);

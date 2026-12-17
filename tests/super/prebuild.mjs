import { buildAll } from './build.mjs';
const r = await buildAll();
console.log('built', r.appctx, r.libs);

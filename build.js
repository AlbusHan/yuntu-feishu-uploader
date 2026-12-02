import {build} from 'esbuild';
import {copyFile} from 'node:fs/promises';

await build({entryPoints:['team-app.js'], bundle:true, minify:true, legalComments:'eof', outfile:'dist/app.js'});
await copyFile('team.html','dist/index.html');

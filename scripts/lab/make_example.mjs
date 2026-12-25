// site/lab/example.json from an invented save:  node scripts/lab/make_example.mjs OUT_DIR/example.sav
import {readFileSync, writeFileSync} from 'node:fs';
import {readSave} from '../../site/lab/save.js';
const lab = new URL('../../site/lab/', import.meta.url), data = JSON.parse(readFileSync(new URL('data.json', lab)));
const {flag, variable, seal, ...s} = readSave(new Uint8Array(readFileSync(process.argv[2])), data), needs = [...data.medals, ...data.people].map(x => x.need);
const flags = new Set(needs.flatMap(n => [n.flag, n.noflag, ...(n.anyflag || []), ...(n.flags ? n.flags[0] : [])]).filter(f => f !== undefined && flag(f)));
const variables = Object.fromEntries(needs.filter(n => n.var).map(n => [n.var[0], variable(n.var[0])]));
writeFileSync(new URL('example.json', lab), JSON.stringify({...s, flags: [...flags], variables}) + '\n'); console.log('example.json', flags.size, 'flags');

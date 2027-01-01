#!/usr/bin/env node
import fs from 'node:fs';
import {tokenEnv} from './connection-token.mjs';
const {connections}=JSON.parse(fs.readFileSync(new URL('../connections/catalog.json',import.meta.url)));
// One environment variable for each key the service takes.
const keys=c=>(c.token?.headers??[{}]).map(({name,scheme,label},_,all)=>({name,scheme,env:all.length>1?`${tokenEnv(c).replace(/_API_KEY$/,'')}_${label.toUpperCase().replace(/[^A-Z0-9]+/g,'_')}`:tokenEnv(c)}));
const [command='list',id]=process.argv.slice(2);
if(command==='list') {
  // Entries that were tried come first; one whose last checks failed is not offered.
  const word=(id??'').toLowerCase(),order={qualified:0};
  const found=connections.filter(c=>c.status!=='failed'&&(!word||c.category===word||`${c.id} ${c.name} ${c.summary}`.toLowerCase().includes(word)));
  for(const c of found.sort((a,b)=>(order[a.status]??1)-(order[b.status]??1)))console.log(`${c.id.padEnd(28)} ${c.auth.padEnd(7)} ${c.status.padEnd(14)} ${c.category.padEnd(13)} ${c.name}`);
  console.log(`\n${found.length} of ${connections.length}. Narrow the list: npm run connections -- list payments\nShow setup: npm run connections -- show linear`);
} else {
  const c=connections.find(c=>c.id===id);
  if(!c||!['show','doctor'].includes(command)){console.error('Usage: connections list [word or category] | show <id> | doctor <id>');process.exitCode=1;}
  else if(command==='doctor') {
    console.log(JSON.stringify({id:c.id,status:c.status,credential:c.auth==='bearer'?(keys(c).every(key=>process.env[key.env])?'present (not validated)':'missing'):c.auth==='none'?'none needed':'interactive OAuth required',authenticated:false,tools_verified:false,next:`npm run connections -- show ${id}`},null,2));
  } else {
    console.log(`${c.name}: ${c.note??c.summary}\nOfficial setup: ${c.docs}\n`);
    if(c.status==='failed') console.log('The last two checks of this server failed. It may not connect.\n');
    if(c.auth==='none') {
      console.log(`codewhale mcp add ${c.id} --url ${c.url}\ncodewhale doctor\n\nNo sign-in is needed. Verify a real read-only tool before calling the connection ready.`);
    } else if(c.auth==='oauth') {
      console.log(`codewhale mcp add ${c.id} --url ${c.url}\ncodewhale mcp login ${c.id}\ncodewhale doctor\n\nRun these in your terminal. Verify a real read-only tool before calling the connection ready.`);
    } else {
      const [first,...rest]=keys(c),own=Boolean(first.name);
      const secret=own?{env_headers:Object.fromEntries([first,...rest].map(key=>[key.name,key.env]))}:{bearer_token_env_var:first.env};
      if(c.token) console.log(`Make a key: ${c.token.url}`);
      for(const key of [first,...rest]) if(key.scheme) console.log(`The value of ${key.env} is the word ${key.scheme}, a space, and the key.`);
      console.log(`Set ${[first,...rest].map(key=>key.env).join(' and ')} in the host environment, then merge this server entry into your existing MCP config (do not replace other entries):\n${JSON.stringify({servers:{[c.id]:{url:c.url,...secret}}},null,2)}\ncodewhale doctor`);
    }
  }
}

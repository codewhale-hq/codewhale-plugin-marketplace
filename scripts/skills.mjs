#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const ROOT=fileURLToPath(new URL('../',import.meta.url));
const DEST=path.join(ROOT,'skills');
const SOURCE='crates/skills/assets/skills';
const EXTRA_SOURCE='crates/skills/assets/dsh-creator/skills';
const MATRIX='crates/skills/assets/skills-catalog-matrix.json';
const EXCLUDED_ALIASES=new Set(['documents','presentations','spreadsheets']);
const EXCLUDED_LIFESTYLE=new Set(['flights','image-search','money','photos','podcast','shopping','spotify','tts']);
const hash=data=>createHash('sha256').update(data).digest('hex');
const args=process.argv.slice(2);
const coreIndex=args.indexOf('--core');
const core=coreIndex<0?null:path.resolve(args[coreIndex+1]||'');
const write=args.includes('--write');
const groups={
  'Build and maintain software':'plan implement debug test review security-review simplify verify batch dependency-update release github handoff best-of-n interview',
  'Research and make things':'research frontend-design webapp-testing document dataviz docx pdf pptx xlsx',
  'Everyday tasks':'gmail google-calendar personal-goals forget',
  'Extend your agent':'help skill-creator skill-installer plugin-creator mcp-builder mcp-discovery delegate fleet-manager agent-experience cordis-composition-reference cordis-plugin-development editing-cordis-compositions',
};
function files(dir,prefix='',skipHistorical=false) {
  const result={};
  for(const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
    const rel=prefix+entry.name, abs=path.join(dir,entry.name);
    if(entry.isSymbolicLink())throw new Error(`Skill symlink refused: ${rel}`);
    if(skipHistorical && /^SKILL\.generation-\d+\.md$/.test(entry.name))continue;
    if(entry.isDirectory())Object.assign(result,files(abs,rel+'/',skipHistorical));
    else if(entry.isFile())result[rel]=fs.readFileSync(abs);
    else throw new Error(`Skill entry is not a file: ${rel}`);
  }
  return result;
}
function metadata(name){
  const body=fs.readFileSync(path.join(DEST,name,'SKILL.md'),'utf8');
  const fm=body.split(/^---\s*$/m)[1]||'';
  let description=/^description:[ \t]*(.*)$/m.exec(fm)?.[1]||'';
  if(/^[>|][-+]?$/.test(description))description=(/^description:[^\n]*\n((?:[ \t]+[^\n]*\n?)*)/m.exec(fm)?.[1]||'').split('\n').map(s=>s.trim()).join(' ').trim();
  description=description.replace(/^(["'])(.*)\1$/,'$2');
  return {name,description,invocation:/^invocation:[ \t]*(.*)$/m.exec(fm)?.[1]||'model+user'};
}
function directory(pin){
  let md='# Codewhale skills\n\n'+pin.skills.length+(pin.starter?' marketplace skills, including '+pin.starter.skills.length+' shared Engine starters':' active skills from Core generation '+pin.generation)+'. Each installs as\n`codewhale-skills:<name>`. Skills provide instructions; they do not connect\naccounts, install dependencies, grant permissions, or prove live service access.\n\nTry “summarize my unread email”, “plan this feature”, or “review this pull request”.\nConsumer and personal skills (`flights`, `image-search`, `money`, `photos`,\n`podcast`, `shopping`, `spotify`, `tts`) live in the optional\n[`everyday-skills`](../plugins/everyday-skills/README.md) plugin. Use\n`npm run skills -- <words>` to search this directory, or `npm run skills -- --json`\nfor the full inventory.\n\n## What needs setup?\n\n| Workflow | Requirement |\n| --- | --- |\n| Gmail / Calendar | Connected account, or user-owned Google OAuth client with task-specific scopes |\n| GitHub | Authenticated `gh` or a host-provided GitHub connection |\n| Forget | Native memory enabled in Codewhale |\n| Documents / browser testing | The tools and dependencies stated by each skill |\n\n';
  for(const [group,names] of Object.entries(groups)){
    md+='## '+group+'\n\n| Skill | When it helps |\n| --- | --- |\n';
    for(const name of names.split(' ').filter(n=>pin.skills.includes(n))){const m=metadata(name);md+=`| [${name}](${name}/SKILL.md)${m.invocation==='explicit-only'?' (explicit only)':''} | ${m.description.replaceAll('|','\\|')} |\n`;}
    md+='\n';
  }
  const classified=Object.values(groups).flatMap(s=>s.split(' '));
  const extras=pin.skills.filter(n=>!classified.includes(n));
  if(extras.length)md+='## Additional skills\n\n'+extras.map(n=>`- [${n}](${n}/SKILL.md): ${metadata(n).description}`).join('\n')+'\n\n';
  if (pin.starter) {
    return md + '## Source and maintenance\n\n' +
      'The [Engine starter pack](' + pin.repository + '/tree/' + pin.starter.commit + '/' + SOURCE +
      ') supplies six shared skills. This marketplace maintains the optional skills. ' +
      'The pack records each resource digest in `upstream.json`. Run `npm run check` to validate the package, ' +
      'or `npm run check -- --core ../codewhale` to compare the shared starters with Engine.\n';
  }
  return md+'## Source and maintenance\n\nGenerated from [Core]('+pin.repository+'/tree/'+pin.commit+'/'+SOURCE+') by `scripts/skills.mjs`. `upstream.json` pins the exact revision and hashes\nof every mirrored file. `npm run check` validates the inventory and this directory;\n`npm run check -- --core ../codewhale` also compares the active Core catalog.\n\n`feedback` and `contributor-onboarding` are repository-local; `feishu` is optional\nand `v4-best-practices` is retired. Retained migration bodies are deliberately\nexcluded, so installing this pack does not resurrect retired workflows.\n';
}
try {
  const pin = JSON.parse(fs.readFileSync(path.join(DEST, 'upstream.json')));
  const validName = name => typeof name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name);
  if (!/^[a-f0-9]{40}$/.test(pin.commit) || !Array.isArray(pin.skills) ||
      !pin.skills.every(validName) || new Set(pin.skills).size !== pin.skills.length) {
    throw new Error('Invalid marketplace skill provenance');
  }
  const entries = fs.readdirSync(DEST, {withFileTypes:true});
  if (entries.some(entry => entry.isSymbolicLink())) throw new Error('Skill root symlinks are not permitted');
  const dirs = entries.filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  if (JSON.stringify(dirs) !== JSON.stringify(pin.skills)) throw new Error('Marketplace skill inventory differs from its source pin');
  const actual = {};
  for (const name of dirs) {
    for (const [rel, bytes] of Object.entries(files(path.join(DEST, name)))) {
      actual[name + '/' + rel] = hash(bytes);
    }
  }
  if (Object.keys(actual).length !== Object.keys(pin.files).length ||
      Object.entries(actual).some(([rel, digest]) => pin.files[rel] !== digest)) {
    throw new Error('Marketplace skill resources differ from their source hashes');
  }
  if (write && !core) throw new Error('--write requires --core <checkout>');
  if (core) {
    const matrix = JSON.parse(fs.readFileSync(path.join(core, MATRIX)));
    const names = matrix.skills.map(skill => skill.name)
      .filter(name => !EXCLUDED_ALIASES.has(name) && !EXCLUDED_LIFESTYLE.has(name)).sort();
    if (!names.length || new Set(names).size !== names.length || names.some(name => !pin.skills.includes(name))) {
      throw new Error('Review the changed Engine starter names before synchronizing');
    }
    const starter = pin.starter ?? pin;
    if (!write && (JSON.stringify(names) !== JSON.stringify(starter.skills) || matrix.generation !== starter.generation)) {
      throw new Error('Engine starter inventory changed; review and run npm run sync:skills');
    }
    const replacements = [];
    for (const name of names) {
      const from = [SOURCE, EXTRA_SOURCE].map(dir => path.join(core, dir, name)).find(dir => fs.existsSync(dir));
      if (!from || !fs.lstatSync(from).isDirectory()) throw new Error('Missing starter directory: ' + name);
      const resources = files(from, '', true);
      const current = Object.keys(actual).filter(rel => rel.startsWith(name + '/'));
      if (current.length !== Object.keys(resources).length ||
          current.some(rel => !Object.hasOwn(resources, rel.slice(name.length + 1)))) {
        throw new Error('Review the changed starter resources: ' + name);
      }
      for (const [file, bytes] of Object.entries(resources)) {
        const rel = name + '/' + file;
        if (actual[rel] === hash(bytes)) continue;
        if (!write) throw new Error('Engine skill resource drift: ' + rel);
        replacements.push({rel, bytes});
      }
    }
    if (write) {
      const dirty = execFileSync('git', ['status', '--porcelain', '--', SOURCE, EXTRA_SOURCE, MATRIX], {cwd:core, encoding:'utf8'});
      if (dirty) throw new Error('Commit the Engine skill changes before synchronizing');
      const localDirty = execFileSync('git', ['status', '--porcelain', '--', 'skills'], {cwd:ROOT, encoding:'utf8'});
      if (localDirty) throw new Error('Reconcile marketplace skill edits before synchronizing');
      for (const {rel, bytes} of replacements) {
        fs.writeFileSync(path.join(DEST, rel), bytes);
        pin.files[rel] = hash(bytes);
      }
      pin.starter = {commit:execFileSync('git', ['rev-parse', 'HEAD'], {cwd:core, encoding:'utf8'}).trim(), generation:matrix.generation, skills:names};
      fs.writeFileSync(path.join(DEST, 'upstream.json'), JSON.stringify(pin, null, 2) + '\n');
      fs.writeFileSync(path.join(DEST, 'README.md'), directory(pin));
    }
  }
  if (pin.starter && (!/^[a-f0-9]{40}$/.test(pin.starter.commit) || !Array.isArray(pin.starter.skills) ||
      !pin.starter.skills.every(name => pin.skills.includes(name)) || new Set(pin.starter.skills).size !== pin.starter.skills.length)) {
    throw new Error('Invalid shared starter provenance');
  }
  if (fs.readFileSync(path.join(DEST, 'README.md'), 'utf8') !== directory(pin)) throw new Error('Skill directory is stale; regenerate with npm run sync:skills');
  if(args.includes('--check')||write){console.log(`${dirs.length} active skills, ${Object.keys(actual).length} source files, starter generation ${(pin.starter ?? pin).generation}: OK`);}
  else{
    const terms=args.filter(a=>a!=='--json').join(' ').toLowerCase().split(/\s+/).filter(Boolean);
    const rows=dirs.map(metadata).filter(m=>terms.every(t=>(m.name+' '+m.description).toLowerCase().includes(t)));
    console.log(args.includes('--json')?JSON.stringify(rows,null,2):rows.map(m=>`${m.name} — ${m.description}`).join('\n')||'No matching skill. Try a task such as email, audio, review or photos.');
  }
}catch(error){console.error(`skills: ${error.message}`);process.exitCode=1;}

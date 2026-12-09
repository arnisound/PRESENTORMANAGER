import test from 'node:test';
import assert from 'node:assert/strict';
import { parseXml, slideTimeline, slideTransition } from '../server/pptx-anim.js';

const eff = (id, spid, preset, cls, sub, node, delay = 0, dur = 500) => `<p:par><p:cTn id="${id}" fill="hold"><p:stCondLst><p:cond delay="${delay}"/></p:stCondLst><p:childTnLst>
<p:par><p:cTn id="${id + 1}" presetID="${preset}" presetClass="${cls}" presetSubtype="${sub}" nodeType="${node}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>
<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${id + 2}" dur="${dur}"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cBhvr></p:animEffect>
</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
const group = (inner, auto = false) => `<p:par><p:cTn fill="hold"><p:stCondLst><p:cond delay="indefinite"/>${auto ? '<p:cond evt="onBegin" delay="0"/>' : ''}</p:stCondLst><p:childTnLst>${inner}</p:childTnLst></p:cTn></p:par>`;
const slide = (groups, extra = '') => `<p:sld><p:cSld><p:spTree></p:spTree></p:cSld>${extra}<p:timing><p:tnLst><p:par><p:cTn id="1" nodeType="tmRoot"><p:childTnLst><p:seq><p:cTn id="2" nodeType="mainSeq"><p:childTnLst>${groups}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing></p:sld>`;

test('parseXml : imbrication et positions', () => {
  const xml = '<a x="1"><b/><c y=\'2\'>t</c></a>';
  const root = parseXml(xml);
  const a = root.children[0];
  assert.equal(a.name, 'a');
  assert.deepEqual(a.children.map((c) => c.name), ['b', 'c']);
  assert.equal(xml.slice(a.children[1].start, a.children[1].end), "<c y='2'>t</c>");
});

test('chronologie : groupes de clic, effets et délais', () => {
  const xml = slide(group(eff(3, 4, 2, 'entr', 8, 'clickEffect', 0, 700)) + group(eff(10, 5, 53, 'entr', 16, 'clickEffect') + eff(20, 6, 10, 'exit', 0, 'afterEffect', 500)));
  const g = slideTimeline(xml);
  assert.equal(g.length, 2);
  assert.deepEqual(g[0].effects[0], { spid: '4', para: null, cls: 'in', fx: 'fly', dir: 'left', ms: 700, delay: 0 });
  assert.equal(g[1].effects[0].fx, 'zoom');
  assert.equal(g[1].effects[1].cls, 'out');
  assert.equal(g[1].effects[1].delay, 500);
});

test('chronologie : premier groupe automatique et emphases ignorées', () => {
  const xml = slide(group(eff(3, 4, 10, 'entr', 0, 'afterEffect'), true) + group(eff(10, 5, 6, 'emph', 0, 'clickEffect')));
  const g = slideTimeline(xml);
  assert.equal(g.length, 1);
  assert.equal(g[0].auto, true);
});

test('transitions de diapositive', () => {
  assert.deepEqual(slideTransition('<p:transition spd="slow"><p:fade/></p:transition>'), { type: 'fade', ms: 1000 });
  assert.deepEqual(slideTransition('<p:transition p14:dur="1200"><p:push dir="u"/></p:transition>'), { type: 'slide-up', ms: 1200 });
  assert.equal(slideTransition('<p:sld/>'), null);
});

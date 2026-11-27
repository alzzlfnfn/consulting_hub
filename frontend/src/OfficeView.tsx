// "AI 사무실": the workflow as an office. Every node is a workstation with a person at it, grouped into rooms by stage.
// The people are drawn with joints and posed by script every frame, so standing up, walking, typing and handing over a
// paper blend into one another. Workstations can be dragged (or moved with the arrow keys) like canvas nodes; where they
// stand is kept in this browser only and never touches the saved canvas.
import {useEffect, useMemo, useRef, useState} from 'react';
import {canConnect, interviewGuideLinks, isJudgeNode, isPreviousRoundNode, type WorkflowDefinition, type WorkflowLink, type WorkflowTile} from './WorkflowCanvas';
import {RunScene, sceneKind, sceneLines, type SceneKind} from './RunScene';
import {arrange} from './FlowViews';

type Look = {hair: 'short' | 'side' | 'bob' | 'long' | 'bun' | 'curly'; hairColor: string; skin: 'light' | 'medium' | 'tan' | 'deep';
  glasses?: 'round' | 'square'; beard?: boolean; headset?: boolean; earring?: boolean};
const LOOKS: Record<string, [string, Look]> = {
  '0': ['#3182f6', {hair: 'bob', hairColor: '#4a3426', skin: 'light', glasses: 'round'}],
  interview: ['#f59f00', {hair: 'short', hairColor: '#1f1a17', skin: 'medium', beard: true}],
  '5': ['#0ea5b7', {hair: 'bun', hairColor: '#2b1d16', skin: 'tan', headset: true}],
  '1': ['#12ac88', {hair: 'side', hairColor: '#3b3027', skin: 'light', glasses: 'square'}],
  '2': ['#e0627a', {hair: 'long', hairColor: '#7a4a2a', skin: 'medium', earring: true}],
  '3': ['#7048e8', {hair: 'curly', hairColor: '#1a1412', skin: 'deep', glasses: 'round'}],
  r: ['#4e5968', {hair: 'short', hairColor: '#6b5a48', skin: 'light', glasses: 'square'}],
  '4': ['#f59f00', {hair: 'bun', hairColor: '#4a3426', skin: 'medium'}],
  p: ['#e64980', {hair: 'bob', hairColor: '#1f1a17', skin: 'tan'}],
  select: ['#191f28', {hair: 'side', hairColor: '#8b95a1', skin: 'light'}],
  approve: ['#1b64da', {hair: 'long', hairColor: '#2b1d16', skin: 'light', glasses: 'round'}],
  rollout: ['#0b7a5e', {hair: 'curly', hairColor: '#5a3a22', skin: 'tan'}],
};
const EXTRA: [string, Look][] = [['#3182f6', {hair: 'short', hairColor: '#3b3027', skin: 'medium'}], ['#12ac88', {hair: 'long', hairColor: '#1f1a17', skin: 'light', earring: true}],
  ['#7048e8', {hair: 'side', hairColor: '#2b1d16', skin: 'deep', glasses: 'square'}], ['#f59f00', {hair: 'bob', hairColor: '#7a4a2a', skin: 'tan'}]];
const CLIENT: [string, Look] = ['#8b95a1', {hair: 'side', hairColor: '#5a4a3a', skin: 'medium'}];
const ROLE: Record<string, string> = {'0': '질문지 담당', interview: '컨설턴트', '5': '기록 담당', '1': '분석가', '2': '비교 담당', '3': '기획자',
  r: '검토자', '4': '작업 정리 담당', p: '디자이너', select: '과제 결정', approve: 'AX 담당자', rollout: '현장 담당', survey: '설문 접수함'};
const SKIN = {light: ['#ffe2c8', '#f0bf98', '#c0875f'], medium: ['#f6d2ad', '#dca57a', '#b07850'], tan: ['#e9bb92', '#c98d60', '#9c6a42'], deep: ['#c48e66', '#94613f', '#6e4429']};

function hairBack(l: Look) {
  const c = l.hairColor;
  if (l.hair === 'long') return `<path d="M-12 -22c-3 8-2 22 1 30 4 1 8 1 11-1-3-6-3-14-1-22z" fill="${c}"/>`;
  if (l.hair === 'bob') return `<path d="M-12.5 -20c-2 8-1 15 2 18 3 2 7 2 9 0-2-5-2-11 0-17z" fill="${c}"/>`;
  if (l.hair === 'bun') return `<circle cx="-9" cy="-29" r="5.4" fill="${c}"/>`;
  if (l.hair === 'curly') return [[-10, -24, 5], [-11, -16, 4.6], [-6, -31, 5], [1, -32, 5.2], [8, -29, 4.6]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`).join('');
  return '';
}
function hairTop(l: Look) {
  const c = l.hairColor;
  if (l.hair === 'side') return `<path d="M-11.6 -18.5C-11.6 -27 -5 -31 1 -31c6.5 0 11.5 4 11.2 10.4-2.4-3.4-7-5.2-10-4.6 1 1.6.6 3.4-.4 4.6-3-1.4-7-1.2-13.4 2.1z" fill="${c}"/>`;
  if (l.hair === 'curly') return `<path d="M-11 -20c0-7 5-11 11-11s11 4 11 9c-4-2-9-2-12 0-3-1-6 0-10 2z" fill="${c}"/>`;
  if (l.hair === 'long' || l.hair === 'bob') return `<path d="M-11.8 -17C-12.4 -26 -6 -31 0.5 -31c6.4 0 11.4 3.8 11.6 9.8-2.6-1.2-5.4-1.4-8-.6-.6-2-2-3.2-3.8-3.4-1.2 2.6-5 5.2-12.1 8.2z" fill="${c}"/>`;
  return `<path d="M-11.4 -18.5C-11.4 -26 -6 -30 0.5 -30c6 0 11.2 3.7 11.2 9.6-3.2-2.4-8.2-3.2-12.4-1.8-3.6 1.2-6.4 2.6-10.7 3.7z" fill="${c}"/>`;
}
function extras(l: Look) {
  let h = '';
  if (l.beard) h += `<path d="M-3 -11.5c2 4.6 7 6.6 12.4 3.4.8-.6 1.2-1.6 1-2.6-2.6 1.4-5.6 1.6-8.4.4z" fill="${l.hairColor}" opacity=".9"/>`;
  if (l.glasses === 'round') h += '<circle cx="6.4" cy="-17.6" r="3.6" fill="#ffffff40" stroke="#191f28" stroke-width="1.4"/><path d="M2.8 -18.4h-6" stroke="#191f28" stroke-width="1.2" stroke-linecap="round"/>';
  if (l.glasses === 'square') h += '<rect x="2.6" y="-20.6" width="7.6" height="5.8" rx="1.6" fill="#ffffff40" stroke="#191f28" stroke-width="1.4"/><path d="M2.6 -18.4h-6" stroke="#191f28" stroke-width="1.2" stroke-linecap="round"/>';
  if (l.headset) h += '<path d="M-10 -21a11 11 0 0 1 20-6" fill="none" stroke="#4e5968" stroke-width="2.2" stroke-linecap="round"/><circle cx="-2" cy="-17.4" r="3.8" fill="#4e5968"/><path d="M0 -14.6q4 5 9 4.4" fill="none" stroke="#4e5968" stroke-width="1.4" stroke-linecap="round"/><circle cx="9.4" cy="-10.2" r="1.4" fill="#191f28"/>';
  if (l.earring) h += '<circle cx="-2" cy="-12" r="1.3" fill="#ffd43b" stroke="#c99a1e" stroke-width=".5"/>';
  return h;
}
let uid = 0;
// Side view facing right. Hip at (30,60). The parts hang from joints that the frame loop turns.
function personMarkup([shirt, look]: [string, Look]) {
  const k = 'op' + (uid++), tone = SKIN[look.skin];
  const limb = (cls: string, len: number, w: number, fill: string, end = '') =>
    `<g class="${cls}"><rect x="${-w / 2}" y="0" width="${w}" height="${len + w / 2}" rx="${w / 2}" fill="${fill}"/>${end}</g>`;
  const foot = '<rect x="-4" y="14" width="14" height="6" rx="3" fill="#191f28"/>';
  return `<svg width="80" height="100" viewBox="-10 -6 80 100" overflow="visible" aria-hidden="true"><defs>
    <linearGradient id="${k}s" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${shirt}" stop-opacity=".82"/><stop offset="1" stop-color="${shirt}"/></linearGradient>
    <radialGradient id="${k}f" cx=".4" cy=".35" r=".75"><stop offset="0" stop-color="${tone[0]}"/><stop offset="1" stop-color="${tone[1]}"/></radialGradient></defs>
    <ellipse cx="30" cy="91" rx="16" ry="3" fill="#19264216"/>
    <g class="turn"><g class="chair"><rect x="8" y="44" width="9" height="34" rx="4.5" fill="#c9d3de"/><rect x="9" y="72" width="32" height="6" rx="3" fill="#b0bcc9"/><rect x="22" y="78" width="5" height="12" rx="2.5" fill="#c9d3de"/></g>
      <g class="body">
        <g class="leg back">${limb('thigh', 15, 9, '#3f4b5c', `<g class="knee">${limb('shin', 15, 8.5, '#3f4b5c', foot)}</g>`)}</g>
        <g class="arm back">${limb('upper', 11, 7, shirt, `<g class="elbow">${limb('fore', 10, 6.5, `url(#${k}f)`)}</g>`)}</g>
        <rect x="18" y="30" width="24" height="33" rx="11" fill="url(#${k}s)"/>
        <g class="leg front">${limb('thigh', 15, 9, '#4e5968', `<g class="knee">${limb('shin', 15, 8.5, '#4e5968', foot)}</g>`)}</g>
        <g transform="translate(30,31)"><g class="head">${hairBack(look)}
          <rect x="-4" y="-8" width="8" height="9" rx="3" fill="url(#${k}f)"/><circle cx="0" cy="-18" r="11.5" fill="url(#${k}f)"/>
          <ellipse cx="-1.6" cy="-17" rx="2.4" ry="3" fill="${tone[1]}"/>${hairTop(look)}
          <path d="M3.6 -21.6q2.6-1.2 5 0" stroke="${look.hairColor}" stroke-width="1.3" fill="none" stroke-linecap="round" opacity=".8"/>
          <ellipse class="eye" cx="6.2" cy="-17.5" rx="1.5" ry="1.6" fill="#2a211b"/>
          <path d="M5 -12.5c1.2.7 2.6.7 3.6 0" stroke="${tone[2]}" stroke-width="1.2" fill="none" stroke-linecap="round"/>${extras(look)}</g></g>
        <g class="arm front">${limb('upper', 11, 7, shirt, `<g class="elbow">${limb('fore', 10, 6.5, `url(#${k}f)`, '<g class="folder"><rect x="-2" y="2" width="16" height="20" rx="4"/><rect x="1.5" y="7" width="9" height="2.2" rx="1.1" fill="#fff"/><rect x="1.5" y="11" width="9" height="2.2" rx="1.1" fill="#fff"/><rect x="1.5" y="15" width="6" height="2.2" rx="1.1" fill="#fff"/></g>')}</g>`)}</g>
      </g></g>
    <g class="zz"><circle cx="46" cy="8" r="3" fill="#c9d3de"/><circle cx="52" cy="1" r="2" fill="#dfe6ee"/></g>
    <g class="ok"><circle cx="46" cy="10" r="8.5" fill="#12b886" stroke="#fff" stroke-width="2.5"/><path d="M42 10.2l2.8 2.8 4.8-5.4" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></g>
  </svg>`;
}

type Pose = {sit: number; type: number; think: number; carry: number; reach: number; doze: number; talk: number; mouse: number; write: number; board: number};
type Person = {id: string; el: HTMLDivElement; x: number; y: number; destX: number | null; destY: number; speed: number; face: number; faceTarget: number;
  phase: number; t: number; scale: number; scaleTarget: number; cur: Pose; tgt: Pose; blinkAt: number; mouseAt: number; mousing: boolean; busy: boolean; folder: string; ok: number;
  parts: {turn: Element; body: Element; chair: Element; head: Element; eye: Element; folder: Element; folderRect: Element; zz: Element; okMark: Element;
    legs: {hip: Element; knee: Element}[]; arms: {shoulder: Element; elbow: Element}[]}};
const ease = (cur: number, tgt: number, dt: number, rate: number) => cur + (tgt - cur) * (1 - Math.exp(-dt * rate));
const rot = (deg: number) => `rotate(${-deg})`;
// ROOM_H leaves a strip of wall under each room's sign, where the judgment board hangs clear of whatever stands below.
const STATION = 170, ROOM_H = 404, WALL = 64, GROW = 1.45, PITCH_X = 222, PITCH_Y = 200;
const sleep = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));
type Spot = {x: number; y: number};

function makePerson(layer: HTMLElement, id: string, look: [string, Look], at: Spot, face = 1): Person {
  const el = document.createElement('div');
  el.className = 'of-person';
  el.innerHTML = personMarkup(look);
  layer.appendChild(el);
  const q = (s: string) => el.querySelector(s)!;
  const zero = {sit: 1, type: 0, think: 0, carry: 0, reach: 0, doze: 0, talk: 0, mouse: 0, write: 0, board: 0};
  return {id, el, x: at.x, y: at.y, destX: null, destY: at.y, speed: 0, face, faceTarget: face, phase: Math.random() * 6, t: Math.random() * 10,
    scale: 1, scaleTarget: 1, cur: {...zero}, tgt: {...zero}, blinkAt: 2 + Math.random() * 3, mouseAt: 2 + Math.random() * 3, mousing: false, busy: false, folder: '#0b7a5e', ok: 0,
    parts: {turn: q('.turn'), body: q('.body'), chair: q('.chair'), head: q('.head'), eye: q('.eye'), folder: q('.folder'), folderRect: q('.folder rect'), zz: q('.zz'), okMark: q('.ok'),
      legs: ['.leg.front', '.leg.back'].map(s => ({hip: q(s), knee: q(s + ' .knee')})),
      arms: ['.arm.front', '.arm.back'].map(s => ({shoulder: q(s), elbow: q(s + ' .elbow')}))}};
}
// One frame of a person: pose values drift toward their targets, walking eases in and out in both directions,
// and every joint is turned from the blended values.
function pose(p: Person, dt: number) {
  const c = p.cur, g = p.tgt;
  (Object.keys(c) as (keyof Pose)[]).forEach(key => { c[key] = ease(c[key], g[key], dt, key === 'sit' ? 5 : 8); });
  p.t += dt;
  // while typing, now and then the hand goes to the mouse for a moment
  p.mouseAt -= dt;
  if (g.type > .5 && p.mouseAt < 0) { g.mouse = g.mouse > .5 ? 0 : 1; p.mouseAt = g.mouse ? .9 + Math.random() * .6 : 2.5 + Math.random() * 3; }
  if (g.type < .5) g.mouse = 0;
  if (p.destX !== null) {
    const dx = p.destX - p.x, dy = p.destY - p.y, gap = Math.hypot(dx, dy);
    p.speed = ease(p.speed, Math.min(130, gap * 3.2), dt, 5);
    if (gap > .01) { p.x += dx / gap * Math.min(gap, p.speed * dt); p.y += dy / gap * Math.min(gap, p.speed * dt); }
    if (gap < 1.5 && p.speed < 8) { p.x = p.destX; p.y = p.destY; p.destX = null; p.speed = 0; }
  } else p.speed = ease(p.speed, 0, dt, 8);
  p.scale = ease(p.scale, p.scaleTarget, dt, 6);
  const move = Math.min(1, Math.abs(p.speed) / 110);
  p.phase += dt * (4 + 6 * move) * move * 1.6;
  p.face = ease(p.face, p.faceTarget, dt, 14);
  const s = Math.sin(p.phase), co = Math.cos(p.phase), sit = c.sit, stand = 1 - sit;
  const swing = 24 * move * stand;
  const legs = [[s * swing, Math.max(0, -co) * 38 * move * stand], [-s * swing, Math.max(0, co) * 38 * move * stand]];
  p.parts.legs.forEach((L, n) => {
    L.hip.setAttribute('transform', `translate(30,60) ${rot(legs[n][0] + 88 * sit + (n ? 6 : 0) * sit)}`);
    L.knee.setAttribute('transform', `translate(0,15) ${rot(-legs[n][1] - 88 * sit)}`);
  });
  const keys = c.type * (1 - c.think), tap = (Math.sin(p.t * 23) * .6 + Math.sin(p.t * 14.3 + 1) * .4) * 7 * keys * (1 - c.mouse),
    tap2 = (Math.sin(p.t * 19 + 2) * .6 + Math.sin(p.t * 11.9) * .4) * 7 * keys;
  const armWalk = 20 * move * stand * (1 - c.carry);
  const talkWave = c.talk * (14 + 12 * Math.sin(p.t * 3.2));
  // front hand: keyboard, or reaching a little further to the mouse; back hand stays on the keyboard
  const fs = 76 * sit * (1 - c.think) * (1 - c.talk * .5) + 12 * c.mouse * sit + talkWave + tap * .35 - s * armWalk + 52 * c.carry + 30 * c.reach + 18 * c.think
    + Math.sin(p.t * 9) * 3 * c.write + (74 + Math.sin(p.t * 2.1) * 12 + Math.sin(p.t * 5.3) * 4) * c.board * (1 - c.carry);
  const fe = 10 * sit * (1 - c.think) - 10 * c.mouse * sit + tap + 46 * c.carry * (1 - c.reach) + 138 * c.think - 6 * c.reach + Math.sin(p.t * 5) * 2 * c.mouse
    + (Math.sin(p.t * 6.3) * 6 - 6) * c.write + 16 * c.board * (1 - c.carry);
  const [A, B] = p.parts.arms;
  A.shoulder.setAttribute('transform', `translate(${31 + 7 * c.mouse * sit},37) ${rot(fs)}`); A.elbow.setAttribute('transform', `translate(0,11) ${rot(fe)}`);
  B.shoulder.setAttribute('transform', `translate(28,37) ${rot(70 * sit - tap2 * .35 + s * armWalk + 40 * c.carry)}`);
  B.elbow.setAttribute('transform', `translate(0,11) ${rot(14 * sit + tap2 + 40 * c.carry)}`);
  const bob = -Math.abs(co) * 2.4 * move * stand;
  const lean = Math.max(-6, Math.min(6, (p.destX !== null ? 1 : -1) * Math.abs(p.speed) / 30)) * stand + 4 * c.type + 5 * c.mouse + 7 * c.write;
  p.parts.body.setAttribute('transform', `translate(0,${5 * sit + bob}) rotate(${lean} 30 60)`);
  const nod = Math.sin(p.t * 2.6) * 3 * c.type * (1 - c.think) - 9 * c.think + 12 * c.doze + Math.sin(p.t * 7.5) * 3.2 * c.talk + Math.sin(p.t * .9) * 1.5 - 4 * c.mouse + 9 * c.write - 5 * c.board;
  p.parts.head.setAttribute('transform', rot(nod));
  (p.parts.chair as SVGElement).style.opacity = String(Math.min(1, sit * 1.4));
  p.parts.chair.setAttribute('transform', `translate(${-10 * stand},0)`);
  p.blinkAt -= dt;
  p.parts.eye.setAttribute('ry', p.blinkAt < 0 ? '.3' : '1.6');
  if (p.blinkAt < -.12) p.blinkAt = 2.5 + Math.random() * 3.5;
  (p.parts.folder as SVGElement).style.opacity = String(c.carry);
  p.parts.folderRect.setAttribute('fill', p.folder);
  (p.parts.zz as SVGElement).style.opacity = String(c.doze);
  (p.parts.okMark as SVGElement).style.opacity = String(p.ok);
  p.parts.turn.setAttribute('transform', `translate(30,0) scale(${p.face},1) translate(-30,0)`);
  // y is the floor line under the feet; people further down the office are drawn in front
  p.el.style.transform = `translate(${p.x}px, ${p.y - 92}px) scale(${p.scale})`;
  p.el.style.zIndex = String(Math.round(p.y) * 2 + 1 + (p.scale > 1.05 ? 20000 : 0));
  const mousing = c.mouse > .6;
  if (mousing !== p.mousing) { p.mousing = mousing; p.el.parentElement?.parentElement?.querySelector(`[data-station="${p.id}"]`)?.toggleAttribute('data-mousing', mousing); }
}

// One line about a stored result: a screen draft says how many screens it has, other results show their opening words.
function summaryOf(text: string) {
  try { const draft = JSON.parse(text); if (Array.isArray(draft?.screens)) return `화면 ${draft.screens.length}개` + (draft.workspace_name ? ` · ${draft.workspace_name}` : ''); } catch { /* not a draft */ }
  return text.replace(/[#*`>|_-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) + '…';
}
type Station = {tile: WorkflowTile; stage: string; kind: 'desk' | 'note' | 'board' | 'table' | 'inbox' | 'cabinet'};
// Not everyone works at a computer: reviewing, approving and choosing are done with a pen in a notebook,
// analysing and comparing standing at a whiteboard.
const workKind = (id: string): 'desk' | 'note' | 'board' => ['r', 'approve', 'select'].includes(id) ? 'note' : ['1', '2'].includes(id) ? 'board' : 'desk';
function NoteDesk() {
  return <svg width="120" height="104" viewBox="0 0 120 104" overflow="visible" aria-hidden="true">
    <ellipse cx="62" cy="100" rx="60" ry="4" fill="#19264212" />
    <rect className="of-glow" x="30" y="14" width="64" height="40" rx="18" />
    {/* desk lamp */}
    <path d="M104 50 V22 L88 12" fill="none" stroke="#8b95a1" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M78 14 l14 -8 l5 9 l-14 8 z" fill="#4e5968" /><rect x="96" y="47" width="16" height="4" rx="2" fill="#8b95a1" />
    <path className="of-lamp" d="M80 20 L60 50 H96 L88 16 Z" />
    {/* open notebook, seen a little from above */}
    <path d="M30 50.5 L39 38 H85 L80 50.5 Z" fill="#fff" stroke="#c9d3de" strokeWidth="1.2" strokeLinejoin="round" />
    <path d="M57 50.5 L62 38" stroke="#c9d3de" strokeWidth="1.2" />
    <g className="of-ink"><path d="M38 47.5 H53" /><path d="M40 44.5 H55" /><path d="M42 41.5 H57" /><path d="M62 47.5 H76" /><path d="M64 44.5 H78" /><path d="M66 41.5 H80" /></g>
    <path d="M8 51 v-9 h11 v9 z" fill="#fff" stroke="#d5dde6" /><path d="M19 44 h3 v4 h-3" fill="none" stroke="#d5dde6" />
    <rect x="0" y="51" width="124" height="11" rx="5.5" className="of-top-plate" />
    <rect x="8" y="62" width="7" height="36" rx="3.5" fill="#c9d3de" /><rect x="108" y="62" width="7" height="36" rx="3.5" fill="#c9d3de" />
  </svg>;
}
function Board({scene}: {scene?: SceneKind}) {
  return <svg width="120" height="104" viewBox="0 0 120 104" overflow="visible" aria-hidden="true">
    <ellipse cx="84" cy="100" rx="44" ry="4" fill="#19264212" />
    <rect className="of-glow" x="40" y="-34" width="88" height="84" rx="18" />
    <path d="M56 46 L50 99 M112 46 L118 99" stroke="#c9d3de" strokeWidth="5" strokeLinecap="round" />
    <rect x="44" y="-30" width="80" height="80" rx="8" fill="#8b95a1" />
    <rect className="of-screen" x="48" y="-26" width="72" height="72" rx="5" />
    <g className="of-lines"><rect x="56" y="-16" width="16" height="13" rx="2" fill="#fff3bf" /><rect x="78" y="-12" width="16" height="13" rx="2" fill="#d3f9d8" />
      <rect x="62" y="6" width="16" height="13" rx="2" fill="#e5dbff" /><rect x="94" y="10" width="16" height="13" rx="2" fill="#dbe7ff" /><line x1="56" y1="32" x2="104" y2="32" /></g>
    {scene && <RunScene kind={scene} className="of-scene" x={50} y={-18} width={68} height={51} />}
    <rect x="52" y="48" width="64" height="4" rx="2" fill="#6b7684" /><rect x="60" y="45" width="10" height="3" rx="1.5" fill="#3182f6" /><rect x="74" y="45" width="10" height="3" rx="1.5" fill="#f04452" />
  </svg>;
}
// A desk seen from the side: a monitor showing the work, a real keyboard with keys and a mouse on a pad.
function Desk({scene}: {scene?: SceneKind}) {
  return <svg width="120" height="104" viewBox="0 0 120 104" overflow="visible" aria-hidden="true">
    <ellipse cx="62" cy="100" rx="60" ry="4" fill="#19264212" />
    <rect className="of-glow" x="40" y="-22" width="84" height="70" rx="18" />
    <rect x="44" y="-16" width="74" height="54" rx="9" fill="#191f28" />
    <rect className="of-screen" x="48" y="-12" width="66" height="46" rx="6" />
    <g className="of-lines"><line x1="55" y1="-2" x2="88" y2="-2" /><line x1="55" y1="7" x2="104" y2="7" /><line x1="55" y1="16" x2="80" y2="16" /></g>
    {scene && <RunScene kind={scene} className="of-scene" x={50} y={-10} width={62} height={42} />}
    <rect x="78" y="38" width="8" height="8" rx="2" fill="#8b95a1" /><rect x="70" y="44" width="24" height="4" rx="2" fill="#8b95a1" />
    {/* keyboard right under the hands: a slab seen a little from above, three rows of keys that light up as they are hit */}
    <path d="M55 50.6 L85 50.6 L82 43.4 L58 43.4 Z" fill="#4e5968" />
    <path d="M55 50.6 L85 50.6 L85 51.6 L55 51.6 Z" fill="#333d4b" />
    <g className="of-keys">{[0, 1, 2].map(row => Array.from({length: 8}, (_, n) =>
      <rect key={row + '-' + n} x={58.6 - row * .9 + n * (2.9 + row * .22)} y={44.2 + row * 2.1} width={2.1 + row * .2} height="1.4" rx=".4" />))}</g>
    {/* mouse on its pad, just past the keyboard */}
    <path d="M87 51 L103 51 L101 45.6 L89 45.6 Z" fill="#dfe6ee" />
    <g className="of-mouse"><path d="M91.5 49.8c0-3 1.6-4.6 3.8-4.6s3.8 1.6 3.8 4.6z" fill="#333d4b" />
      <path d="M95.3 45.4v2.2" stroke="#8b95a1" strokeWidth=".7" /><circle className="of-click" cx="93.6" cy="46.6" r="1" /></g>
    <rect x="6" y="45" width="20" height="5" rx="2" fill="#fff" stroke="#d5dde6" />
    <rect x="0" y="51" width="124" height="11" rx="5.5" className="of-top-plate" />
    <rect x="8" y="62" width="7" height="36" rx="3.5" fill="#c9d3de" /><rect x="108" y="62" width="7" height="36" rx="3.5" fill="#c9d3de" />
  </svg>;
}

export function OfficeView({projectId, tiles, links, definition, editable = false, onChange, selected, onSelect, previousRound, previousResults, previousTitle}: {
  projectId: string; tiles: WorkflowTile[]; links: WorkflowLink[]; selected: string; onSelect: (id: string) => void;
  // The workflow itself: with it the connections can be changed here just as on the canvas, through the same save.
  definition?: WorkflowDefinition; editable?: boolean; onChange?: (definition: WorkflowDefinition) => void;
  previousRound: number; previousResults: Record<string, string>; previousTitle: (stage: string) => string;
}) {
  const {columns, flow} = arrange(tiles.filter(tile => !isJudgeNode(tile.id)), links);
  const stations: Station[] = columns.flatMap(column => column.tiles.map(tile => ({tile, stage: column.name,
    kind: tile.id === 'interview' ? 'table' as const : tile.id === 'survey' ? 'inbox' as const : isPreviousRoundNode(tile.id) ? 'cabinet' as const : workKind(tile.id)})));
  const judges = tiles.filter(tile => isJudgeNode(tile.id));
  // Default places: rooms by stage, laid out like a floor plan in rows, stations side by side in each room.
  // x is the left edge of a workstation, y the floor line it stands on.
  const shape = columns.map(column => column.tiles.map(tile => tile.id).join()).join('|');
  const storageKey = 'ax-office-layout-4:' + projectId;
  const [moved, setMoved] = useState<Record<string, Spot>>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) return JSON.parse(saved);
      // An arrangement saved before the wall strip existed moves down with the floor, so it looks as the person left it.
      const earlier = JSON.parse(localStorage.getItem('ax-office-layout-3:' + projectId) ?? '{}') as Record<string, Spot>;
      return Object.fromEntries(Object.entries(earlier).map(([id, spot]) => [id, {x: spot.x, y: spot.y + WALL}]));
    } catch { return {}; }
  });
  // The office uses all the room the screen gives it. It is drawn at its own size and scaled: shrunk until everything
  // fits (down to half size, where a phone scrolls instead), grown on a big screen up to 1.6 times. Whatever is left
  // over on the sides or below becomes floor that stations can be moved onto, and the stage columns spread across it.
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({w: 1200, h: 700});
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const fit = () => setView(current => { const next = {w: element.clientWidth - 2, h: window.innerHeight - 150}; return next.w === current.w && next.h === current.h ? current : next; });
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(element); window.addEventListener('resize', fit);
    return () => { watch.disconnect(); window.removeEventListener('resize', fit); };
  }, []);
  const place = (pitch: number) => {
    const at: Record<string, Spot> = {};
    // One column per stage, left to right in the order of the work, stations stacked top to bottom: the canvas's reading order.
    columns.forEach((column, index) => column.tiles.forEach((tile, n) => { at[tile.id] = {x: 64 + index * pitch, y: ROOM_H - 78 + n * PITCH_Y}; }));
    return at;
  };
  const tight = useMemo(() => place(PITCH_X), [shape]);
  const needs = stations.map(station => moved[station.tile.id] ?? tight[station.tile.id] ?? {x: 30, y: ROOM_H - 50});
  const minWidth = Math.max(600, ...needs.map(spot => spot.x + STATION + 20)), minHeight = Math.max(ROOM_H + 60, ...needs.map(spot => spot.y + 76));
  const scale = Math.max(.5, Math.min(1.6, view.w / minWidth, view.h / minHeight));
  const width = Math.max(minWidth, view.w / scale), height = Math.max(minHeight, scale > .5 ? view.h / scale : 0);
  const pitch = columns.length > 1 ? Math.max(PITCH_X, Math.floor((width - 64 - 190) / (columns.length - 1))) : PITCH_X;
  const defaults = useMemo(() => place(pitch), [shape, pitch]);
  const posOf = (id: string): Spot => moved[id] ?? defaults[id] ?? {x: 30, y: ROOM_H - 50};
  const pos = useRef(posOf); pos.current = posOf;
  const save = (next: Record<string, Spot>) => { setMoved(next); try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* only a convenience */ } };
  // A room wraps the stations of its stage wherever they have been moved.
  const rooms = columns.map((column, order) => {
    const own = column.tiles.filter(tile => !isJudgeNode(tile.id)).map(tile => posOf(tile.id));
    const state = column.tiles.some(tile => ['running', 'approval', 'failed'].includes(tile.tone)) ? 'now'
      : column.tiles.filter(tile => !['survey', 'interview'].includes(tile.id) && !isPreviousRoundNode(tile.id)).every(tile => tile.tone === 'done') ? 'done' : 'idle';
    return {name: column.name, order, state, ids: column.tiles.filter(tile => !isJudgeNode(tile.id)).map(tile => tile.id), left: Math.min(...own.map(spot => spot.x)) - 44, right: Math.max(...own.map(spot => spot.x)) + 158,
      top: Math.min(...own.map(spot => spot.y)) - ROOM_H + 90, bottom: Math.max(...own.map(spot => spot.y)) + 60};
  }).filter(room => Number.isFinite(room.left));
  const runningIds = new Set(tiles.filter(tile => tile.tone === 'running').map(tile => tile.id));
  const grow = (id: string) => (runningIds.has(id) ? (runningIds.size > 1 ? 1.25 : GROW) : 1);
  // Where a person sits: beside the desk, scaled with it when the desk grows.
  const seat = (id: string): Spot => {
    const base = id === 'interview:client' ? posOf('interview') : posOf(id), k = grow(id === 'interview:client' ? 'interview' : id);
    const offset = id === 'interview' ? -28 : id === 'interview:client' ? 58 : workKind(id) === 'board' ? 2 : workKind(id) === 'desk' ? 23 : 14;
    return {x: base.x + 60 + (offset + 30 - 60) * k - 30, y: base.y};
  };

  const layer = useRef<HTMLDivElement>(null);
  const people = useRef(new Map<string, Person>());
  const tilesNow = useRef(tiles); tilesNow.current = tiles;
  const seatRef = useRef(seat); seatRef.current = seat;
  const growRef = useRef(grow); growRef.current = grow;
  const key = stations.filter(station => station.kind !== 'cabinet' && station.kind !== 'inbox').map(station => station.tile.id).join();
  useEffect(() => {
    const host = layer.current;
    if (!host) return;
    host.innerHTML = '';
    const map = new Map<string, Person>();
    let extra = 0;
    key.split(',').filter(Boolean).forEach(id => {
      const look = LOOKS[id] ?? EXTRA[extra++ % EXTRA.length];
      map.set(id, makePerson(host, id, look, seatRef.current(id)));
      if (id === 'interview') map.set('interview:client', makePerson(host, 'interview:client', CLIENT, seatRef.current('interview:client'), -1));
    });
    people.current = map;
  }, [key]);
  const [reduceMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    let last = performance.now(), frame = 0;
    const loop = (now: number) => {
      const dt = reduceMotion ? 1 : Math.min(.05, (now - last) / 1000); last = now;
      people.current.forEach(p => {
        const own = p.id === 'interview:client' ? 'interview' : p.id;
        const tile = tilesNow.current.find(item => item.id === own);
        if (tile && !p.busy) {
          const talker = p.id === 'interview' || p.id === 'interview:client';
          const work = workKind(p.id), on = tile.tone === 'running' && !talker;
          p.tgt.type = on && work === 'desk' ? 1 : 0;
          p.tgt.write = on && work === 'note' ? 1 : 0;
          p.tgt.board = on && work === 'board' ? 1 : 0;
          p.tgt.sit = work === 'board' && !talker ? 0 : 1;
          p.tgt.doze = tile.tone === 'idle' && !talker && work !== 'board' && !['select', 'approve', 'rollout'].includes(p.id) ? 1 : 0;
          p.ok = tile.tone === 'done' && p.id !== 'interview:client' ? 1 : 0;
          p.scaleTarget = growRef.current(own);
          // seated people follow their desk when it is dragged or grows
          if (p.destX === null) { const at = seatRef.current(p.id); p.x = ease(p.x, at.x, dt, 12); p.y = ease(p.y, at.y, dt, 12); }
        }
        pose(p, dt);
      });
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [reduceMotion]);
  // A node that has just finished: its person carries the result to the next station and comes back.
  const lastTone = useRef(new Map<string, string>());
  useEffect(() => {
    tiles.forEach(tile => {
      const before = lastTone.current.get(tile.id);
      lastTone.current.set(tile.id, tile.tone);
      if (before !== 'running' || tile.tone !== 'done') return;
      setSent(current => [...current, tile.id]);
      window.setTimeout(() => setSent(current => current.filter(id => id !== tile.id)), 5000);
      const next = flow.find(link => link.source === tile.id && stations.some(station => station.tile.id === link.target && ['desk', 'note', 'board'].includes(station.kind)))?.target;
      const a = people.current.get(tile.id), b = next ? people.current.get(next) : undefined;
      if (!a || !b || a.busy || reduceMotion) return;
      const walkTo = async (spot: Spot) => {
        a.faceTarget = spot.x < a.x ? -1 : 1; await sleep(180); a.destX = spot.x; a.destY = spot.y;
        while (a.destX !== null) await sleep(60);
      };
      void (async () => {
        a.busy = true; a.ok = 1; a.scaleTarget = 1;
        a.tgt = {...a.tgt, type: 0, write: 0, board: 0, doze: 0, think: 0, mouse: 0, sit: 0}; await sleep(650);
        a.folder = '#0b7a5e'; a.tgt.carry = 1;
        const there = seatRef.current(next!);
        await walkTo({x: there.x - 58, y: there.y});
        b.faceTarget = -1; a.tgt.reach = 1; await sleep(500);
        a.tgt.carry = 0; a.tgt.reach = 0; await sleep(400); b.faceTarget = 1;
        await walkTo(seatRef.current(tile.id));
        a.faceTarget = 1; await sleep(200); a.busy = false;
      })();
    });
  }, [tiles]);
  // The office scrolls so a person who starts working is in view.
  const scaleNow = useRef(scale); scaleNow.current = scale;
  useEffect(() => { scroller.current?.scrollIntoView({block: 'start', behavior: 'auto'}); }, []);
  // Connections: which station's result goes into which. The station under the pointer or the keyboard, or else the
  // selected one, shows where its material comes from and where its result goes.
  const [showLines, setShowLines] = useState(() => { try { return localStorage.getItem('ax-office-lines') !== 'off'; } catch { return true; } });
  const [pointed, setPointed] = useState('');
  // Who the lines are shown for: the station under the pointer or the keyboard, else the one that is working, else the selected one.
  const focusId = pointed || [...runningIds][0] || (stations.some(station => station.tile.id === selected) ? selected : '');
  const titleOf = (id: string) => tiles.find(tile => tile.id === id)?.title ?? id;
  const isStation = (id: string) => stations.some(station => station.tile.id === id);
  const wires = flow.filter(link => link.source !== link.target && isStation(link.source) && isStation(link.target));
  const sources = wires.filter(link => link.target === focusId).map(link => link.source), targets = wires.filter(link => link.source === focusId).map(link => link.target);
  // A line leaves the right side of a station and enters the left side of the next, with a short straight run at both
  // ends so the arrowhead always points straight in. A station that has grown pushes its ends out with it.
  const wirePath = (source: string, target: string) => {
    const from = posOf(source), to = posOf(target), a = {x: from.x + 60, y: from.y - 34}, b = {x: to.x + 60, y: to.y - 34};
    const out = 66 * grow(source), into = 74 * grow(target), lead = 14;
    if (Math.abs(b.x - a.x) < 90) {
      const up = b.y < a.y ? -1 : 1, x1 = a.x + out, x2 = b.x + into, far = Math.max(x1, x2) + 46;
      return `M${x1} ${a.y} L${x1 + lead} ${a.y} C${far} ${a.y + up * 10} ${far} ${b.y - up * 10} ${x2 + lead} ${b.y} L${x2} ${b.y}`;
    }
    const side = b.x > a.x ? 1 : -1, start = a.x + side * out, end = b.x - side * into, bend = Math.max(36, Math.abs(end - start) / 2 - lead);
    return `M${start} ${a.y} L${start + side * lead} ${a.y} C${start + side * (lead + bend)} ${a.y} ${end - side * (lead + bend)} ${b.y} ${end - side * lead} ${b.y} L${end} ${b.y}`;
  };
  const wireMiddle = (source: string, target: string): Spot => { const a = posOf(source), b = posOf(target); return {x: (a.x + b.x) / 2 + 60, y: (a.y + b.y) / 2 - 34}; };
  // Changing connections, as on the canvas and through the same save: a line a person drew can be picked and removed,
  // and a new one is drawn from a station's "+" to another station. The dashed interview flow is fixed.
  const canEdit = Boolean(definition && onChange && editable);
  const isFixed = (link: {source: string; target: string}) => interviewGuideLinks.some(([from, to]) => from === link.source && to === link.target)
    || !definition?.links.some(item => item.source === link.source && item.target === link.target);
  const [pickedWire, setPickedWire] = useState('');
  const [joinFrom, setJoinFrom] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(''), 3500); return () => window.clearTimeout(timer); }, [notice]);
  const picked = wires.find(link => link.source + '>' + link.target === pickedWire);
  const joinProblem = (target: string) => !definition || !joinFrom ? '' : target === joinFrom ? '같은 자리에는 이을 수 없습니다.'
    : definition.links.some(link => link.source === joinFrom && link.target === target) || wires.some(link => link.source === joinFrom && link.target === target) ? '이미 이어져 있습니다.'
    : !canConnect(definition, joinFrom, target) ? '이 방향으로는 이을 수 없습니다. 결과가 되돌아와 돌게 되거나, 입력을 받지 않는 자리입니다.' : '';
  function join(target: string) {
    const problem = joinProblem(target);
    if (problem) { setNotice(problem); return; }
    onChange?.({...definition!, links: [...definition!.links, {source: joinFrom, target}]});
    setNotice(`${titleOf(joinFrom)} → ${titleOf(target)} 연결을 만들었습니다.`);
    setJoinFrom('');
  }
  function removeWire() {
    if (!picked || !definition || !canEdit || isFixed(picked)) return;
    const id = picked.source + '-' + picked.target;
    onChange?.({...definition, links: definition.links.filter(link => link.source + '-' + link.target !== id),
      ...(definition.stage_handles?.[id] ? {stage_handles: Object.fromEntries(Object.entries(definition.stage_handles).filter(([key]) => key !== id))} : {}),
      ...(definition.stage_bends?.[id] ? {stage_bends: Object.fromEntries(Object.entries(definition.stage_bends).filter(([key]) => key !== id))} : {})});
    setNotice(`${titleOf(picked.source)} → ${titleOf(picked.target)} 연결을 지웠습니다.`);
    setPickedWire('');
  }
  // Results that have just been handed on travel along the outgoing lines for a few seconds.
  const [sent, setSent] = useState<string[]>([]);
  const runningKey = [...runningIds].join();
  useEffect(() => {
    const element = scroller.current, first = runningKey.split(',')[0];
    if (!element || !first) return;
    const at = pos.current(first);
    element.scrollTo({left: Math.max(0, (at.x + 60) * scaleNow.current - element.clientWidth / 2), top: Math.max(0, (at.y - 100) * scaleNow.current - element.clientHeight / 2),
      behavior: reduceMotion ? 'auto' : 'smooth'});
  }, [runningKey]);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!runningKey) return;
    const timer = window.setInterval(() => setTick(count => count + 1), 4000);
    return () => window.clearInterval(timer);
  }, [runningKey]);
  const lineFor = (id: string) => { const kind = sceneKind(id); const lines = kind ? sceneLines[kind] : []; return lines[Math.floor(Date.now() / 4000) % Math.max(1, lines.length)]; };

  // Moving a workstation anywhere in the office: drag it, or focus it and use the arrow keys (Shift for bigger steps).
  const drag = useRef<{id: string; start: Spot; from: Spot; moved: boolean} | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const archiveButton = useRef<HTMLButtonElement | null>(null);
  // a station stays on the floor: anywhere in the office, but not past its edges
  const clamp = (spot: Spot): Spot => ({x: Math.min(Math.max(54, Math.round(spot.x)), Math.round(width) - 170), y: Math.min(Math.max(ROOM_H - 70, Math.round(spot.y)), Math.round(height) - 76)});
  const handlers = (id: string, open: () => void) => ({
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = {id, start: {x: event.clientX, y: event.clientY}, from: posOf(id), moved: false};
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || d.id !== id) return;
      const dx = (event.clientX - d.start.x) / scale, dy = (event.clientY - d.start.y) / scale;
      if (!d.moved && Math.hypot(dx, dy) < 5) return;
      d.moved = true;
      setMoved(current => ({...current, [id]: clamp({x: d.from.x + dx, y: d.from.y + dy})}));
    },
    onPointerUp: () => {
      const d = drag.current;
      drag.current = null;
      if (!d || d.id !== id) return;
      if (d.moved) save({...moved, [id]: posOf(id)});
      else if (joinFrom) join(id);
      else { setPickedWire(''); open(); }
    },
    onKeyDown: (event: React.KeyboardEvent) => {
      const step = event.shiftKey ? 60 : 20;
      const delta = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]}[event.key];
      if (!delta) return;
      event.preventDefault();
      const at = posOf(id);
      save({...moved, [id]: clamp({x: at.x + delta[0], y: at.y + delta[1]})});
    },
    onClick: (event: React.MouseEvent) => { if (event.detail === 0) open(); },
  });
  // A judgment board can be moved too. Its place is kept as a distance from its room's corner, so it follows the room
  // when the room is dragged or the columns spread on a wider screen.
  const boardRoom = (id: string) => rooms.find(item => item.ids.includes(id === 'judge1' ? 'survey' : '1'));
  const boardAt = (id: string): Spot => {
    const room = boardRoom(id), offset = moved[id] ?? {x: 28, y: 50};
    if (!room) { const from = posOf(id === 'judge1' ? 'survey' : '1'); return {x: from.x + 10, y: from.y - 215}; }
    return {x: Math.min(Math.max(0, room.left + offset.x), Math.round(width) - 136), y: Math.min(Math.max(0, room.top + offset.y), Math.round(height) - 92)};
  };
  const boardDrag = useRef<{id: string; start: Spot; from: Spot; moved: boolean} | null>(null);
  const placeBoard = (id: string, at: Spot) => { const room = boardRoom(id); return room ? {x: Math.round(at.x - room.left), y: Math.round(at.y - room.top)} : undefined; };
  const boardHandlers = (id: string) => ({
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      boardDrag.current = {id, start: {x: event.clientX, y: event.clientY}, from: boardAt(id), moved: false};
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const d = boardDrag.current;
      if (!d || d.id !== id) return;
      const dx = (event.clientX - d.start.x) / scale, dy = (event.clientY - d.start.y) / scale;
      if (!d.moved && Math.hypot(dx, dy) < 5) return;
      d.moved = true;
      const next = placeBoard(id, {x: d.from.x + dx, y: d.from.y + dy});
      if (next) setMoved(current => ({...current, [id]: next}));
    },
    onPointerUp: () => {
      const d = boardDrag.current;
      boardDrag.current = null;
      if (!d || d.id !== id) return;
      if (d.moved) { const next = placeBoard(id, boardAt(id)); if (next) save({...moved, [id]: next}); }
      else onSelect(id);
    },
    onPointerCancel: () => { boardDrag.current = null; },
    onKeyDown: (event: React.KeyboardEvent) => {
      const step = event.shiftKey ? 60 : 20;
      const delta = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]}[event.key];
      if (!delta) return;
      event.preventDefault();
      const at = boardAt(id), next = placeBoard(id, {x: at.x + delta[0], y: at.y + delta[1]});
      if (next) save({...moved, [id]: next});
    },
    // A click made with the keyboard (Enter, Space) opens the judgment; a pointer click is handled on release above.
    onClick: (event: React.MouseEvent) => { if (event.detail === 0) onSelect(id); },
  });
  // A whole stage moves with everyone in it: drag the room (or its sign), or focus the sign and use the arrow keys.
  const roomDrag = useRef<{name: string; start: Spot; from: Record<string, Spot>; moved: boolean} | null>(null);
  const shift = (from: Record<string, Spot>, dx: number, dy: number) => {
    // the room stops at the office's edge as one piece, so the stations keep their places inside it
    const xs = Object.values(from).map(spot => spot.x), ys = Object.values(from).map(spot => spot.y);
    const mx = Math.min(Math.max(dx, 54 - Math.min(...xs)), width - 170 - Math.max(...xs)), my = Math.min(Math.max(dy, ROOM_H - 70 - Math.min(...ys)), height - 76 - Math.max(...ys));
    return Object.fromEntries(Object.entries(from).map(([id, spot]) => [id, {x: Math.round(spot.x + mx), y: Math.round(spot.y + my)}]));
  };
  const roomHandlers = (room: {name: string; ids: string[]}) => ({
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      roomDrag.current = {name: room.name, start: {x: event.clientX, y: event.clientY}, from: Object.fromEntries(room.ids.map(id => [id, posOf(id)])), moved: false};
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      const d = roomDrag.current;
      if (!d || d.name !== room.name) return;
      const dx = (event.clientX - d.start.x) / scale, dy = (event.clientY - d.start.y) / scale;
      if (!d.moved && Math.hypot(dx, dy) < 5) return;
      d.moved = true;
      setMoved(current => ({...current, ...shift(d.from, dx, dy)}));
    },
    onPointerUp: () => {
      const d = roomDrag.current;
      roomDrag.current = null;
      if (d?.moved) save({...moved, ...Object.fromEntries(room.ids.map(id => [id, posOf(id)]))});
    },
    onPointerCancel: () => { roomDrag.current = null; },
  });
  const roomKeys = (room: {ids: string[]}) => (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? 60 : 20;
    const delta = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]}[event.key];
    if (!delta) return;
    event.preventDefault();
    save({...moved, ...shift(Object.fromEntries(room.ids.map(id => [id, posOf(id)])), delta[0], delta[1])});
  };
  const previousItems = Object.entries(previousResults).filter(([, text]) => text);

  return <div className="of-wrap" onKeyDown={event => { if (event.key === 'Escape' && (joinFrom || pickedWire)) { event.stopPropagation(); setJoinFrom(''); setPickedWire(''); } }}>
    <div className="of-top"><b>AI 사무실</b><span>노드마다 한 명이 자기 자리에서 일합니다. 한 명씩, 또는 방을 통째로 끌어서 옮길 수 있고(화살표 키도 됩니다), 자리를 누르면 그 노드의 설정이 열립니다. 선을 누르면 지울 수 있고, 자리의 +를 누르면 새로 잇습니다.</span>
      <button type="button" className="of-lines-toggle" aria-pressed={showLines} onClick={() => { const next = !showLines; setShowLines(next); try { localStorage.setItem('ax-office-lines', next ? 'on' : 'off'); } catch { /* only a convenience */ } }}>연결선 {showLines ? '숨기기' : '보기'}</button>
      {Object.keys(moved).length > 0 && <button type="button" onClick={() => save({})}>처음 배치로</button>}</div>
    <div ref={scroller} className="of-scroll">
      <div className="of-fit" style={{width: width * scale, height: height * scale}}>
      <div className="of-office" style={{width, height, transform: `scale(${scale})`}}>
        {rooms.map(room => <div key={room.name} className="of-room" data-state={room.state} data-even={room.order % 2 === 0 || undefined}
          style={{left: room.left, top: room.top, width: room.right - room.left, height: room.bottom - room.top}} {...roomHandlers(room)}>
          <div className="of-sign" role="button" tabIndex={0} aria-label={`${room.name} 단계 방. 화살표 키로 방을 통째로 옮기기`} onKeyDown={roomKeys(room)}><i aria-hidden="true">{room.state === 'done' ? '✓' : room.order + 1}</i><b>{room.name}</b>
            <small>{room.state === 'done' ? '완료' : room.state === 'now' ? '진행 중' : '대기'}</small></div>
        </div>)}
        {showLines && <svg className="of-wires" width={width} height={height} data-focus={focusId ? '' : undefined}>
          <defs>{['idle', 'in', 'out', 'picked'].map(role => <marker key={role} id={'of-arrow-' + role} viewBox="0 0 12 12" refX="10.5" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto">
            <path d="M1.5 1.5 L10.5 6 L1.5 10.5 Z" className={'of-arrow-' + role} /></marker>)}</defs>
          {wires.map(link => {
            const id = link.source + '>' + link.target, d = wirePath(link.source, link.target);
            const role = id === pickedWire ? 'picked' : link.target === focusId ? 'in' : link.source === focusId ? 'out' : 'idle';
            const flowing = runningIds.has(link.target) || sent.includes(link.source);
            return <g key={id}>
              <path d={d} data-role={role} data-fixed={isFixed(link) || undefined} data-live={flowing || undefined} markerEnd={`url(#of-arrow-${role})`} />
              {/* the material itself: sheets of paper riding the line into the station that is working, or out of one that has just finished */}
              {flowing && !reduceMotion && [0, 1, 2].map(n => <g key={n} className="of-sheet" data-out={sent.includes(link.source) || undefined}>
                <rect x="-6" y="-8" width="12" height="15" rx="2" /><path d="M-3 -4 H3 M-3 -1 H3 M-3 2 H1" />
                <animateMotion dur="2.1s" begin={`${n * .7}s`} repeatCount="indefinite" path={d} /></g>)}
              <path className="of-wire-hit" d={d} tabIndex={0} role="button" aria-label={`${titleOf(link.source)}에서 ${titleOf(link.target)}(으)로 가는 연결${isFixed(link) ? ', 고정된 흐름' : ''}`}
                aria-pressed={id === pickedWire} onClick={() => setPickedWire(current => current === id ? '' : id)}
                onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setPickedWire(current => current === id ? '' : id); }
                  if ((event.key === 'Delete' || event.key === 'Backspace') && id === pickedWire) { event.preventDefault(); removeWire(); } }} />
            </g>;
          })}
        </svg>}
        {showLines && picked && (() => { const at = wireMiddle(picked.source, picked.target); return <div className="of-wire-menu" style={{left: at.x, top: at.y, zIndex: 30000}}>
          <span>{titleOf(picked.source)} → {titleOf(picked.target)}</span>
          {isFixed(picked) ? <em>고정된 흐름이라 지울 수 없습니다</em> : canEdit ? <button type="button" onClick={removeWire}>연결 지우기</button> : <em>지금은 바꿀 수 없습니다</em>}
          <button type="button" onClick={() => setPickedWire('')}>닫기</button>
        </div>; })()}
        {judges.map(judge => {
          // The score hangs on the wall of its stage, under the room's sign, until a person moves it somewhere else.
          const at = boardAt(judge.id);
          return <button key={judge.id} type="button" className="of-plaque" data-state={judge.tone} style={{left: at.x, top: at.y}}
            {...boardHandlers(judge.id)} aria-label={`${judge.title} ${judge.status}. 누르면 열리고, 끌거나 화살표 키로 옮깁니다`}>
            {/* A notice board on the office wall: hung from a nail, with the score sheet pinned on it. */}
            <svg className="of-plaque-hang" viewBox="0 0 120 14" aria-hidden="true"><path d="M22 14 60 3 98 14" /><circle cx="60" cy="3" r="2.6" /></svg>
            <span className="of-plaque-sheet">
              <i aria-hidden="true" />
              <small>{judge.title}</small><b>{judge.status}</b>
              {(() => { const [got, full] = (judge.status.match(/\d+/g) ?? []).map(Number);
                return full ? <u aria-hidden="true"><em style={{width: `${Math.min(100, got / full * 100)}%`}} /></u> : null; })()}
            </span></button>;
        })}
        {stations.map(({tile, kind}) => {
          const state = tile.tone;
          const scene = sceneKind(tile.id);
          const at = posOf(tile.id);
          const open = kind === 'cabinet' ? () => setArchiveOpen(true) : () => onSelect(tile.id);
          return <div key={tile.id} className="of-station" data-kind={kind} data-state={state} data-station={tile.id}
            data-join={joinFrom ? (joinFrom === tile.id ? 'from' : joinProblem(tile.id) ? 'no' : 'ok') : undefined}
            data-rel={focusId === tile.id ? 'self' : sources.includes(tile.id) ? 'in' : targets.includes(tile.id) ? 'out' : focusId ? 'none' : undefined}
            onMouseEnter={() => setPointed(tile.id)} onMouseLeave={() => setPointed('')} onFocus={() => setPointed(tile.id)} onBlur={() => setPointed('')}
            style={{left: at.x, top: at.y - 104, zIndex: Math.round(at.y) * 2 + (state === 'running' ? 20000 : 0), transform: `scale(${grow(tile.id)})`}}>
            <button type="button" className="of-hit" aria-current={selected === tile.id ? 'true' : undefined}
              aria-label={`${tile.title} · ${tile.status}. 화살표 키로 자리 옮기기`} aria-describedby={focusId === tile.id ? 'of-flow' : undefined} ref={kind === 'cabinet' ? archiveButton : undefined} {...handlers(tile.id, open)}>
              {kind === 'desk' && <Desk scene={scene} />}
              {kind === 'note' && <NoteDesk />}
              {kind === 'board' && <Board scene={scene} />}
              {kind === 'table' && <svg width="120" height="104" viewBox="0 0 120 104" overflow="visible" aria-hidden="true">
                <ellipse cx="60" cy="100" rx="46" ry="4" fill="#19264212" />
                <rect x="56" y="58" width="8" height="40" rx="4" fill="#c9d3de" /><rect x="40" y="94" width="40" height="6" rx="3" fill="#c9d3de" />
                <ellipse cx="60" cy="56" rx="40" ry="8" className="of-top-plate" />
                <rect x="48" y="40" width="24" height="13" rx="4" fill="#191f28" /><circle className="of-rec" cx="54" cy="46.5" r="2.4" />
                <rect x="26" y="49" width="14" height="4" rx="2" fill="#dbe7ff" /><rect x="80" y="49" width="12" height="4" rx="2" fill="#fff3bf" />
              </svg>}
              {kind === 'inbox' && <svg width="120" height="104" viewBox="0 0 120 104" overflow="visible" aria-hidden="true">
                <ellipse cx="60" cy="100" rx="40" ry="4" fill="#19264212" />
                <rect x="30" y="34" width="60" height="64" rx="12" fill="#e6f7f1" stroke="#12b886" strokeWidth="2" />
                <rect x="40" y="44" width="40" height="8" rx="4" fill="#12b886" />
                <rect x="40" y="58" width="40" height="30" rx="6" fill="#fff" />
                <path d="M46 66h28M46 73h22M46 80h26" stroke="#c9d3de" strokeWidth="3" strokeLinecap="round" />
              </svg>}
              {kind === 'cabinet' && <span className="of-cabinet" data-open={archiveOpen || undefined}><span className="of-drawer" /><span className="of-drawer" /><span className="of-drawer" /></span>}
              <span className="of-name"><b>{tile.title}</b><small>{kind === 'cabinet' ? '눌러서 열기' : (ROLE[tile.id] ?? '에이전트') + ' · ' + tile.status}</small></span>
            </button>
            {canEdit && showLines && kind !== 'cabinet' && <button type="button" className="of-join" aria-pressed={joinFrom === tile.id}
              aria-label={`${tile.title}의 결과를 다른 자리로 잇기`} title="결과를 다른 자리로 잇기" onClick={() => { setPickedWire(''); setNotice(''); setJoinFrom(current => current === tile.id ? '' : tile.id); }}>+</button>}
            {state === 'running' && <span className="of-bubble">{lineFor(tile.id) ?? '일하는 중'}</span>}
          </div>;
        })}
        <div ref={layer} className="of-people" aria-hidden="true" />
      </div>
      </div>
    </div>
    <p id="of-flow" className="of-flow" aria-live="polite" data-tone={joinFrom ? 'join' : notice ? 'note' : undefined}>{joinFrom
      ? <><b>{titleOf(joinFrom)}</b><span>의 결과를 받을 자리를 누르세요.{notice && ' ' + notice}</span><button type="button" onClick={() => setJoinFrom('')}>취소 (Esc)</button></>
      : notice ? <span>{notice}</span> : focusId
      ? <><b>{titleOf(focusId)}</b><span className="of-flow-in">받는 자료 <em>{sources.length ? sources.map(titleOf).join(', ') : '없음'}</em></span>
        <span className="of-flow-out">결과를 넘기는 곳 <em>{targets.length ? targets.map(titleOf).join(', ') : '없음'}</em></span></>
      : <span>자리에 마우스를 올리거나 누르면, 어디서 자료를 받고 어디로 결과를 넘기는지 보입니다.</span>}</p>
    {archiveOpen && <div className="of-shade" role="dialog" aria-modal="true" aria-labelledby="of-archive-title"
      onClick={event => { if (event.target === event.currentTarget) setArchiveOpen(false); }}
      onKeyDown={event => { if (event.key === 'Escape') { setArchiveOpen(false); archiveButton.current?.focus(); } }}>
      <div className="of-panel">
        <header><div><h2 id="of-archive-title">{previousRound}차 자료 보관함</h2><p>지난 회차에서 만든 결과입니다. 이번 회차 분석에 함께 쓰입니다.</p></div>
          <button type="button" autoFocus onClick={() => { setArchiveOpen(false); archiveButton.current?.focus(); }}>닫기</button></header>
        {previousItems.length ? <ul>{previousItems.map(([stage, text]) => <li key={stage}>
          <span><b>{previousRound}차 {previousTitle(stage)}</b><small>{summaryOf(text)}</small></span>
          <button type="button" onClick={() => { setArchiveOpen(false); onSelect('prev'); }}>열기</button></li>)}</ul>
          : <p className="of-empty">보관된 결과가 없습니다.</p>}
      </div>
    </div>}
  </div>;
}

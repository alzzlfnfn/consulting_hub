// Small line drawings that show, while a node runs, the kind of work it does: a pen writing in a notebook for the plan,
// a magnifier for the analysis, and so on. They only move; nothing here knows how far the AI has actually got.
import type {ReactElement} from 'react';

export type SceneKind = 'question' | 'record' | 'analyze' | 'compare' | 'plan' | 'review' | 'tasks' | 'screen' | 'work';

const kinds: Record<string, SceneKind> = {
  '0': 'question', '5': 'record', '1': 'analyze', '2': 'compare', '3': 'plan', r: 'review', '4': 'tasks', p: 'screen',
};
// Nodes a person works through (approval, choosing the request) and material a person brings in have no scene.
const peopleOrMaterial = new Set(['survey', 'interview', 'approve', 'select', 'rollout', 'judge1', 'judge2']);
export function sceneKind(id: string): SceneKind | undefined {
  if (peopleOrMaterial.has(id) || id.startsWith('prev')) return undefined;
  return kinds[id] ?? 'work';
}

// What the card says, one line after another as time passes. It stays on the last line until the run ends,
// since writing the result is what takes longest.
export const sceneLines: Record<SceneKind, string[]> = {
  question: ['설문 답을 읽고 있어요', '물어볼 것을 고르고 있어요', '질문지를 쓰고 있어요'],
  record: ['질문지와 녹음 텍스트를 맞춰 보고 있어요', '질문별 답을 찾고 있어요', '답변 기록을 쓰고 있어요'],
  analyze: ['인터뷰 내용을 읽고 있어요', '문제와 요구를 묶고 있어요', '분석 결과를 쓰고 있어요'],
  compare: ['인터뷰 분석을 읽고 있어요', '방법을 서로 견주고 있어요', '비교 결과를 쓰고 있어요'],
  plan: ['앞 결과를 읽고 있어요', '요구사항을 정리하고 있어요', '기획서를 쓰고 있어요'],
  review: ['기획서를 읽고 있어요', '근거와 범위를 맞춰 보고 있어요', '검토 의견을 쓰고 있어요'],
  tasks: ['승인된 기획서를 읽고 있어요', '요구를 작은 작업으로 나누고 있어요', '작업 목록을 쓰고 있어요'],
  screen: ['기획서를 읽고 있어요', '화면 구성을 정하고 있어요', '화면 시안을 그리고 있어요'],
  work: ['입력 자료를 읽고 있어요', '결과를 만들고 있어요'],
};

const paper = (x: number, y: number, w: number, h: number, className = '') =>
  <rect className={'rs-paper ' + className} x={x} y={y} width={w} height={h} rx={5} />;
const line = (x1: number, y1: number, x2: number, className = '', delay = 0) =>
  <line className={'rs-ln ' + className} x1={x1} y1={y1} x2={x2} y2={y1} style={delay ? {animationDelay: delay + 's'} : undefined} />;

const scenes: Record<SceneKind, () => ReactElement> = {
  question: () => <>
    {paper(18, 10, 58, 72)}
    {line(28, 26, 66, 'rs-write')}{line(28, 40, 62, 'rs-write', 1.2)}{line(28, 54, 66, 'rs-write', 2.4)}
    {[[92, 24, 10], [100, 46, 9], [90, 66, 8]].map(([x, y, r], i) => <g key={i} className="rs-pop" style={{animationDelay: i * 1.2 + 's'}}>
      <circle cx={x} cy={y} r={r} fill="#e8f3ff" />
      <text x={x} y={y + r * .45} textAnchor="middle" fontSize={r * 1.3} fontWeight={700} fill="#1b64da">?</text></g>)}
  </>,
  record: () => <>
    <rect x={12} y={24} width={14} height={26} rx={7} className="rs-ink" />
    <path className="rs-ink" d="M8 42 a11 11 0 0 0 22 0 M19 53 v8 M13 61 h12" />
    {[[36, 30, 24], [43, 26, 32], [50, 32, 20], [57, 28, 28]].map(([x, y, h], i) =>
      <rect key={i} className="rs-wave" x={x} y={y} width={4} height={h} rx={2} style={{animationDelay: [0, .2, .4, .1][i] + 's'}} />)}
    <circle className="rs-travel" cx={66} cy={42} r={2.5} />
    {paper(76, 18, 34, 50)}
    {[30, 40, 50, 60].map((y, i) => <line key={y} className="rs-ln rs-type" x1={82} y1={y} x2={[104, 100, 104, 96][i]} y2={y} style={{animationDelay: i * .6 + 's'}} />)}
  </>,
  analyze: () => <>
    {paper(12, 10, 62, 70)}
    <rect className="rs-hl" x={18} y={21} width={44} height={8} rx={2} /><rect className="rs-hl rs-late" x={18} y={45} width={40} height={8} rx={2} />
    {line(20, 25, 60)}{line(20, 37, 64)}{line(20, 49, 56)}{line(20, 61, 62)}
    <g className="rs-lens"><circle cx={30} cy={34} r={10} fill="#ffffff88" stroke="#191f28" strokeWidth={2.2} />
      <line x1={37} y1={41} x2={44} y2={48} stroke="#191f28" strokeWidth={3} strokeLinecap="round" /></g>
    {[[82, 14, '#fff3bf'], [86, 36, '#d3f9d8'], [80, 58, '#e5dbff']].map(([x, y, fill], i) =>
      <rect key={i} className="rs-sticky" x={x} y={y} width={26} height={18} rx={3} fill={String(fill)} style={{animationDelay: i * .5 + 's'}} />)}
  </>,
  compare: () => <>
    {paper(10, 10, 46, 70)}{paper(64, 10, 46, 70)}
    {[[18, 40, 32], [30, 50, 22], [42, 46, 26]].map(([x, y, h], i) =>
      <rect key={'a' + i} className="rs-bar" x={x} y={y} width={8} height={h} rx={2} fill="#c3cfdc" style={{animationDelay: i * .3 + 's'}} />)}
    {[[72, 30, 42], [84, 38, 34], [96, 26, 46]].map(([x, y, h], i) =>
      <rect key={'b' + i} className="rs-bar" x={x} y={y} width={8} height={h} rx={2} fill="#12ac88" style={{animationDelay: i * .3 + 's'}} />)}
    <g className="rs-win"><circle cx={104} cy={16} r={9} fill="#12ac88" />
      <path d="M99.5 16.5 103 20l5.5-6.5" fill="none" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" /></g>
  </>,
  plan: () => <>
    <rect x={16} y={8} width={88} height={74} rx={6} className="rs-paper" />
    <line x1={30} y1={8} x2={30} y2={82} stroke="#ffc9c9" strokeWidth={1.2} />
    <g stroke="#e8eef6" strokeWidth={1}>{[26, 38, 50, 62].map(y => <line key={y} x1={16} y1={y} x2={104} y2={y} />)}</g>
    {[20, 44, 68].map(y => <circle key={y} cx={23} cy={y} r={2} fill="#c7d5e5" />)}
    <path className="rs-hand" d="M36 23 q3 -5 6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t4 0" />
    <path className="rs-hand" style={{animationDelay: '1.1s'}} d="M36 35 q3 -4 5 0 t5 0 t5 0 t5 0 t5 0 t5 0 t5 0 t5 0 t5 0" />
    <path className="rs-hand" style={{animationDelay: '2.2s'}} d="M36 47 q3 -5 6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t6 0 t4 0" />
    <path className="rs-hand" style={{animationDelay: '3.3s'}} d="M36 59 q3 -4 5 0 t5 0 t5 0 t5 0 t5 0 t5 0 t4 0" />
    <g className="rs-pen"><g transform="translate(36 23)"><g className="rs-pen-tip">
      <path d="M0 0 l4 -4 l14 -14 l3 3 l-14 14 z" fill="#3182f6" /><path d="M0 0 l4 -4 l1 1 z" fill="#191f28" /></g></g></g>
  </>,
  review: () => <>
    {paper(14, 8, 64, 74)}
    {line(22, 22, 66)}{line(22, 36, 70)}{line(22, 50, 62)}{line(22, 64, 68)}
    <ellipse className="rs-circle" cx={44} cy={50} rx={26} ry={8} />
    {[14, 36, 58].map((y, i) => <g key={y}>
      <rect x={84} y={y} width={10} height={10} rx={2} fill="none" stroke="#c3cfdc" strokeWidth={1.5} />
      <path className="rs-tick" d={`M86 ${y + 5} l3 3 l5 -6`} style={{animationDelay: i * .5 + 's'}} /></g>)}
  </>,
  tasks: () => <>
    <g className="rs-shake">{paper(8, 20, 42, 50)}{line(16, 34, 42)}{line(16, 46, 38)}{line(16, 58, 42)}</g>
    {['T-01', 'T-02', 'T-03'].map((name, i) => <g key={name} className="rs-task" style={{animationDelay: i * .4 + 's'}}>
      <rect x={66} y={10 + i * 25} width={46} height={18} rx={4} fill="#e8f3ff" />
      <text x={72} y={22.5 + i * 25} fontSize={9} fontWeight={700} fill="#1b64da">{name}</text></g>)}
  </>,
  screen: () => <>
    <rect className="rs-draw" x={14} y={8} width={92} height={74} rx={6} />
    <line className="rs-draw" style={{animationDelay: '.5s'}} x1={14} y1={22} x2={106} y2={22} />
    <rect className="rs-draw" style={{animationDelay: '.9s'}} x={22} y={30} width={34} height={30} rx={3} />
    <g className="rs-draw" style={{animationDelay: '1.3s'}}><line x1={64} y1={34} x2={98} y2={34} /><line x1={64} y1={44} x2={92} y2={44} /><line x1={64} y1={54} x2={96} y2={54} /></g>
    <rect className="rs-btn" x={70} y={64} width={28} height={10} rx={3} />
    <g className="rs-cursor"><path d="M80 68 l0 12 l3 -3 l3 6 l2 -1 l-3 -6 l4 0 z" fill="#191f28" stroke="#fff" strokeWidth={1} /></g>
  </>,
  work: () => <>
    {paper(30, 12, 60, 66)}
    {line(40, 30, 80, 'rs-write')}{line(40, 44, 74, 'rs-write', 1.2)}{line(40, 58, 78, 'rs-write', 2.4)}
    {[[22, 18], [98, 26], [94, 70]].map(([x, y], i) => <path key={i} className="rs-star" style={{animationDelay: i * .45 + 's'}}
      d={`M${x} ${y - 7} L${x + 2} ${y - 2} L${x + 7} ${y} L${x + 2} ${y + 2} L${x} ${y + 7} L${x - 2} ${y + 2} L${x - 7} ${y} L${x - 2} ${y - 2} Z`} />)}
  </>,
};

// Placement props let a scene sit inside another drawing (a monitor in the office view).
export function RunScene({kind, className = '', ...place}: {kind: SceneKind; className?: string; x?: number; y?: number; width?: number; height?: number}) {
  const Scene = scenes[kind];
  return <svg className={'run-scene ' + className} viewBox="0 0 120 90" aria-hidden="true" focusable="false" {...place}><Scene /></svg>;
}

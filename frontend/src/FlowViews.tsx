// Two ways to read a workflow without the editing canvas: a board of stages with cards in order, and a subway-style
// map where each round is a line. Both only read the canvas definition; nothing here changes or saves it.
import {useEffect, useRef, useState, type ReactElement} from 'react';
import {stages, stageOf, workflowSteps, interviewGuideLinks, isJudgeNode, isPreviousRoundNode, type WorkflowLink, type WorkflowTile} from './WorkflowCanvas';
import {RunScene, sceneKind, sceneLines} from './RunScene';

type Who = 'ai' | 'person' | 'auto' | 'input';
const whoName: Record<Who, string> = {ai: 'AI', person: '사람', auto: '자동', input: '자료'};
export function whoOf(id: string): Who {
  if (id === 'survey' || isPreviousRoundNode(id)) return 'input';
  if (isJudgeNode(id)) return 'auto';
  if (['interview', 'select', 'approve', 'rollout'].includes(id)) return 'person';
  return 'ai';
}
// What each node does, in a line a newcomer can read.
export const doing: Record<string, string> = {
  survey: '현장 담당자가 미리 답한 설문', judge1: '설문만 보고 매긴 점수', '0': '설문을 읽고 물어볼 것을 정리',
  interview: '만나서 묻고 녹음을 올림', '5': '질문별로 들은 답을 정리', '1': '문제와 요구를 찾아 묶음',
  judge2: '분석을 보고 다시 매기는 점수', select: '진행 · 보류 · 제외를 정함', '2': '만들지, 있는 걸 쓸지 비교',
  '3': '범위 · 지표 · 일정을 적음', r: '빠진 근거와 위험을 짚음', approve: '담당자가 확인하고 승인',
  '4': '기획서를 작업 단위로 나눔', p: '쓸 화면을 그려 봄', rollout: '쓰면서 의견을 받고 고침',
};
const iconPaths: Record<string, ReactElement> = {
  survey: <><path d="M6 4h12v16H6z" /><path d="M9 9h6M9 13h6M9 17h3" /></>,
  question: <><path d="M6 4h9l3 3v13H6z" /><path d="M10 11a2 2 0 1 1 3 1.7c-.6.4-1 .8-1 1.3M12 17v.01" /></>,
  record: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  extract: <><path d="M4 6h10M4 10h7M4 14h10M4 18h6" /><path d="m15 15 2 2 4-4" /></>,
  analyze: <><circle cx="10" cy="10" r="6" /><path d="m15 15 5 5M7 10h6M10 7v6" /></>,
  judge: <><path d="M4 16a8 8 0 0 1 16 0" /><path d="m12 16 4-5" /></>,
  select: <path d="M5 12l4 4 10-10" />,
  compare: <path d="M5 20V10M10 20V4M15 20v-8M20 20V7" />,
  plan: <><path d="M5 4h11l3 3v13H5z" /><path d="m9 15 6-6 2 2-6 6H9z" /></>,
  review: <><path d="M6 4h12v16H6z" /><ellipse cx="12" cy="12" rx="5" ry="3" /></>,
  approve: <><circle cx="12" cy="8" r="4" /><path d="M5 20a7 7 0 0 1 14 0" /></>,
  tasks: <><rect x="3" y="4" width="8" height="7" rx="1.5" /><rect x="13" y="4" width="8" height="4" rx="1.5" /><rect x="13" y="10" width="8" height="4" rx="1.5" /><rect x="13" y="16" width="8" height="4" rx="1.5" /></>,
  screen: <><rect x="3" y="4" width="18" height="14" rx="2" /><path d="M3 8h18M8 21h8" /></>,
  rollout: <><path d="M4 12h12" /><path d="m12 6 6 6-6 6" /><path d="M20 4v16" /></>,
  previous: <><path d="M4 12a8 8 0 1 0 3-6.2" /><path d="M4 4v4h4" /></>,
  work: <><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /><circle cx="12" cy="12" r="3" /></>,
};
const iconKey: Record<string, string> = {
  survey: 'survey', '0': 'question', interview: 'record', '5': 'extract', '1': 'analyze', judge1: 'judge', judge2: 'judge',
  select: 'select', '2': 'compare', '3': 'plan', r: 'review', approve: 'approve', '4': 'tasks', p: 'screen', rollout: 'rollout',
};
function NodeIcon({id}: {id: string}) {
  return <span className="flow-icon" aria-hidden="true"><svg viewBox="0 0 24 24">
    {iconPaths[isPreviousRoundNode(id) ? 'previous' : iconKey[id] ?? 'work']}</svg></span>;
}
export const toneState = (tone: string) => tone === 'done' ? 'done' : tone === 'running' || tone === 'receiving' ? 'running'
  : tone === 'failed' ? 'failed' : tone === 'approval' ? 'approval' : 'idle';

// Columns of the board: the fixed stages, with nodes a person added placed beside the node they are linked to.
export function arrange(tiles: WorkflowTile[], links: WorkflowLink[]) {
  const flow = [...links, ...interviewGuideLinks.map(([source, target]) => ({source, target}))]
    .filter(link => tiles.some(tile => tile.id === link.source) && tiles.some(tile => tile.id === link.target));
  const steps = workflowSteps(flow);
  const columnOf = new Map<string, number>();
  for (const tile of tiles) {
    const name = stageOf(tile.id);
    const index = stages.findIndex(stage => stage.name === name);
    if (index >= 0) columnOf.set(tile.id, index);
  }
  for (let pass = 0; pass < tiles.length; pass++) for (const tile of tiles) {
    if (columnOf.has(tile.id)) continue;
    const near = flow.find(link => link.target === tile.id && columnOf.has(link.source))?.source
      ?? flow.find(link => link.source === tile.id && columnOf.has(link.target))?.target;
    if (near !== undefined) columnOf.set(tile.id, columnOf.get(near)!);
  }
  const order = (tile: WorkflowTile) => isPreviousRoundNode(tile.id) ? -1 : isJudgeNode(tile.id)
    ? (steps.get(tile.id === 'judge1' ? 'survey' : '1') ?? 50) + .5 : steps.get(tile.id) ?? 99;
  const columns = stages.map((stage, index) => ({name: stage.name,
    tiles: tiles.filter(tile => (columnOf.get(tile.id) ?? 3) === index).sort((a, b) => order(a) - order(b))}))
    .filter(column => column.tiles.length);
  return {columns, steps, flow};
}
// The parts of a stage that are work, so material a person brings in does not hold a stage back.
export const isWork = (id: string) => !(id === 'survey' || id === 'interview' || isPreviousRoundNode(id) || isJudgeNode(id));
function columnState(tiles: WorkflowTile[]) {
  const work = tiles.some(tile => isWork(tile.id)) ? tiles.filter(tile => isWork(tile.id)) : tiles;
  if (work.some(tile => ['running', 'approval', 'failed', 'receiving'].includes(tile.tone))) return 'now';
  return work.every(tile => tile.tone === 'done') ? 'done' : 'idle';
}

export function StageBoard({tiles, links, selected, onSelect}: {
  tiles: WorkflowTile[]; links: WorkflowLink[]; selected: string; onSelect: (id: string) => void;
}) {
  const {columns} = arrange(tiles, links);
  const states = columns.map(column => columnState(column.tiles));
  // Until something runs, the first stage not yet done is the one being worked on.
  const current = states.includes('now') ? states.indexOf('now') : states.findIndex(state => state !== 'done');
  return <div className="flow-board-scroll" tabIndex={-1}>
    <ol className="flow-board" aria-label="단계별 진행">
      {columns.map((column, index) => {
        const state = index === current ? 'now' : states[index];
        return <li key={column.name} className="flow-column" data-state={state}>
          <header><i aria-hidden="true">{state === 'done' ? '✓' : index + 1}</i><b>{column.name}</b>
            <small>{state === 'done' ? '완료' : state === 'now' ? '진행 중' : '대기'}</small></header>
          <ol>
            {column.tiles.map(tile => {
              const who = whoOf(tile.id);
              const kind = tile.tone === 'running' ? sceneKind(tile.id) : undefined;
              return <li key={tile.id}>
                <button type="button" className="flow-card" data-state={toneState(tile.tone)} data-previous={isPreviousRoundNode(tile.id) || undefined}
                  aria-current={selected === tile.id ? 'true' : undefined} onClick={() => onSelect(tile.id)}>
                  <span className="flow-card-top">{kind ? <span className="flow-icon is-scene" aria-hidden="true"><RunScene kind={kind} /></span>
                    : <NodeIcon id={tile.id} />}<b>{tile.title}</b></span>
                  <span className="flow-card-doing">{doing[tile.id] ?? (isPreviousRoundNode(tile.id) ? '지난 회차에서 만든 결과' : tile.label)}</span>
                  <span className="flow-card-meta"><span className="flow-who" data-who={who}>{whoName[who]}</span>
                    <span className="flow-status">{tile.status}</span></span>
                </button>
              </li>;
            })}
          </ol>
        </li>;
      })}
    </ol>
  </div>;
}

type Station = {tile: WorkflowTile; stage: string};
// A subway map of the workflow. Each round is a line: the last round runs green above, this one blue below.
// The work runs along the main line; the automatic scores branch off it like spur lines, so they never hold the line up.
// A train sits at the next stop, and the board under the map tells what the station a person points at does.
export function MetroMap({tiles, links, selected, onSelect, previousRound, previousDone, currentRound}: {
  tiles: WorkflowTile[]; links: WorkflowLink[]; selected: string; onSelect: (id: string) => void;
  currentRound: number; previousRound: number; previousDone: Set<string>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    // Small changes (a page scrollbar coming and going as the map grows) are ignored, so the map does not keep re-laying itself out.
    const observer = new ResizeObserver(() => setWidth(previous => Math.abs(previous - element.clientWidth) > 24 ? element.clientWidth : previous));
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);
  const {columns} = arrange(tiles.filter(tile => !isPreviousRoundNode(tile.id)), links);
  const all: Station[] = columns.flatMap(column => column.tiles.map(tile => ({tile, stage: column.name})));
  const main = all.filter(({tile}) => !isJudgeNode(tile.id));
  // A score hangs off the station it is made from.
  const branchOf = (id: string) => id === 'judge1' ? 'survey' : id === 'judge2' ? '1' : '';
  const branches = all.filter(({tile}) => isJudgeNode(tile.id));
  const transfers = new Set(links.filter(link => isPreviousRoundNode(link.source)).map(link => link.target));
  const twoLines = previousRound >= 1;
  const firstOpen = main.findIndex(({tile}) => isWork(tile.id) && tile.tone !== 'done');
  const reached = firstOpen < 0 ? main.length - 1 : Math.max(0, firstOpen);
  const passed = main.filter(({tile}, index) => index < reached || (firstOpen < 0 && index === reached)).length;
  const runningIndex = main.findIndex(({tile}) => tile.tone === 'running');
  const [pointed, setPointed] = useState('');
  // While a station runs the view leans in to it and its workroom opens; when it finishes, the train pulls out of
  // that station and rides the rails to the next one with the result on board.
  const runningId = runningIndex >= 0 ? main[runningIndex].tile.id : '';
  const lastRunning = useRef('');
  const startedAt = useRef(0);
  const [ride, setRide] = useState<{from: number; to: number; key: number}>();
  const [roomClosed, setRoomClosed] = useState('');
  const [, setTick] = useState(0);
  const [reduceMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  // The map scrolls sideways so the station at work sits in the middle, wherever it is on a long line.
  const scroller = useRef<HTMLDivElement>(null);
  const runningX = useRef(0);
  useEffect(() => {
    const element = scroller.current;
    if (!runningId || !element) return;
    element.scrollTo({left: Math.max(0, runningX.current - element.clientWidth / 2), behavior: reduceMotion ? 'auto' : 'smooth'});
  }, [runningId]);
  useEffect(() => {
    if (runningId) {
      if (lastRunning.current !== runningId) startedAt.current = Date.now();
    } else if (lastRunning.current) {
      const from = main.findIndex(({tile}) => tile.id === lastRunning.current);
      // The train only ever runs forward; a station run out of turn leaves it where the line has got to.
      if (from >= 0 && reached > from && !reduceMotion) setRide({from, to: reached, key: Date.now()});
      setRoomClosed('');
    }
    lastRunning.current = runningId;
  }, [runningId]);
  useEffect(() => {
    if (!runningId) return;
    const timer = window.setInterval(() => setTick(count => count + 1), 1000);
    return () => window.clearInterval(timer);
  }, [runningId]);
  useEffect(() => {
    if (!ride) return;
    const timer = window.setTimeout(() => setRide(undefined), 1700);
    return () => window.clearTimeout(timer);
  }, [ride]);
  const board = all.find(({tile}) => tile.id === (pointed || selected)) ?? main[runningIndex >= 0 ? runningIndex : reached];
  const stateOf = (tile: WorkflowTile, index: number) => tile.tone === 'running' ? 'running'
    : index === reached && firstOpen >= 0 ? 'next' : toneState(tile.tone) === 'done' ? 'done'
    : toneState(tile.tone) === 'approval' ? 'approval' : toneState(tile.tone) === 'failed' ? 'failed' : index < reached ? 'done' : 'ahead';
  const summary = <div className="metro-summary">
    <span className="metro-badge" data-round="current">{currentRound}차</span>
    <b>{firstOpen < 0 ? '종점까지 왔습니다' : `${main.length}개 역 중 ${passed}개 지남`}</b>
    {firstOpen >= 0 && <span>다음 역 <strong>{main[reached].tile.title}</strong></span>}
    {twoLines && <span className="metro-legend"><i data-round="previous" />{previousRound}차 노선 <i data-round="current" />{currentRound}차 노선 <i data-round="transfer" />환승</span>}
  </div>;
  const stationBoard = board && <div className="metro-board" aria-live="polite">
    <NodeIcon id={board.tile.id} />
    <span><small>{board.stage} · {whoName[whoOf(board.tile.id)]}</small><b>{board.tile.title}</b>
      <span>{doing[board.tile.id] ?? board.tile.label}</span></span>
    <span className="metro-board-status">{board.tile.status}{twoLines && !isJudgeNode(board.tile.id) &&
      <em>{previousDone.has(board.tile.id) ? ` · ${previousRound}차 ✓` : ` · ${previousRound}차 없음`}</em>}</span>
    <button type="button" onClick={() => onSelect(board.tile.id)}>설정 열기</button>
  </div>;
  const point = (id: string) => ({onPointerEnter: () => setPointed(id), onPointerLeave: () => setPointed(''),
    onFocus: () => setPointed(id), onBlur: () => setPointed('')});

  // On a phone the line runs down the page, one station per row.
  if (width < 640) return <div ref={box} className="metro is-vertical">
    {summary}
    <ol className="metro-rows" aria-label="노선도">
      {main.map(({tile, stage}, index) => {
        const state = stateOf(tile, index);
        const spur = branches.filter(branch => branchOf(branch.tile.id) === tile.id);
        return <li key={tile.id} data-state={state} data-first-of-stage={index === 0 || main[index - 1].stage !== stage || undefined}>
          {(index === 0 || main[index - 1].stage !== stage) && <span className="metro-row-stage">{stage}</span>}
          <button type="button" className="metro-row" aria-current={selected === tile.id ? 'true' : undefined} onClick={() => onSelect(tile.id)} {...point(tile.id)}>
            <span className="metro-dot" aria-hidden="true"><NodeIcon id={tile.id} /></span>
            <span className="metro-row-text"><b>{tile.title}</b><small>{state === 'running' ? '지금 여기' : state === 'next' ? '다음 역' : tile.status}</small></span>
            {twoLines && <span className="metro-row-prev" data-done={previousDone.has(tile.id) || undefined}>{previousDone.has(tile.id) ? previousRound + '차 ✓' : ''}</span>}
          </button>
          {twoLines && transfers.has(tile.id) && <span className="metro-transfer-tag">환승 · {previousRound}차 결과를 함께</span>}
          {spur.map(branch => <button key={branch.tile.id} type="button" className="metro-spur-row" onClick={() => onSelect(branch.tile.id)} {...point(branch.tile.id)}>
            ↳ {branch.tile.title} <small>{branch.tile.status}</small></button>)}
        </li>;
      })}
    </ol>
    {stationBoard}
  </div>;

  const left = 130, right = 80, minGap = 140;
  const gap = Math.max(minGap, (width - left - right) / Math.max(1, main.length - 1));
  const mapWidth = left + gap * (main.length - 1) + right;
  const x = (index: number) => left + index * gap;
  const y1 = 112, y2 = twoLines ? 256 : 140, wireY = y2 - 42, spurY = y2 + 104, cardsTop = spurY + 42;
  const stageSpans = columns.filter(column => main.some(station => station.stage === column.name)).map((column, order) => {
    const indexes = main.map((station, index) => station.stage === column.name ? index : -1).filter(index => index >= 0);
    const state = indexes.some(index => index === runningIndex || index === reached) && firstOpen >= 0 ? 'now'
      : indexes.every(index => index < reached || firstOpen < 0) ? 'done' : 'idle';
    return {name: column.name, order, state, from: x(indexes[0]) - gap / 2 + 4, to: x(indexes[indexes.length - 1]) + gap / 2 - 4,
      cards: main.filter(station => station.stage === column.name)};
  });
  const tallest = Math.max(1, ...stageSpans.map(span => span.cards.length));
  const height = cardsTop + tallest * 86 + 20;
  const trainAt = runningIndex >= 0 ? runningIndex : firstOpen >= 0 ? reached : main.length - 1;
  const from = x(0) - 50, to = x(main.length - 1) + 50;
  const sleepers = (y: number) => {
    const marks = [];
    for (let at = from; at <= to; at += 12) marks.push(<rect key={y + ':' + at} className="metro-sleeper" x={at} y={y - 10} width={4} height={20} rx={1} />);
    return marks;
  };
  const masts = [from, ...main.slice(0, -1).map((_, index) => (x(index) + x(index + 1)) / 2), to];
  const runningStage = runningIndex >= 0 ? main[runningIndex].stage : '';
  const diving = Boolean(runningId) && roomClosed !== runningId && !reduceMotion;
  const roomOpen = Boolean(runningId) && roomClosed !== runningId;
  const roomRight = runningIndex >= 0 && x(runningIndex) + 40 + 380 * 1.3 < Math.max(width, mapWidth);
  const kind = runningIndex >= 0 ? sceneKind(main[runningIndex].tile.id) : undefined;
  const runMs = runningId ? Date.now() - startedAt.current : 0;
  const seconds = Math.floor(runMs / 1000);
  const lines = kind ? sceneLines[kind] : [];
  const feedFrom = runningIndex > 0 ? runningIndex - 1 : -1;
  if (runningIndex >= 0) runningX.current = x(runningIndex);
  return <div ref={box} className="metro">
    {summary}
    <div ref={scroller} className="metro-scroll">
      <div className="metro-map" data-diving={diving || undefined} style={{width: mapWidth, height,
        transformOrigin: runningIndex >= 0 ? `${x(runningIndex)}px ${y2}px` : undefined}} role="group" aria-label="노선도">
        <svg width={mapWidth} height={height} aria-hidden="true">
          {stageSpans.map(span => <rect key={span.name} className="metro-zone" data-even={span.order % 2 === 0 || undefined}
            data-dim={(diving && span.name !== runningStage) || undefined} x={span.from} y={30} width={span.to - span.from} height={height - 38} rx={16} />)}
          {twoLines && sleepers(y1)}
          {sleepers(y2)}
          {/* overhead line on the working line: masts between stations, a sagging catenary and the contact wire */}
          {masts.map((mast, index) => <g key={'m' + index}>
            <line className="metro-mast" x1={mast} y1={y2 + 18} x2={mast} y2={wireY - 16} />
            <line className="metro-arm" x1={mast} y1={wireY - 12} x2={mast + 14} y2={wireY - 12} />
            {index < masts.length - 1 && (() => {
              const next = masts[index + 1], mid = (mast + next) / 2;
              return <>
                <path className="metro-wire is-messenger" d={`M${mast},${wireY - 12} Q${mid},${wireY + 2} ${next},${wireY - 12}`} />
                <path className="metro-wire" d={`M${mast},${wireY} H${next}`} />
                {[1, 2, 3].map(step => {
                  const at = mast + (next - mast) * step / 4;
                  const sag = wireY - 12 + 14 * (1 - Math.pow((at - mid) / ((next - mast) / 2), 2));
                  return <line key={step} className="metro-dropper" x1={at} y1={sag} x2={at} y2={wireY} />;
                })}
              </>;
            })()}
          </g>)}
          {twoLines && <path className="metro-line" data-round="previous" d={`M${x(0)},${y1} H${x(main.length - 1)}`} />}
          <path className="metro-line" data-round="ahead" d={`M${x(0)},${y2} H${x(main.length - 1)}`} />
          <path className="metro-line" data-round="current" d={`M${x(0)},${y2} H${x(firstOpen >= 0 ? reached : main.length - 1)}`} />
          {[-5, 5].map(offset => <g key={offset}>
            {twoLines && <path className="metro-steel" d={`M${from},${y1 + offset} H${to}`} />}
            <path className="metro-steel" d={`M${from},${y2 + offset} H${to}`} />
          </g>)}
          {branches.map(branch => {
            const at = main.findIndex(({tile}) => tile.id === branchOf(branch.tile.id));
            if (at < 0) return null;
            return <path key={branch.tile.id} className="metro-spur" d={`M${x(at)},${y2 + 66} C${x(at)},${spurY} ${x(at) + 30},${spurY} ${x(at) + 70},${spurY}`} />;
          })}
          {twoLines && main.map(({tile}, index) => transfers.has(tile.id) &&
            <path key={tile.id} className="metro-transfer" d={`M${x(index)},${y1 + 16} V${y2 - 20}`} />)}
          {/* neural lights: material flowing from the last station into the one at work */}
          {feedFrom >= 0 && !reduceMotion && <>
            <path id="metro-feed" className="metro-feed" d={`M${x(feedFrom)},${y2} H${x(runningIndex) - 26}`} />
            {[0, 1, 2, 3, 4].map(index => <circle key={index} className="metro-spark" r={[6, 4, 5][index % 3]}>
              <animateMotion dur="1s" begin={index * .2 + 's'} repeatCount="indefinite"><mpath href="#metro-feed" /></animateMotion>
            </circle>)}
          </>}
          <rect className="metro-end" x={to - 4} y={y2 - 16} width={6} height={32} rx={3} />
        </svg>
        {stageSpans.map(span => <span key={span.name} className="metro-zone-head" data-state={span.state}
          data-dim={(diving && span.name !== runningStage) || undefined} style={{left: span.from + 8, width: span.to - span.from - 16}}>
          <i aria-hidden="true">{span.state === 'done' ? '✓' : span.order + 1}</i><b>{span.name}</b>
          <small>{span.state === 'done' ? '완료' : span.state === 'now' ? '진행 중' : '대기'}</small></span>)}
        {twoLines && <span className="metro-badge is-line" data-round="previous" style={{top: y1 - 12}}>{previousRound}차</span>}
        <span className="metro-badge is-line" data-round="current" style={{top: y2 - 12}}>{currentRound}차</span>
        {twoLines && main.map(({tile}, index) => <span key={'p' + tile.id} className="metro-stop is-previous"
          data-done={previousDone.has(tile.id) || undefined} style={{left: x(index), top: y1}} aria-hidden="true"><i /></span>)}
        {twoLines && main.map(({tile}, index) => transfers.has(tile.id) &&
          <span key={'t' + tile.id} className="metro-transfer-tag" style={{left: x(index) + 14, top: (y1 + y2) / 2 - 11}}>환승 · {previousRound}차 결과를 함께</span>)}
        {main.map(({tile, stage}, index) => {
          const state = stateOf(tile, index);
          return <button key={tile.id} type="button" className="metro-stop" data-state={state} data-transfer={(twoLines && transfers.has(tile.id)) || undefined}
            data-dim={(diving && stage !== runningStage) || undefined}
            aria-current={selected === tile.id ? 'true' : undefined} style={{left: x(index), top: y2}}
            onClick={() => onSelect(tile.id)} {...point(tile.id)}>
            <span className="metro-dot" aria-hidden="true"><NodeIcon id={tile.id} /></span>
            <b>{tile.title}</b><small>{state === 'running' ? '지금 여기' : state === 'next' ? '다음 역' : tile.status}</small>
          </button>;
        })}
        {branches.map(branch => {
          const at = main.findIndex(({tile}) => tile.id === branchOf(branch.tile.id));
          if (at < 0) return null;
          return <button key={branch.tile.id} type="button" className="metro-spur-stop" data-state={toneState(branch.tile.tone)}
            style={{left: x(at) + 70, top: spurY}} onClick={() => onSelect(branch.tile.id)} {...point(branch.tile.id)}>
            <i aria-hidden="true" /><b>{branch.tile.title}</b><small>{branch.tile.status}</small></button>;
        })}
        {/* the stage board under the line: each stage's stations as cards, as in "단계별 칸" */}
        {stageSpans.map(span => <ol key={'c' + span.name} className="metro-cards" data-dim={(diving && span.name !== runningStage) || undefined}
          style={{left: span.from + 8, width: span.to - span.from - 16, top: cardsTop}}>
          {span.cards.map(({tile}) => {
            const who = whoOf(tile.id);
            return <li key={tile.id}><button type="button" className="flow-card" data-state={toneState(tile.tone)}
              aria-current={selected === tile.id ? 'true' : undefined} onClick={() => onSelect(tile.id)} {...point(tile.id)}>
              <span className="flow-card-top"><NodeIcon id={tile.id} /><b>{tile.title}</b></span>
              <span className="flow-card-doing">{doing[tile.id] ?? tile.label}</span>
              <span className="flow-card-meta"><span className="flow-who" data-who={who}>{whoName[who]}</span></span>
            </button></li>;
          })}
        </ol>)}
        <span key={ride?.key ?? 'parked'} className="metro-train" data-running={Boolean(runningId) || undefined} data-riding={ride ? true : undefined}
          style={ride ? {top: y2, ['--from' as string]: x(ride.from) - 136 + 'px', ['--to' as string]: x(ride.to) - 136 + 'px', left: x(ride.to) - 136}
            : {top: y2, left: x(trainAt) - 136}} aria-hidden="true">
          <svg viewBox="0 0 112 26" width="112" height="26">
            <rect className="car" x="1" y="2" width="32" height="22" rx="6" /><rect className="car" x="36" y="2" width="32" height="22" rx="6" />
            <path className="car" d="M71 2h26c8 0 14 6 14 11s-6 11-14 11H71z" />
            {[6, 19, 41, 54].map(at => <rect key={at} className="win" x={at} y="7" width="8" height="7" rx="2" />)}
            <rect className="win" x="76" y="7" width="12" height="7" rx="2" /><circle className="lamp" cx="105" cy="14" r="2.6" />
            <path className="panto" d="M80 2 L88 -12 L80 -25 M96 2 L88 -12 L96 -25 M76 -25 H100" /><circle className="zap" cx="88" cy="-25" r="3" />
            <g className="cargo"><rect x="44" y="-14" width="16" height="18" rx="3" /><path d="M47 -9h10M47 -5h10M47 -1h6" /></g>
          </svg>
        </span>
        {/* the workroom: the running station grown into a card with the work drawn large */}
        {roomOpen && runningIndex >= 0 && kind && <div className="metro-room" data-side={roomRight ? 'right' : 'left'}
          style={{left: roomRight ? x(runningIndex) + 40 : x(runningIndex) - 40 - 380, top: y2 - 118}} role="group" aria-label={main[runningIndex].tile.title + ' 작업실'}>
          <div className="metro-room-art"><RunScene kind={kind} /></div>
          <div className="metro-room-info">
            <small>실행 중</small><h3>{main[runningIndex].tile.title}</h3>
            <span className="metro-room-say">{lines[Math.min(lines.length - 1, Math.floor(seconds / 8))]}</span>
            <span className="metro-room-time">{seconds < 60 ? seconds + '초' : Math.floor(seconds / 60) + '분 ' + String(seconds % 60).padStart(2, '0') + '초'}</span>
            <span className="metro-room-actions">
              <button type="button" onClick={() => setRoomClosed(runningId)}>작게 보기</button>
              <button type="button" onClick={() => onSelect(runningId)}>노드 설정</button>
            </span>
          </div>
        </div>}
      </div>
    </div>
    {stationBoard}
  </div>;
}

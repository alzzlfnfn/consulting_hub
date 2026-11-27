import {useEffect, useRef, useState} from 'react';
import {Background, ControlButton, Controls, Handle, Position, ReactFlow, useNodesState, useReactFlow, useConnection, useUpdateNodeInternals,
  BaseEdge, EdgeLabelRenderer, ConnectionLineType, MarkerType, SelectionMode, getBezierPath, type Edge, type EdgeProps, type ReactFlowInstance, type Node, type NodeProps, type XYPosition, ViewportPortal
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {RunScene, sceneKind, sceneLines} from './RunScene';

export type WorkflowLink = {bendX?: number | null; bendY?: number | null; source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null};
export type CustomAgent = {id: string; name: string; instructions: string; model?: string; skills?: string};
export type WorkflowDefinition = {custom_agents: CustomAgent[]; links: WorkflowLink[]; positions: Record<string, XYPosition>; stage_positions?: Record<string, XYPosition> | null; interview_nodes?: boolean | null; hidden_interview_nodes?: string[] | null; selection_node?: boolean | null; rollout_node?: boolean | null; prototype_feedback?: WorkflowLink | false | null; round_links?: WorkflowLink[] | null;
  // The ports picked for a line in the sorted view, by "source-target"; the links' own ports are for the free layout.
  stage_handles?: Record<string, {sourceHandle: string; targetHandle: string}> | null;
  // How a person bent a line in the sorted view, by the line's id; the links' own bends are for the free layout.
  stage_bends?: Record<string, XYPosition> | null};
export const isPrototypeFeedback = (source: string, target: string) => source === 'p' && target === '1';
// Canvas nodes that stand for results of the previous interview round.
// "prev:4" is the previous round's node 4, and plain "prev" is every result of that round.
export const previousRoundNode = 'prev';
export const isPreviousRoundNode = (id: string) => id === previousRoundNode || id.startsWith(previousRoundNode + ':');
export const interviewNodeIds = ['survey', '0', 'interview', '1', '2', '3', 'r', 'approve', '4', 'p', '5'];
// The two judgments of a request: "1차" from the survey answers alone, "2차" once the interview is analysed. They are
// made by the program on its own, so their nodes only show the score: nothing is run from them, no line is drawn to or
// from them by hand, and they are never written into the saved links. Only where a person put them is kept.
export const judgeNodeIds = ['judge1', 'judge2'];
export const isJudgeNode = (id: string) => judgeNodeIds.includes(id);
// Dashed default interview flow. It is not saved as links but still counts for cycle checks.
export const interviewGuideLinks = [['survey', '0'], ['0', 'interview'], ['0', '5'], ['interview', '5']] as const;

function basicProblem(source: string, target: string) {
  if (source === target) return '같은 노드에는 연결할 수 없습니다.';
  if (isJudgeNode(source) || isJudgeNode(target)) return '판단 노드는 점수를 보여 주는 고정된 노드라 선을 잇거나 떼지 않습니다.';
  if (target === 'survey') return '사전 인터뷰 설문은 Google 폼 응답으로 시작하는 노드라 입력을 받지 않습니다.';
  if (isPreviousRoundNode(target)) return '이전 회차의 노드는 이미 끝난 결과라 입력을 받지 않습니다.';
}

function formsCycle(definition: WorkflowDefinition, source: string, target: string) {
  const hidden = new Set(definition.hidden_interview_nodes ?? []);
  const guides = definition.interview_nodes === false ? [] : interviewGuideLinks
    .filter(([from, to]) => !hidden.has(from) && !hidden.has(to))
    .map(([from, to]) => ({source: from, target: to}));
  const flow = [...definition.links, ...guides];
  const visited = new Set([target]);
  const pending = [target];
  while (pending.length) {
    const current = pending.pop();
    for (const link of flow) {
      if (link.source === current && !visited.has(link.target)) {
        visited.add(link.target);
        pending.push(link.target);
      }
    }
  }
  return visited.has(source);
}

export function canConnect(definition: WorkflowDefinition, source: string, target: string) {
  return !basicProblem(source, target) && !formsCycle(definition, source, target);
}
export type WorkflowTile = {id: string; title: string; label: string; status: string; tone: string; step?: number; stage?: string; stageOn?: boolean; connectionTarget?: boolean; landedPort?: string | null; configurable?: boolean; inspected?: boolean; openSettings?: () => void};
type CanvasNode = Node<WorkflowTile, 'workflow'>;

const inputSide = (id: string) => id === 'r' || id === 'p' ? Position.Top
  : id === 'approve' || id === '4' ? Position.Right : Position.Left;
const outputSide = (id: string) => id === '3' || id === '4' ? Position.Bottom
  : id === 'r' || id === 'approve' ? Position.Left : Position.Right;

// The same seven stages the home progress view uses. A node a person added has no stage.
export const stages: {name: string; ids: string[]}[] = [
  {name: '설문·질문지', ids: ['survey', 'judge1', '0']}, {name: '인터뷰', ids: ['interview', '5']},
  {name: '분석', ids: ['1', 'judge2', 'select']}, {name: '기획', ids: ['2', '3', 'r']},
  {name: '승인', ids: ['approve']}, {name: '개발', ids: ['4', 'p']}, {name: '완료', ids: ['rollout']},
];
export const stageOf = (id: string) => isPreviousRoundNode(id) ? stages[0].name : stages.find(stage => stage.ids.includes(id))?.name;
// Material a person brings in is never "done" by itself, so it does not hold its stage back.
// A judgment is made by itself when its material arrives, so it does not hold its stage back either.
export const bringsMaterial = (id: string) => id === 'survey' || id === 'interview' || isPreviousRoundNode(id) || isJudgeNode(id);

function WorkflowNode({data, selected}: NodeProps<CanvasNode>) {
  const snapped = useConnection(connection => connection.isValid && connection.toHandle?.nodeId === data.id);
  const updateNodeInternals = useUpdateNodeInternals();
  useEffect(() => {
    // Measure the ports again after mounting so a fast reopen can draw existing edges.
    const frame = requestAnimationFrame(() => updateNodeInternals(data.id));
    return () => cancelAnimationFrame(frame);
  }, [data.id, updateNodeInternals]);
  const input = data.id === 'survey' || isPreviousRoundNode(data.id);
  const judge = isJudgeNode(data.id);
  const scene = sceneKind(data.id);
  function ports(type: 'source' | 'target', primary: Position) {
    return [...new Set([primary, Position.Top, Position.Bottom, Position.Left, Position.Right])].map(position => {
      const id = position;
      // A judgment node keeps its ports only so the dashed line has somewhere to land; nothing can be drawn from them.
      return <Handle key={position} id={id} type={type} position={position} isConnectable={!judge}
        data-port-id={id} data-landed={type === 'target' && id === data.landedPort} title={type === 'source' ? '출력 포트' : '입력 포트'} />;
    });
  }
  return <div className="canvas-node" data-judge={judge ? data.id : undefined} data-status={data.tone} data-selected={Boolean(selected || data.inspected)} data-connection-target={data.connectionTarget} data-snapped={snapped} data-stage-on={data.stageOn}>
    {!input && ports('target', inputSide(data.id))}
    <span>{data.step !== undefined && <b className="canvas-step" aria-hidden="true">{data.step}</b>}{data.label}{data.stage && <em className="canvas-stage-tag">{data.stage}</em>}</span>
    <strong>{data.title}</strong>
    {data.configurable && <button type="button" className="canvas-settings-shortcut nodrag nopan"
      aria-label={data.title + ' 실행 설정'} onClick={event => {
        event.stopPropagation();
        data.openSettings?.();
      }}>프롬프트 · 스킬 · MCP · A2A</button>}
    <small className="canvas-node-status">{data.tone === 'done' && !judge
      ? <svg className="canvas-node-check" aria-hidden="true" viewBox="0 0 12 12" width="12" height="12"><path d="M2.5 6.2 5 8.6l4.5-5" /></svg>
      : data.tone === 'running' && scene ? <RunScene kind={scene} className="canvas-node-scene" />
      : <i aria-hidden="true" />}{data.status}</small>
    {data.tone === 'running' && <svg className="canvas-run-ring" aria-hidden="true" width="100%" height="100%">
      <rect x="1" y="1" width="100%" height="100%" rx="12" pathLength="100" />
    </svg>}
    {ports('source', outputSide(data.id))}
  </div>;
}

type CanvasEdge = Edge<{remove?: () => void; bend?: XYPosition; moveBend?: (bend: XYPosition) => void; sparks?: boolean}, 'transfer' | 'sparks'>;

// Small lights that keep running along a line into the node that is working, so the material is seen flowing in.
function Sparks({path}: {path: string}) {
  return <g className="canvas-sparks" pointerEvents="none">
    {/* A bright streak runs the length of the line first, then the sparks follow it in. */}
    <path className="canvas-spark-trail" d={path} pathLength={100} />
    <path className="canvas-spark-trail" d={path} pathLength={100} style={{animationDelay: '.6s'}} />
    {[0, 1, 2, 3, 4, 5, 6, 7].map(index => <circle key={index} r={[6, 4, 5, 3.5][index % 4]}>
      <animateMotion path={path} dur={(1.05 + (index % 3) * .3) + 's'} begin={(index * .19).toFixed(2) + 's'} repeatCount="indefinite" />
    </circle>)}
  </g>;
}

// A fixed (dashed) line drawn the way React Flow draws it by default, with sparks on it while its target runs.
function SparksEdge(props: EdgeProps<CanvasEdge>) {
  const [path] = getBezierPath(props);
  return <><BaseEdge id={props.id} path={path} style={props.style} markerEnd={props.markerEnd} /><Sparks path={path} /></>;
}

// Which way a line runs as it leaves a node by one of its sides.
const outward = (side: Position): XYPosition => side === Position.Left ? {x: -1, y: 0} : side === Position.Right ? {x: 1, y: 0}
  : side === Position.Top ? {x: 0, y: -1} : {x: 0, y: 1};
// A line's end is given at the outer rim of its port, which sticks out of the node by half its width. The arrow is
// drawn that much further in, so its tip rests on the node's edge instead of stopping short of it.
const portReach = 7;
// A bent line as two curves that meet at the bend. It leaves and arrives square to the nodes' sides, so the arrow
// points straight into the node however far the bend was pulled, and passes the bend along the line's own direction.
function bentCurve(s: XYPosition, sourceSide: Position, t: XYPosition, targetSide: Position, through: XYPosition) {
  const length = Math.hypot(t.x - s.x, t.y - s.y) || 1;
  const along = {x: (t.x - s.x) / length, y: (t.y - s.y) / length};
  const first = Math.hypot(through.x - s.x, through.y - s.y), second = Math.hypot(t.x - through.x, t.y - through.y);
  const out = outward(sourceSide), into = outward(targetSide);
  return [{x: s.x + out.x * first * .4, y: s.y + out.y * first * .4}, {x: through.x - along.x * first * .3, y: through.y - along.y * first * .3},
    {x: through.x + along.x * second * .3, y: through.y + along.y * second * .3}, {x: t.x + into.x * second * .4, y: t.y + into.y * second * .4}];
}

function TransferEdge(props: EdgeProps<CanvasEdge>) {
  const {screenToFlowPosition} = useReactFlow();
  const [draft, setDraft] = useState<XYPosition>();
  const dragStart = useRef<{pointer: XYPosition; bend: XYPosition} | null>(null);
  const into = outward(props.targetPosition);
  const targetX = props.targetX - into.x * portReach, targetY = props.targetY - into.y * portReach;
  const [defaultPath, centerX, centerY] = getBezierPath({...props, targetX, targetY, curvature: 0.35});
  const bend = draft ?? props.data?.bend;
  const labelX = centerX + (bend?.x ?? 0);
  const labelY = centerY + (bend?.y ?? 0);
  const curve = bend && bentCurve({x: props.sourceX, y: props.sourceY}, props.sourcePosition, {x: targetX, y: targetY}, props.targetPosition, {x: labelX, y: labelY});
  const path = curve
    ? `M ${props.sourceX},${props.sourceY} C ${curve[0].x},${curve[0].y} ${curve[1].x},${curve[1].y} ${labelX},${labelY} C ${curve[2].x},${curve[2].y} ${curve[3].x},${curve[3].y} ${targetX},${targetY}`
    : defaultPath;
  function draggedBend(event: React.PointerEvent): XYPosition | undefined {
    const start = dragStart.current;
    if (!start) return;
    const point = screenToFlowPosition({x: event.clientX, y: event.clientY});
    const limit = (value: number) => Math.max(-10000, Math.min(10000, value));
    return {x: limit(start.bend.x + point.x - start.pointer.x),
      y: limit(start.bend.y + point.y - start.pointer.y)};
  }
  return <>
    <BaseEdge id={props.id} path={path} style={props.style} markerEnd={props.markerEnd}
      label={props.label} labelX={labelX} labelY={labelY} labelStyle={{fill: '#554292'}} />
    {props.data?.remove && <path className="canvas-edge-drag nodrag nopan" d={path}
      fill="none" stroke="transparent" strokeWidth={20} pointerEvents="stroke"
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        dragStart.current = {
          pointer: screenToFlowPosition({x: event.clientX, y: event.clientY}),
          bend: bend ?? {x: 0, y: 0},
        };
      }}
      onPointerMove={event => {
        const next = draggedBend(event);
        const start = dragStart.current;
        if (next && start && (draft || Math.hypot(next.x - start.bend.x, next.y - start.bend.y) >= 3)) {
          setDraft(next);
        }
      }}
      onPointerUp={event => {
        const next = draggedBend(event);
        dragStart.current = null;
        setDraft(undefined);
        if (next && draft) props.data?.moveBend?.(next);
      }}
      onPointerCancel={() => {dragStart.current = null; setDraft(undefined);}} />}
    {props.selected && props.data?.remove && <EdgeLabelRenderer>
      <button type="button" className="canvas-edge-delete nodrag nopan"
        style={{transform: `translate(-50%, -50%) translate(${labelX + 28}px, ${labelY}px)`}}
        aria-label="이 연결 삭제" title="이 연결 삭제" onClick={event => {
          event.stopPropagation();
          props.data?.remove?.();
        }}>×</button>
    </EdgeLabelRenderer>}
    {props.data?.sparks && <Sparks path={path} />}
    {props.animated && <circle className="canvas-transfer-packet" r={6} fill="#14b897" stroke="#fff" strokeWidth={2} pointerEvents="none">
      <animateMotion path={path} dur="680ms" fill="freeze" />
    </circle>}
  </>;
}

const edgeTypes = {transfer: TransferEdge, sparks: SparksEdge};
const fitCanvasOptions = {padding: .12, maxZoom: 1};
const directionMarker = (color: string) => ({
  type: MarkerType.ArrowClosed, color, width: 22, height: 22, markerUnits: 'userSpaceOnUse',
});
const guideStroke = '#537a72';
const interviewGuideEdges = [
  {id: 'guide-input', source: 'survey', target: '0', sourceHandle: 'left', targetHandle: 'top',
    selectable: false, reconnectable: false, markerEnd: directionMarker(guideStroke),
    style: {stroke: guideStroke, strokeDasharray: '5 4'}},
  {id: 'guide-output', source: '0', target: 'interview', sourceHandle: 'right', targetHandle: 'left',
    selectable: false, reconnectable: false, markerEnd: directionMarker(guideStroke),
    style: {stroke: guideStroke, strokeDasharray: '5 4'}},
  {id: 'extract-guide', source: '0', target: '5', sourceHandle: 'bottom', targetHandle: 'left',
    selectable: false, reconnectable: false, markerEnd: directionMarker(guideStroke),
    style: {stroke: guideStroke, strokeDasharray: '5 4'}},
  {id: 'extract-transcript', source: 'interview', target: '5', sourceHandle: 'bottom', targetHandle: 'top',
    selectable: false, reconnectable: false, markerEnd: directionMarker(guideStroke),
    style: {stroke: guideStroke, strokeDasharray: '5 4'}},
] satisfies CanvasEdge[];
// Where each judgment comes from, drawn dashed like the rest of the fixed flow and never saved.
// Both judgments are orange, like their nodes.
const judgeStroke = {judge1: '#ea8a2f', judge2: '#ea8a2f'};
const judgeGuideEdges = [
  {id: 'judge-first', source: 'survey', target: 'judge1', sourceHandle: 'top', targetHandle: 'right',
    selectable: false, reconnectable: false, deletable: false, markerEnd: directionMarker(judgeStroke.judge1),
    style: {stroke: judgeStroke.judge1, strokeDasharray: '5 4'}},
  {id: 'judge-second', source: '1', target: 'judge2', sourceHandle: 'top', targetHandle: 'bottom',
    selectable: false, reconnectable: false, deletable: false, markerEnd: directionMarker(judgeStroke.judge2),
    style: {stroke: judgeStroke.judge2, strokeDasharray: '5 4'}},
  // Both judgments are what a person looks at in "과제 선정" before deciding.
  {id: 'judge-first-select', source: 'judge1', target: 'select', sourceHandle: 'right', targetHandle: 'left',
    selectable: false, reconnectable: false, deletable: false, markerEnd: directionMarker(judgeStroke.judge1),
    style: {stroke: judgeStroke.judge1, strokeDasharray: '5 4'}},
  {id: 'judge-second-select', source: 'judge2', target: 'select', sourceHandle: 'right', targetHandle: 'left',
    selectable: false, reconnectable: false, deletable: false, markerEnd: directionMarker(judgeStroke.judge2),
    style: {stroke: judgeStroke.judge2, strokeDasharray: '5 4'}},
] satisfies CanvasEdge[];
const nodeTypes = {workflow: WorkflowNode};
const order = ['1', '2', '3', 'r', 'approve', '4', 'p'];

// A join follows its latest input. Parallel branches can share a step.
export function workflowSteps(links: Pick<WorkflowLink, 'source' | 'target'>[]) {
  const pending = new Set(links.flatMap(({source, target}) => [source, target]));
  const steps = new Map<string, number>();
  let step = 1;
  while (pending.size) {
    const ready = [...pending].filter(id => links.every(({source, target}) =>
      target !== id || !pending.has(source)));
    if (!ready.length) break;
    for (const id of ready) {
      steps.set(id, step);
      pending.delete(id);
    }
    step++;
  }
  return steps;
}

export function WorkflowCanvas({tiles, definition, editable, focusConnections, active, handoff, selected, allowBackward = false, onSelect, onChange, onConnectionError, onDeleteAgents}: {
  // From the second round on, a link back to an earlier node carries the previous round's result.
  allowBackward?: boolean;
  tiles: WorkflowTile[]; active: string; handoff?: {target: string; sources: string[]}; selected: string;
  definition: WorkflowDefinition; editable: boolean; focusConnections: boolean;
  onSelect: (id: string, openSettings?: boolean) => void; onChange: (definition: WorkflowDefinition) => void;
  onConnectionError: (message: string) => void;
  onDeleteAgents: (ids: string[]) => void;
}) {
  const [nodes, , onNodesChange] = useNodesState<CanvasNode>(tiles.map(tile => {
    const index = order.indexOf(tile.id);
    const survey = definition.positions.survey ?? {x: 0, y: 0};
    const interview = definition.positions.interview ?? {x: 0, y: 145};
    return {id: tile.id, type: 'workflow', data: tile, ariaLabel: tile.title,
      deletable: false, position: definition.positions[tile.id] ?? (tile.id === '0'
        ? {x: survey.x - 260, y: survey.y + 72} : tile.id === 'judge1'
        // Until a person moves them, each judgment sits up and to the left of what it is made from, clear of the lines already there.
        ? {x: survey.x - 260, y: survey.y - 110} : tile.id === 'judge2'
        ? {x: (definition.positions['1']?.x ?? 235) - 150, y: (definition.positions['1']?.y ?? 73) - 168} : tile.id === '5'
        ? {x: interview.x - 130, y: interview.y + 215} : isPreviousRoundNode(tile.id)
        // Previous-round nodes line up to the left of questionnaire generation.
        ? {x: (definition.positions['0']?.x ?? survey.x - 260) - 250,
          y: (definition.positions['0']?.y ?? survey.y + 72) +
            tiles.filter(item => isPreviousRoundNode(item.id)).indexOf(tile) * 125} : index < 0
        ? {x: 0, y: tile.id === 'survey' ? 0 : 145}
        : {x: 235 + (index < 3 ? index : index < 6 ? 5 - index : 1) * 235,
          y: index < 3 ? 73 : index < 6 ? 265 : 455})};
  }));
  const selectedNodes = nodes.filter(node => node.selected);
  const selectedCount = selectedNodes.length;
  const visibleIds = new Set(tiles.map(tile => tile.id));
  const isVisibleLink = ({source, target}: Pick<WorkflowLink, 'source' | 'target'>) =>
    visibleIds.has(source) && visibleIds.has(target);
  const guideEdges = definition.interview_nodes === false ? [] : interviewGuideEdges.filter(isVisibleLink);
  // Kept apart from the guide lines above, so the step numbers of the workflow stay exactly as they were.
  const judgeEdges = definition.interview_nodes === false ? [] : judgeGuideEdges.filter(isVisibleLink);
  const steps = workflowSteps([...definition.links.filter(isVisibleLink), ...guideEdges]);
  const [reduceMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [shownStage, setShownStage] = useState('');
  useEffect(() => {
    if (!shownStage) return;
    const timer = window.setTimeout(() => setShownStage(''), 2400);
    return () => window.clearTimeout(timer);
  }, [shownStage]);
  const stageRows = stages.map(stage => {
    const mine = tiles.filter(tile => stageOf(tile.id) === stage.name);
    const work = mine.some(tile => !bringsMaterial(tile.id)) ? mine.filter(tile => !bringsMaterial(tile.id)) : mine;
    return {name: stage.name, ids: mine.map(tile => tile.id), done: work.length > 0 && work.every(tile => tile.tone === 'done'),
      busy: work.some(tile => tile.tone === 'running' || tile.tone === 'approval' || tile.tone === 'failed')};
  }).filter(stage => stage.ids.length);
  const currentStage = (stageRows.find(stage => stage.busy) ?? stageRows.find(stage => !stage.done))?.name;
  // "단계별 정렬" lines the nodes up under their stage for looking only: nothing is moved in the saved canvas,
  // so the arrangement a person made comes back when it is turned off.
  const [byStage, setByStage] = useState(() => {
    try { return localStorage.getItem('ax-canvas-by-stage') === '1'; } catch { return false; }
  });
  const columnOf = new Map<string, number>();
  stageRows.forEach((stage, column) => stage.ids.forEach(id => columnOf.set(id, column)));
  for (let pass = 0; pass < tiles.length; pass++) {
    // A node a person added sits with the node it takes its input from, or the one it feeds.
    for (const tile of tiles) {
      if (columnOf.has(tile.id)) continue;
      const near = definition.links.find(link => link.target === tile.id && columnOf.has(link.source))?.source
        ?? definition.links.find(link => link.source === tile.id && columnOf.has(link.target))?.target;
      if (near !== undefined) columnOf.set(tile.id, columnOf.get(near)!);
    }
  }
  // In the sorted view a judgment sits right under what it is made from, so the column reads in order:
  // 사전 인터뷰 설문 → 1차 판단, and 인터뷰 분석 → 2차 판단 → 과제 선정.
  const judgedFrom: Record<string, string> = {judge1: 'survey', judge2: '1'};
  const sortedStep = (id: string) => isJudgeNode(id) ? (steps.get(judgedFrom[id]) ?? 998) + .5 : steps.get(id) ?? 999;
  // A node tied to nothing yet starts in the stage the work is at, where a person is most likely to use it.
  const startColumn = Math.max(0, stageRows.findIndex(stage => stage.name === currentStage));
  const columns = stageRows.map((stage, column) => ({name: stage.name,
    ids: tiles.filter(tile => (columnOf.get(tile.id) ?? startColumn) === column)
      .sort((a, b) => sortedStep(a.id) - sortedStep(b.id)).map(tile => tile.id)}));
  const columnWidth = 400, rowHeight = 165, laneWidth = 372;
  // A node sits where a person last put it in this view; until then it lines up under its stage.
  const [stageDrag, setStageDrag] = useState<Record<string, XYPosition>>({});
  const stagePlace = new Map<string, XYPosition>();
  // A node a person put somewhere stays there; the others take the next free row of their stage, so none is laid on top of one already put.
  columns.forEach((item, column) => {
    const x = column * columnWidth + (laneWidth - 174) / 2;
    const put = item.ids.flatMap(id => { const place = stageDrag[id] ?? definition.stage_positions?.[id]; return place ? [place] : []; });
    let row = 0;
    for (const id of item.ids) {
      const place = stageDrag[id] ?? definition.stage_positions?.[id];
      // What comes after a node a person put in this stage goes under it, so the stage still reads in order.
      if (place) { stagePlace.set(id, place); if (Math.abs(place.x - x) < 194) row = Math.max(row, Math.ceil((place.y + 110) / rowHeight)); continue; }
      while (put.some(other => Math.abs(other.x - x) < 194 && Math.abs(other.y - row * rowHeight) < 110)) row++;
      stagePlace.set(id, {x, y: row * rowHeight});
      row++;
    }
  });
  const places = [...stagePlace.values()];
  const laneTop = Math.min(0, ...places.map(place => place.y)) - 78;
  // A stage reaches a little below its lowest node and no further, so a fitted board has no tall empty strip under it.
  const laneBottom = Math.max(0, ...places.map(place => place.y)) + rowHeight + 20;
  // Sorted, the whole board of stages is what gets centred, not only the nodes on it.
  const fitAll = useRef((_duration = 0) => {});
  fitAll.current = (duration = 0) => {
    if (byStage && columns.length) {
      void flow.current?.fitBounds({x: 0, y: laneTop, width: (columns.length - 1) * columnWidth + laneWidth, height: laneBottom - laneTop},
        {padding: .04, duration});
    } else void flow.current?.fitView({...fitCanvasOptions, duration});
  };
  useEffect(() => {
    try { localStorage.setItem('ax-canvas-by-stage', byStage ? '1' : '0'); } catch { /* the choice is only a convenience */ }
    // The nodes take their places first; then the view is fitted around them.
    const timer = window.setTimeout(() => fitAll.current(reduceMotion ? 0 : 320), 80);
    return () => window.clearTimeout(timer);
  }, [byStage, reduceMotion]);
  // Lines in the sorted view. A line goes from the side facing the other node (right to left across stages, down
  // within one). Where that would run through another node, or hug a node on the way down a stage, it is given a
  // bend: the smallest that clears every node in its way, on the side where it crosses fewer other lines. A bend a
  // person gives a line in this view is kept for this view (stage_bends) and drawn instead; the free layout's own
  // bends and ports are never touched.
  const nodeWidth = 174, nodeHeight = 92;
  type RoutePoint = {x: number; y: number};
  type Route = {sourceHandle: Position; targetHandle: Position; bend?: XYPosition};
  const portOf = (place: XYPosition, side: Position): RoutePoint => side === Position.Top ? {x: place.x + nodeWidth / 2, y: place.y}
    : side === Position.Bottom ? {x: place.x + nodeWidth / 2, y: place.y + nodeHeight}
    : side === Position.Left ? {x: place.x, y: place.y + nodeHeight / 2} : {x: place.x + nodeWidth, y: place.y + nodeHeight / 2};
  // The same curve React Flow draws (getBezierPath, curvature .35), and the one TransferEdge draws through a bend.
  const controlOffset = (distance: number) => distance >= 0 ? .5 * distance : .35 * 25 * Math.sqrt(-distance);
  const controlOf = (side: Position, from: RoutePoint, to: RoutePoint): RoutePoint => side === Position.Left ? {x: from.x - controlOffset(from.x - to.x), y: from.y}
    : side === Position.Right ? {x: from.x + controlOffset(to.x - from.x), y: from.y}
    : side === Position.Top ? {x: from.x, y: from.y - controlOffset(from.y - to.y)} : {x: from.x, y: from.y + controlOffset(to.y - from.y)};
  function routePoints(s: RoutePoint, sourceSide: Position, t: RoutePoint, targetSide: Position, bend?: XYPosition, count = 40) {
    const c1 = controlOf(sourceSide, s, t), c2 = controlOf(targetSide, t, s);
    const cubic = (u: number) => ({x: (1 - u) ** 3 * s.x + 3 * u * (1 - u) ** 2 * c1.x + 3 * u * u * (1 - u) * c2.x + u ** 3 * t.x,
      y: (1 - u) ** 3 * s.y + 3 * u * (1 - u) ** 2 * c1.y + 3 * u * u * (1 - u) * c2.y + u ** 3 * t.y});
    const points: RoutePoint[] = [];
    const centre = cubic(.5), through = bend && {x: centre.x + bend.x, y: centre.y + bend.y};
    const curve = through && bentCurve(s, sourceSide, t, targetSide, through);
    const part = (a: RoutePoint, b: RoutePoint, c: RoutePoint, d: RoutePoint, u: number) => ({
      x: (1 - u) ** 3 * a.x + 3 * u * (1 - u) ** 2 * b.x + 3 * u * u * (1 - u) * c.x + u ** 3 * d.x,
      y: (1 - u) ** 3 * a.y + 3 * u * (1 - u) ** 2 * b.y + 3 * u * u * (1 - u) * c.y + u ** 3 * d.y});
    for (let i = 0; i <= count; i++) {
      const u = i / count;
      points.push(!curve || !through ? cubic(u)
        : u < .5 ? part(s, curve[0], curve[1], through, u * 2) : part(through, curve[2], curve[3], t, u * 2 - 1));
    }
    return points;
  }
  // A node's room on the board, with its status above it and a little air around.
  const roomOf = (place: XYPosition) => ({left: place.x - 14, right: place.x + nodeWidth + 14, top: place.y - 30, bottom: place.y + nodeHeight + 14});
  function runsThrough(points: RoutePoint[], source: string, target: string) {
    for (const [id, place] of stagePlace) {
      if (id === source || id === target) continue;
      const room = roomOf(place);
      if (points.some(point => point.x > room.left && point.x < room.right && point.y > room.top && point.y < room.bottom)) return true;
    }
    return false;
  }
  function crossings(points: RoutePoint[], others: RoutePoint[][]) {
    const cross = (a: RoutePoint, b: RoutePoint, c: RoutePoint, d: RoutePoint) => {
      const side = (p: RoutePoint, q: RoutePoint, r: RoutePoint) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
      return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
    };
    let count = 0;
    for (const other of others) for (let i = 1; i < points.length; i++) for (let j = 1; j < other.length; j++) if (cross(points[i - 1], points[i], other[j - 1], other[j])) count++;
    return count;
  }
  function planRoutes(list: CanvasEdge[]) {
    const routes = new Map<string, Route>(), drawn = new Map<string, RoutePoint[]>();
    const lines = list.flatMap(edge => {
      const from = stagePlace.get(edge.source), to = stagePlace.get(edge.target);
      if (!from || !to || definition.stage_handles?.[edge.id]) return [];
      const across = to.x - from.x, down = to.y - from.y;
      const [sourceHandle, targetHandle] = across > 150 ? [Position.Right, Position.Left] : across < -150 ? [Position.Left, Position.Right]
        : down > 0 ? [Position.Bottom, Position.Top] : [Position.Top, Position.Bottom];
      const s = portOf(from, sourceHandle), t = portOf(to, targetHandle);
      drawn.set(edge.id, routePoints(s, sourceHandle, t, targetHandle, undefined, 20));
      return [{edge, sourceHandle, targetHandle, s, t}];
    });
    for (const {edge, sourceHandle, targetHandle, s, t} of lines) {
      routes.set(edge.id, {sourceHandle, targetHandle});
      if (!runsThrough(routePoints(s, sourceHandle, t, targetHandle), edge.source, edge.target)) continue;
      // Sideways from the straight line between the two ports, a little further each time, on both sides. A longer way
      // round through open space beats a shorter one that crosses other lines: each crossing counts as 80 more.
      const length = Math.max(1, Math.hypot(t.x - s.x, t.y - s.y)), normal = {x: -(t.y - s.y) / length, y: (t.x - s.x) / length};
      const others = [...drawn].filter(([id]) => id !== edge.id).map(([, points]) => points);
      let best: {bend: XYPosition; cost: number} | undefined;
      for (let reach = 40; reach <= 360 && (!best || reach < best.cost); reach += 20) {
        for (const amount of [reach, -reach]) {
          const bend = {x: normal.x * amount, y: normal.y * amount};
          if (runsThrough(routePoints(s, sourceHandle, t, targetHandle, bend), edge.source, edge.target)) continue;
          // all else equal, up rather than down and left rather than right
          const cost = reach + 80 * crossings(routePoints(s, sourceHandle, t, targetHandle, bend, 20), others) + (bend.y > 0 || bend.x > 0 ? 1 : 0);
          if (!best || cost < best.cost) best = {bend, cost};
        }
      }
      if (best) {
        routes.set(edge.id, {sourceHandle, targetHandle, bend: best.bend});
        drawn.set(edge.id, routePoints(s, sourceHandle, t, targetHandle, best.bend, 20));
      }
    }
    return routes;
  }
  // Worked out again only when a node or a line in this view changes, not on every frame of a drag elsewhere.
  const sortedRoutes = useRef<{key: string; routes: Map<string, Route>}>(undefined);
  function routeSorted(list: CanvasEdge[]) {
    const key = JSON.stringify([[...stagePlace], list.map(edge => edge.id), definition.stage_handles ?? null]);
    if (sortedRoutes.current?.key !== key) sortedRoutes.current = {key, routes: planRoutes(list)};
    const routes = sortedRoutes.current.routes;
    return list.map(edge => sortedEdge(edge, routes.get(edge.id)));
  }
  function sortedEdge(edge: CanvasEdge, route?: Route): CanvasEdge {
    const from = stagePlace.get(edge.source), to = stagePlace.get(edge.target);
    if (!from || !to) return edge;
    // A line that can be bent (one a person drew) keeps a bend given to it here for this view.
    const own = definition.stage_bends?.[edge.id];
    const moveBend = edge.data?.remove ? (bend: XYPosition) => onChange({...definition, stage_bends: {...definition.stage_bends, [edge.id]: bend}}) : undefined;
    const data = {remove: edge.data?.remove, moveBend};
    // A line whose ports a person picked in this view runs between those ports.
    // Drawn by TransferEdge, the fixed dashed lines too, so they can go round a node as well (they still cannot be dragged).
    const picked = definition.stage_handles?.[edge.id];
    if (picked) return {...edge, type: 'transfer', sourceHandle: picked.sourceHandle, targetHandle: picked.targetHandle, data: {...data, bend: own}};
    return {...edge, type: 'transfer', sourceHandle: route?.sourceHandle, targetHandle: route?.targetHandle, data: {...data, bend: own ?? route?.bend}};
  }
  const [nodeMenu, setNodeMenu] = useState<{ids: string[]; x: number; y: number}>();
  const [selectedEdge, setSelectedEdge] = useState('');
  const reconnectingEdge = useRef<string | null>(null);
  // A line always runs from the node where the drag started to the node where it was dropped,
  // even when the drag began on an input port.
  const startedOnInput = useRef(false);
  const dragStartsOnInput = () => startedOnInput.current && !reconnectingEdge.current;
  const [draggingConnection, setDraggingConnection] = useState(false);
  const [clickSource, setClickSource] = useState<{node: string; handle?: string}>();
  const canvas = useRef<HTMLDivElement>(null);
  const flow = useRef<ReactFlowInstance<CanvasNode, CanvasEdge> | null>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    let width = element.clientWidth;
    let height = element.clientHeight;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (width === element.clientWidth && height === element.clientHeight) return;
      width = element.clientWidth;
      height = element.clientHeight;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitAll.current());
    });
    observer.observe(element);
    return () => {observer.disconnect(); cancelAnimationFrame(frame);};
  }, []);
  const [dragSource, setDragSource] = useState<string>();
  const [landed, setLanded] = useState<WorkflowLink>();
  const [notice, setNotice] = useState<{text: string; key: number}>();
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(undefined), 3500);
    return () => window.clearTimeout(timeout);
  }, [notice]);
  function rejectConnection(message: string) {
    // The reason shows inside the canvas, so the page does not repeat it.
    onConnectionError('');
    setNotice({text: message, key: Date.now()});
  }
  const roundLinks = definition.round_links ?? [];
  const sourceId = dragSource ?? clickSource?.node;
  useEffect(() => {
    if (!landed) return;
    const timeout = window.setTimeout(() => setLanded(undefined), 900);
    return () => window.clearTimeout(timeout);
  }, [landed]);

  function isAllowed(source: string, target: string) {
    if (isPrototypeFeedback(source, target)) {
      return !reconnectingEdge.current && !definition.prototype_feedback;
    }
    const links = definition.links.filter(link => link.source + '-' + link.target !== reconnectingEdge.current);
    if (basicProblem(source, target)) return false;
    if (formsCycle({...definition, links}, source, target)) {
      return allowBackward && !reconnectingEdge.current && !isPreviousRoundNode(source) &&
        !roundLinks.some(link => link.source === source && link.target === target);
    }
    return !links.some(link => link.source === source && link.target === target);
  }

  // The ports of a line drawn in the sorted view are kept for that view; in the free layout the line takes the usual sides.
  const pickedPorts = (link: WorkflowLink) => link.sourceHandle && link.targetHandle ? {sourceHandle: link.sourceHandle, targetHandle: link.targetHandle} : undefined;
  // A sorted-view bend made for a line's old ports or nodes does not fit its new ones.
  const withoutStageBend = (id: string) => definition.stage_bends?.[id]
    ? {stage_bends: Object.keys(definition.stage_bends).length > 1 ? Object.fromEntries(Object.entries(definition.stage_bends).filter(([key]) => key !== id)) : null} : {};
  // Drawing again a line that is already there, between other ports, moves the line to those ports instead of refusing.
  function repoint(link: WorkflowLink) {
    const key = link.source + '-' + link.target, ports = pickedPorts(link);
    if (!ports || !definition.links.some(item => item.source + '-' + item.target === key)) return false;
    if (byStage) onChange({...definition, stage_handles: {...definition.stage_handles, [key]: ports}, ...withoutStageBend(key)});
    else onChange({...definition, links: definition.links.map(item => item.source + '-' + item.target === key ? {...item, ...ports} : item)});
    setLanded(link);
    onConnectionError('');
    setNotice({text: '선을 고른 점으로 옮겼습니다.', key: Date.now()});
    return true;
  }
  function addConnection(link: WorkflowLink) {
    const ports = byStage ? pickedPorts(link) : undefined;
    if (byStage) link = {source: link.source, target: link.target};
    setLanded(link);
    setNotice(undefined);
    onConnectionError('');
    if (isPrototypeFeedback(link.source, link.target)) {
      onChange({...definition, prototype_feedback: link});
    } else if (formsCycle(definition, link.source, link.target)) {
      onChange({...definition, round_links: [...roundLinks, link]});
      setNotice({text: '이전 회차의 결과를 이어받는 연결로 추가했습니다.', key: Date.now()});
    } else {
      onChange({...definition, links: [...definition.links, link],
        ...(ports ? {stage_handles: {...definition.stage_handles, [link.source + '-' + link.target]: ports}} : {})});
    }
  }
  function explainConnection(source: string, target: string) {
    if ((isPrototypeFeedback(source, target) && definition.prototype_feedback) ||
        roundLinks.some(link => link.source === source && link.target === target) ||
        definition.links.some(link => link.source === source && link.target === target)) {
      rejectConnection('이미 연결된 노드입니다.');
      return;
    }
    rejectConnection(basicProblem(source, target) ?? (formsCycle(definition, source, target)
      ? '1차에서는 앞 단계로 되돌아가는 연결을 만들 수 없습니다. 다음 회차를 생성한 뒤 그 회차 캔버스에서 연결하세요.'
      : '대상 노드나 입력 포트 위에 선을 놓으세요.'));
  }
  function removeLinks(ids: string[]) {
    if (!editable) return;
    onChange({...definition,
      ...(ids.includes('feedback:p-1') ? {prototype_feedback: false} : {}),
      ...(ids.some(id => id.startsWith('round:'))
        ? {round_links: roundLinks.filter(link => !ids.includes('round:' + link.source + '-' + link.target))} : {}),
      links: definition.links.filter(link => !ids.includes(link.source + '-' + link.target)),
      ...(definition.stage_handles && ids.some(id => definition.stage_handles?.[id])
        ? {stage_handles: Object.fromEntries(Object.entries(definition.stage_handles).filter(([id]) => !ids.includes(id)))} : {}),
      ...(definition.stage_bends && ids.some(id => definition.stage_bends?.[id])
        ? {stage_bends: Object.fromEntries(Object.entries(definition.stage_bends).filter(([id]) => !ids.includes(id)))} : {})});
    setSelectedEdge('');
  }
  const finishConnection: NonNullable<React.ComponentProps<typeof ReactFlow<CanvasNode, CanvasEdge>>['onConnectEnd']> =
    (event, connection) => {
        setDraggingConnection(false);
        setDragSource(undefined);
        if (connection.isValid) setClickSource(undefined);
        startedOnInput.current = false;
        if (connection.isValid || reconnectingEdge.current) return;
        const from = connection.fromHandle;
        const point = 'changedTouches' in event ? event.changedTouches[0] : event;
        const card = point && document.elementFromPoint(point.clientX, point.clientY)?.closest<HTMLElement>('.react-flow__node');
        const targetId = card?.dataset.id;
        if (editable && from && point && card && targetId && canvas.current?.contains(card) &&
            isAllowed(from.nodeId, targetId)) {
          let closest: HTMLElement | undefined;
          let distance = Infinity;
          for (const port of card.querySelectorAll<HTMLElement>('.react-flow__handle.target')) {
            const bounds = port.getBoundingClientRect();
            const next = Math.hypot(point.clientX - bounds.left - bounds.width / 2,
              point.clientY - bounds.top - bounds.height / 2);
            if (next < distance) {
              distance = next;
              closest = port;
            }
          }
          if (closest) {
            setClickSource(undefined);
            addConnection({source: from.nodeId, target: targetId,
              sourceHandle: from.id, targetHandle: closest.dataset.portId});
            return;
          }
        }
        const to = connection.toHandle;
        if (editable && from && to && !reconnectingEdge.current && repoint(from.type === 'target'
          ? {source: to.nodeId, sourceHandle: to.id, target: from.nodeId, targetHandle: from.id}
          : {source: from.nodeId, sourceHandle: from.id, target: to.nodeId, targetHandle: to.id})) return;
        if (from && to) {
          explainConnection(from.nodeId, to.nodeId);
        } else if (from && targetId) {
          explainConnection(from.nodeId, targetId);
        }
    };

  // Every connection is drawn the same way, including links that carry a previous round's result.
  function linkEdge(link: WorkflowLink, id: string, reconnectable: boolean,
    moveBend: (bend: XYPosition) => void, fallback?: {source: Position; target: Position}): CanvasEdge {
    const {source, target} = link;
    const transferring = reconnectable && target === handoff?.target && handoff.sources.includes(source);
    const complete = tiles.find(tile => tile.id === target)?.tone === 'done';
    const edgeSelected = selectedEdge === id;
    const emphasized = focusConnections && (source === selected || target === selected);
    const stroke = edgeSelected ? '#3b57a3' : transferring || complete ? '#19745e' : '#526873';
    return {id, source, target,
      sourceHandle: link.sourceHandle ?? fallback?.source ?? outputSide(source),
      targetHandle: link.targetHandle ?? fallback?.target ?? inputSide(target),
      type: 'transfer',
      className: landed?.source === source && landed.target === target ? 'canvas-edge-landed' : undefined,
      deletable: editable, data: {
        remove: editable ? () => removeLinks([id]) : undefined,
        bend: link.bendX != null && link.bendY != null ? {x: link.bendX, y: link.bendY} : undefined,
        moveBend,
      },
      selected: edgeSelected, reconnectable: reconnectable && editable && edgeSelected,
      animated: transferring && !reduceMotion,
      markerEnd: directionMarker(stroke),
      style: {stroke,
        strokeWidth: transferring ? 4 : emphasized || edgeSelected ? 3 : 2}};
  }
  const edges: CanvasEdge[] = definition.links.map(link => linkEdge(link, link.source + '-' + link.target, true,
    bend => onChange({...definition, links: definition.links.map(item =>
      item.source === link.source && item.target === link.target ? {...item, bendX: bend.x, bendY: bend.y} : item)})));
  const feedback = definition.prototype_feedback;
  if (feedback && visibleIds.has('p') && visibleIds.has('1')) {
    edges.push(linkEdge({...feedback, source: 'p', target: '1'}, 'feedback:p-1', false,
      bend => onChange({...definition, prototype_feedback: {...feedback, bendX: bend.x, bendY: bend.y}}),
      {source: Position.Left, target: Position.Bottom}));
  }
  for (const link of roundLinks.filter(isVisibleLink)) {
    edges.push(linkEdge(link, 'round:' + link.source + '-' + link.target, false,
      bend => onChange({...definition, round_links: roundLinks.map(item =>
        item === link ? {...item, bendX: bend.x, bendY: bend.y} : item)})));
  }
  function clickPort(event: React.MouseEvent<HTMLDivElement>) {
    if (!editable || !(event.target instanceof Element)) return;
    const port = event.target.closest<HTMLElement>('.react-flow__handle');
    const nodeId = port?.dataset.nodeid;
    if (!port || !nodeId) return;
    event.stopPropagation();
    if (port.classList.contains('source')) {
      setClickSource({node: nodeId, handle: port.dataset.portId});
      return;
    }
    if (!clickSource) return;
    setClickSource(undefined);
    if (!isAllowed(clickSource.node, nodeId)) {
      if (!repoint({source: clickSource.node, sourceHandle: clickSource.handle, target: nodeId, targetHandle: port.dataset.portId}))
        explainConnection(clickSource.node, nodeId);
    } else {
      addConnection({source: clickSource.node, target: nodeId,
        sourceHandle: clickSource.handle, targetHandle: port.dataset.portId});
    }
  }
  // The judgment nodes belong to the canvas and are left out of what is deleted.
  function removeNodes(ids: string[]) {
    const mine = ids.filter(id => !isJudgeNode(id));
    if (mine.length < ids.length) setNotice({text: '판단 노드는 점수를 보여 주는 고정된 노드라 지울 수 없습니다.', key: Date.now()});
    if (mine.length) onDeleteAgents(mine);
  }
  function openNodeMenu(event: React.MouseEvent, ids: string[]) {
    if (!ids.length) return;
    event.preventDefault();
    const bounds = canvas.current?.getBoundingClientRect();
    if (!bounds) return;
    setNodeMenu({ids,
      x: Math.max(0, Math.min(event.clientX - bounds.left, bounds.width - 202)),
      y: Math.max(0, Math.min(event.clientY - bounds.top, bounds.height - 116)),
    });
  }

  // While a node runs, the canvas turns to it: the view moves to it, the rest fades back, and a bar says what runs and for how long.
  // When it ends, the bar says so for a few seconds and the node flashes green. Only what is drawn changes, never the saved canvas.
  const running = tiles.filter(tile => tile.tone === 'running');
  const runningKey = running.map(tile => tile.id).join(',');
  const liveIds = new Set([...running.map(tile => tile.id), ...(handoff ? [handoff.target, ...handoff.sources] : [])]);
  const startedAt = useRef(new Map<string, number>());
  const lastTone = useRef(new Map<string, string>());
  const [finished, setFinished] = useState<{id: string; title: string; ms: number; ok: boolean; key: number}>();
  const [, setTick] = useState(0);
  useEffect(() => {
    const now = Date.now();
    for (const tile of tiles) {
      const before = lastTone.current.get(tile.id);
      if (tile.tone === 'running' && before !== 'running') startedAt.current.set(tile.id, now);
      if (before === 'running' && tile.tone !== 'running') {
        const start = startedAt.current.get(tile.id) ?? now;
        startedAt.current.delete(tile.id);
        if (tile.tone === 'done' || tile.tone === 'failed')
          setFinished({id: tile.id, title: tile.title, ms: now - start, ok: tile.tone === 'done', key: now});
      }
      lastTone.current.set(tile.id, tile.tone);
    }
  }, [tiles]);
  // A node doing AI work opens its "workroom": the view dives into the node and the room fills the canvas.
  // A person can step back out to the canvas with "캔버스 보기"; the room stays closed for that run.
  const stagedId = running.find(tile => sceneKind(tile.id))?.id ?? '';
  const [roomClosed, setRoomClosed] = useState('');
  const roomOpen = Boolean(stagedId) && roomClosed !== stagedId;
  useEffect(() => { if (!runningKey) setRoomClosed(''); }, [runningKey]);
  const runningNow = useRef('');
  runningNow.current = runningKey;
  // Where the view was before the dive, so stepping back out returns to the size the person was reading at,
  // not to the whole canvas made small.
  const viewBeforeRun = useRef<{x: number; y: number; zoom: number} | undefined>(undefined);
  function stepBack(duration: number) {
    const view = viewBeforeRun.current;
    if (view) void flow.current?.setViewport(view, {duration});
    else fitAll.current(duration);
  }
  useEffect(() => {
    if (!runningKey) return;
    if (!viewBeforeRun.current && flow.current) viewBeforeRun.current = flow.current.getViewport();
    const timer = window.setInterval(() => setTick(count => count + 1), 1000);
    // Waits a moment so a node that has just appeared has its size before the view moves to it.
    const move = window.setTimeout(() => void flow.current?.fitView(stagedId && !reduceMotion
      ? (canvas.current?.clientWidth ?? 0) >= 720
        // The camera comes in close enough to read, but keeps what feeds the node and where it goes next in view.
        ? {nodes: [stagedId, ...inputsOf(stagedId), ...nextOf(stagedId)].map(id => ({id})), padding: '170px', minZoom: .7, maxZoom: 1.15, duration: 900}
        : {nodes: [{id: stagedId}], padding: .05, maxZoom: 2.4, duration: 900}
      : {nodes: runningKey.split(',').map(id => ({id})), padding: 1.2, maxZoom: 1, duration: reduceMotion ? 0 : 450}), 60);
    return () => {window.clearInterval(timer); window.clearTimeout(move);};
  }, [runningKey, stagedId, reduceMotion]);
  useEffect(() => {
    if (!finished) return;
    const timer = window.setTimeout(() => setFinished(undefined), 5000);
    // Done: the view steps back out to the whole canvas, and the finished paper flies on to the node that takes it next.
    let fly = 0;
    if (sceneKind(finished.id) && !runningNow.current) {
      const next = nextOf(finished.id)[0];
      // With somewhere to go next, the view shows the finished node and that next node at a readable size;
      // otherwise it returns to where the person was before the run.
      if (finished.ok && next) void flow.current?.fitView({nodes: [{id: finished.id}, {id: next}], padding: .35, minZoom: .8, maxZoom: 1,
        duration: reduceMotion ? 0 : 700});
      else stepBack(reduceMotion ? 0 : 700);
      viewBeforeRun.current = undefined;
      if (finished.ok && next && !reduceMotion) fly = window.setTimeout(() => flyPaper(finished.id, next), 760);
    }
    return () => {window.clearTimeout(timer); window.clearTimeout(fly);};
  }, [finished]);
  function flyPaper(from: string, to: string) {
    const box = canvas.current?.getBoundingClientRect();
    const at = (id: string) => canvas.current?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
    const a = at(from), b = at(to);
    if (!box || !a || !b || !canvas.current) return;
    const paper = document.createElement('i');
    paper.className = 'canvas-fly-paper';
    paper.setAttribute('aria-hidden', 'true');
    canvas.current.append(paper);
    const x1 = a.left + a.width / 2 - box.left - 17, y1 = a.top + a.height / 2 - box.top - 21;
    const x2 = b.left + b.width / 2 - box.left - 17, y2 = b.top + b.height / 2 - box.top - 21;
    const lift = Math.min(y1, y2) - 70;
    paper.animate([
      {transform: `translate(${x1}px, ${y1}px) scale(.5)`, opacity: 0},
      {transform: `translate(${x1}px, ${y1 - 30}px) scale(1.25) rotate(-8deg)`, opacity: 1, offset: .2},
      {transform: `translate(${(x1 + x2) / 2}px, ${lift}px) scale(1.1) rotate(6deg)`, opacity: 1, offset: .6},
      {transform: `translate(${x2}px, ${y2}px) scale(.6)`, opacity: .9},
    ], {duration: 1200, easing: 'cubic-bezier(.5,0,.3,1)'}).onfinish = () => paper.remove();
  }
  const elapsed = (ms: number) => {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    return seconds < 60 ? `${seconds}초` : `${Math.floor(seconds / 60)}분 ${String(seconds % 60).padStart(2, '0')}초`;
  };
  const runLabel = (tile: {id: string; title: string}) => {
    const step = steps.get(tile.id);
    return (step === undefined ? '' : step + ' · ') + tile.title;
  };
  // The stage card follows the first running node that does AI work; people's steps (approval) keep only their halo.
  const staged = running.find(tile => sceneKind(tile.id));
  const stagedMs = staged ? Date.now() - (startedAt.current.get(staged.id) ?? Date.now()) : 0;
  const stagedLines = staged ? sceneLines[sceneKind(staged.id)!] : [];
  const stagedLine = stagedLines[Math.min(stagedLines.length - 1, Math.floor(stagedMs / 8000))];
  // Lines that bring material into a running node carry sparks toward it.
  const feeding = (target: string) => running.some(tile => tile.id === target) && Boolean(sceneKind(target));
  // The console under the canvas tells, a line at a time, what the canvas already knows about the run:
  // when it began, what goes in, how long it has been writing and where the result goes next.
  const titleOf = (id: string) => tiles.find(tile => tile.id === id)?.title ?? id;
  const shownEdges = [...edges, ...guideEdges, ...judgeEdges];
  function inputsOf(id: string) {
    return [...new Set(shownEdges.filter(edge => edge.target === id && !isJudgeNode(edge.source)).map(edge => edge.source))];
  }
  function nextOf(id: string) {
    return [...new Set(shownEdges.filter(edge => edge.source === id && !isJudgeNode(edge.target)).map(edge => edge.target))];
  }
  const consoleLines = (() => {
    const subject = staged ?? (finished && sceneKind(finished.id) ? finished : undefined);
    if (!subject) return [];
    const inputs = inputsOf(subject.id).map(titleOf);
    const next = nextOf(subject.id).map(titleOf);
    if (!staged && finished) return [finished.ok ? `결과를 저장했어요 · ${elapsed(finished.ms)}` : `실행하지 못했어요 · ${elapsed(finished.ms)}`,
      ...(finished.ok && next.length ? [`다음 차례: ${next.join(', ')}`] : [])];
    const began = new Date(Date.now() - stagedMs);
    return [`시작 · ${String(began.getHours()).padStart(2, '0')}:${String(began.getMinutes()).padStart(2, '0')}`,
      inputs.length ? `받은 자료 ${inputs.length}개 · ${inputs.join(', ')}` : '받은 자료 · 이 노드의 설정과 첨부',
      `AI가 결과를 쓰는 중 · ${elapsed(stagedMs)}`,
      ...(next.length ? [`끝나면 넘어갈 곳 · ${next.join(', ')}`] : [])];
  })();
  // What feeds the working node and what takes its result stay bright while the rest of the canvas steps back.
  const nearIds = new Set(staged ? [...inputsOf(staged.id), ...nextOf(staged.id)] : []);
  // On a wide canvas the room opens in the node's own place, as the node grown large, so the nodes around it stay
  // in view at their normal size and the glowing lines run into it. On a phone it covers the canvas instead.
  const roomAt = (() => {
    if (!staged || (canvas.current?.clientWidth ?? 0) < 720) return undefined;
    const node = flow.current?.getInternalNode(staged.id);
    if (!node) return undefined;
    const place = byStage ? stagePlace.get(staged.id) : undefined;
    const at = place ?? node.internals.positionAbsolute;
    return {x: at.x + (node.measured.width ?? 174) / 2, y: at.y + (node.measured.height ?? 88) / 2};
  })();
  function room(card: boolean) {
    if (!staged) return null;
    return <div className={'canvas-room nodrag nopan nowheel' + (card ? ' is-card' : '')} role="group" aria-label={staged.title + ' 작업실'}>
      {!card && <div className="canvas-room-inputs" aria-label="들어오는 자료">
        {(inputsOf(staged.id).length ? inputsOf(staged.id).map(titleOf) : ['노드 설정과 첨부']).map(name =>
          <div key={name} className="canvas-room-input"><span>{name}</span>
            <i className="canvas-room-wire" aria-hidden="true">{[0, 1, 2, 3, 4].map(index => <b key={index} style={{animationDelay: index * .24 + 's'}} />)}</i></div>)}
      </div>}
      <div className="canvas-room-art"><RunScene kind={sceneKind(staged.id)!} /></div>
      <div className="canvas-room-info">
        <small>{(steps.get(staged.id) === undefined ? '' : steps.get(staged.id) + '단계 · ') + (running.length > 1 ? `함께 실행 중 ${running.length}개` : '실행 중')}</small>
        <h3>{staged.title}</h3>
        <span className="canvas-run-say" aria-hidden="true">{stagedLine}</span>
        <span className="canvas-run-time" aria-hidden="true">{elapsed(stagedMs)}</span>
        <ol className="canvas-room-feed" aria-hidden="true">
          {consoleLines.slice(0, Math.min(consoleLines.length, Math.floor(stagedMs / 3000) + 1)).map(text => <li key={text.split(' · ')[0]}>› {text}</li>)}
        </ol>
        <span className="canvas-room-actions">
          <button type="button" onClick={() => {setRoomClosed(staged.id); stepBack(reduceMotion ? 0 : 500);}}>캔버스 보기</button>
          <button type="button" onClick={() => onSelect(staged.id)}>노드 설정</button>
        </span>
      </div>
    </div>;
  }
  const consoleIndex = consoleLines.length ? (staged ? Math.floor(stagedMs / 3000) : 0) % consoleLines.length : 0;

  return <div ref={canvas} className="workflow-canvas" tabIndex={0} aria-label="에이전트 노드 캔버스" onClickCapture={clickPort}
    onKeyDown={event => {
      if (event.key === 'Escape') {
        setNodeMenu(undefined);
        if (roomOpen) {setRoomClosed(stagedId); stepBack(reduceMotion ? 0 : 500);}
      }
      if (event.key !== 'Delete') return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (selectedEdge && event.target instanceof Element && event.target.closest('.react-flow__edge.selected')) {
        event.preventDefault();
        removeLinks([selectedEdge]);
      } else if (editable && selectedNodes.length) {
        event.preventDefault();
        removeNodes(selectedNodes.map(node => node.id));
      }
    }}
    data-connecting={Boolean(clickSource) || draggingConnection} data-editable={editable} data-by-stage={byStage}
    data-running={running.length > 0}>
    {stageRows.length > 1 && <div className="canvas-stage-bar"><ol className="canvas-stages" aria-label="진행 단계">
      {stageRows.map((stage, index) => <li key={stage.name}>
        <button type="button" className="nodrag nopan" data-state={stage.done ? 'done' : stage.name === currentStage ? 'current' : 'todo'}
          aria-current={stage.name === currentStage ? 'step' : undefined}
          title={stage.name + ' 단계의 노드 보기'} onClick={() => {
            setShownStage(stage.name);
            void flow.current?.fitView({nodes: stage.ids.map(id => ({id})), padding: .6, maxZoom: 1, duration: reduceMotion ? 0 : 320});
          }}>
          <b aria-hidden="true">{stage.done ? '✓' : index + 1}</b>{stage.name}
          <span className="sr-only">{stage.done ? ' 완료' : stage.name === currentStage ? ' 진행 중' : ' 남음'}</span>
        </button>
      </li>)}
    </ol>
    <button type="button" className="canvas-stage-sort nodrag nopan" aria-pressed={byStage}
      title={byStage ? '직접 놓은 자리로 돌아가기' : '노드를 단계 아래에 줄 세워 보기. 직접 놓은 자리는 바뀌지 않습니다.'}
      onClick={() => {setSelectedEdge(''); setClickSource(undefined); setByStage(!byStage);}}>단계별 정렬</button></div>}
    <ReactFlow<CanvasNode, CanvasEdge> nodes={nodes.map(node => {
      const tile = tiles.find(item => item.id === node.id) ?? node.data;
      const step = steps.get(node.id);
      const place = byStage ? stagePlace.get(node.id) : undefined;
      return {...node, ...(place ? {position: place} : {}), className: liveIds.has(node.id) ? 'is-live' : nearIds.has(node.id) ? 'is-near'
        : finished?.ok && finished.id === node.id ? 'just-done' : undefined,
        ariaLabel: step === undefined ? tile.title : `${step}단계 ${tile.title}`, data: {
        ...tile, step, stage: stageOf(node.id), stageOn: Boolean(shownStage) && stageOf(node.id) === shownStage,
        inspected: selectedCount === 0 && node.id === selected,
        openSettings: () => {setNodeMenu(undefined); onSelect(node.id, true);},
        ...(handoff?.target === node.id ? {tone: 'receiving', status: '결과 받는 중'} : {}),
        connectionTarget: Boolean(sourceId && isAllowed(sourceId, node.id)),
        landedPort: landed?.target === node.id ? landed.targetHandle : undefined,
      }};
    })}
      edges={(byStage ? routeSorted([...edges, ...guideEdges, ...judgeEdges]) : [...edges, ...guideEdges, ...judgeEdges]).map(edge =>
        !running.some(tile => tile.id === edge.source || tile.id === edge.target) ? edge
          : {...edge, className: ['className' in edge ? edge.className : '', 'is-live', feeding(edge.target) ? 'is-feeding' : ''].filter(Boolean).join(' '),
            ...(!feeding(edge.target) || reduceMotion ? {} : 'type' in edge && edge.type === 'transfer'
              ? {data: {...edge.data, sparks: true}} : {type: 'sparks' as const})} as CanvasEdge)} edgeTypes={edgeTypes} nodeTypes={nodeTypes} onNodesChange={changes => {
        if (!byStage) return onNodesChange(changes);
        // Dragging in the sorted view moves the node in this view only; its place in the free layout stays.
        const moved = changes.flatMap(change => change.type === 'position' && change.position ? [[change.id, change.position] as const] : []);
        if (moved.length) setStageDrag(current => ({...current, ...Object.fromEntries(moved)}));
        onNodesChange(changes.filter(change => change.type !== 'position'));
      }}
      onNodeClick={(_, node) => {
        setNodeMenu(undefined);
        if (editable && clickSource) {
          setClickSource(undefined);
          if (isAllowed(clickSource.node, node.id)) {
            addConnection({source: clickSource.node, sourceHandle: clickSource.handle,
              target: node.id, targetHandle: inputSide(node.id)});
          } else {
            explainConnection(clickSource.node, node.id);
          }
          return;
        }
        onSelect(node.id);
      }}
      onNodeContextMenu={(event, node) => openNodeMenu(event,
        node.selected ? selectedNodes.map(item => item.id) : [node.id])}
      onSelectionContextMenu={(event, selection) => openNodeMenu(event, selection.map(node => node.id))}
      onNodeDragStop={(_, node, movedNodes) => {
        const moved = Object.fromEntries((movedNodes.length ? movedNodes : [node]).map(item => [item.id, item.position]));
        onChange(byStage ? {...definition, stage_positions: {...definition.stage_positions, ...moved}}
          : {...definition, positions: {...definition.positions, ...moved}});
      }}
      onEdgeClick={(_, edge) => {
        if (edge.selectable !== false) return setSelectedEdge(edge.id);
        // A dashed line is part of the fixed flow. Saying so beats a click that does nothing.
        setNotice({text: '점선은 고정된 흐름이라 바꿀 수 없습니다. 실선만 긋거나 지울 수 있습니다.', key: Date.now()});
      }}
      onPaneClick={() => {setNodeMenu(undefined); setSelectedEdge(''); setClickSource(undefined);}}
      isValidConnection={({source, target}) => dragStartsOnInput() ? isAllowed(target, source) : isAllowed(source, target)}
      onReconnectStart={(_, edge, handleType) => {
        setDragSource(handleType === 'target' ? edge.source : undefined);
        reconnectingEdge.current = edge.id;
        setClickSource(undefined);
        setDraggingConnection(true);
      }}
      onReconnect={(edge, connection) => {
        const handles = {...definition.stage_handles}, ports = pickedPorts(connection);
        if (byStage) { delete handles[edge.id]; if (ports) handles[connection.source + '-' + connection.target] = ports; }
        const bends = byStage ? withoutStageBend(edge.id) : {};
        onChange({...definition, links: definition.links.map(link =>
          link.source + '-' + link.target !== edge.id ? link : !byStage ? {...link, ...connection}
            : connection.source === link.source && connection.target === link.target ? link
            : {source: connection.source, target: connection.target}),
          ...(byStage ? {stage_handles: Object.keys(handles).length ? handles : null} : {}), ...bends});
        setSelectedEdge(connection.source + '-' + connection.target);
        setLanded(connection);
      }}
      onReconnectEnd={() => {
        reconnectingEdge.current = null;
        setDragSource(undefined);
        setDraggingConnection(false);
      }}
      onConnect={connection => addConnection(dragStartsOnInput()
        ? {source: connection.target, sourceHandle: connection.targetHandle,
          target: connection.source, targetHandle: connection.sourceHandle}
        : connection)}
      connectOnClick={false}
      onConnectStart={(_, {nodeId, handleType}) => {startedOnInput.current = handleType === 'target'; setClickSource(undefined); setDraggingConnection(true); setDragSource(nodeId ?? undefined);}}
      onConnectEnd={finishConnection}
      nodesDraggable={editable} nodesConnectable={editable} edgesReconnectable={editable} reconnectRadius={19} connectionRadius={40}
      connectionLineType={ConnectionLineType.Bezier} connectionLineStyle={{stroke: '#3b72df', strokeWidth: 2.5}}
      onInit={instance => {flow.current = instance; window.setTimeout(() => fitAll.current(), 120);}}
      selectionKeyCode="Shift" selectionMode={SelectionMode.Full} panOnDrag
      onSelectionEnd={() => canvas.current?.focus({preventScroll: true})}
      deleteKeyCode={null} fitView={!byStage} fitViewOptions={fitCanvasOptions} minZoom={.12} maxZoom={2}
      preventScrolling={false} zoomOnScroll={false} zoomActivationKeyCode="Control"
      aria-label={active ? '실행 중인 에이전트 노드 캔버스' : '에이전트 노드 캔버스'}>
      {tiles.length === 0 && <div className="canvas-connection-hint">
        에이전트를 추가하거나 아래 채팅에서 워크플로우를 만들어 보세요.
      </div>}
      <Background gap={18} color="var(--app-line)" />
      {byStage && <ViewportPortal>
        {columns.map((item, column) => <div key={item.name} className="canvas-stage-column" data-current={item.name === currentStage}
          style={{transform: `translate(${column * columnWidth}px, ${laneTop}px)`, width: laneWidth, height: laneBottom - laneTop}}>
          <b>{item.name}</b>
        </div>)}
      </ViewportPortal>}
      {/* The fit button is the canvas's own. Sorted, it centres the whole board of stages; React Flow's own button would
          fit the nodes alone, and a moment later, over this one. */}
      <Controls showInteractive={false} showFitView={false}>
        <ControlButton className="react-flow__controls-fitview" onClick={() => fitAll.current(reduceMotion ? 0 : 240)} title="화면에 맞추기" aria-label="화면에 맞추기">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 30" aria-hidden="true"><path d="M3.692 4.63c0-.53.4-.938.939-.938h5.215V0H4.708C2.13 0 0 2.054 0 4.63v5.216h3.692V4.631zM27.354 0h-5.2v3.692h5.17c.53 0 .984.4.984.939v5.215H32V4.631A4.624 4.624 0 0027.354 0zm.954 24.83c0 .532-.4.94-.939.94h-5.215v3.768h5.215c2.577 0 4.631-2.13 4.631-4.707v-5.139h-3.692v5.139zm-23.677.94c-.531 0-.939-.4-.939-.94v-5.138H0v5.139c0 2.577 2.13 4.707 4.708 4.707h5.138V25.77H4.631z" /></svg>
        </ControlButton>
      </Controls>
      {guideEdges.length > 0 && <ul className="canvas-legend" aria-label="연결선 종류">
        <li><svg width="28" height="8" aria-hidden="true"><line x1="1" y1="4" x2="27" y2="4" /></svg>바꿀 수 있는 연결</li>
        <li><svg width="28" height="8" aria-hidden="true" data-fixed="true"><line x1="1" y1="4" x2="27" y2="4" /></svg>고정된 흐름</li>
      </ul>}
      {notice && !dragSource && !clickSource && <div key={notice.key} className="canvas-connection-hint" data-tone="notice" role="alert">
        {notice.text}
      </div>}
      {staged && roomOpen && (roomAt ? <ViewportPortal>
        <div className="canvas-room-anchor" style={{transform: `translate(${roomAt.x}px, ${roomAt.y}px)`}}>{room(true)}</div>
      </ViewportPortal> : room(false))}
      {((staged && !roomOpen) || (!staged && finished && sceneKind(finished.id))) && <div className="canvas-run-stage nodrag nopan"
        data-state={staged ? 'running' : finished?.ok ? 'done' : 'failed'}>
        {staged ? <>
          <div className="canvas-run-scene"><RunScene kind={sceneKind(staged.id)!} /></div>
          <div className="canvas-run-copy">
            <b>{running.length > 1 ? `${runLabel(staged)} 외 ${running.length - 1}개` : runLabel(staged)}</b>
            <span className="canvas-run-say" aria-hidden="true">{stagedLine}</span>
            <span className="canvas-run-meta"><span className="canvas-run-time" aria-hidden="true">{elapsed(stagedMs)}</span>
              <button type="button" onClick={() => {
                void flow.current?.fitView({nodes: [{id: staged.id}], padding: 1.2, maxZoom: 1, duration: reduceMotion ? 0 : 320});
                onSelect(staged.id);
              }}>노드 보기</button></span>
          </div>
        </> : finished && <>
          <div className="canvas-run-scene canvas-run-result" aria-hidden="true">
            {finished.ok
              ? <svg viewBox="0 0 48 48" width="56" height="56"><circle cx="24" cy="24" r="22" /><path d="M14 24.5 21 31l13-14" /></svg>
              : <svg viewBox="0 0 48 48" width="56" height="56"><circle cx="24" cy="24" r="22" /><path d="M24 13v14M24 34v.5" /></svg>}
          </div>
          <div className="canvas-run-copy">
            <b>{runLabel(finished)}</b>
            <span className="canvas-run-say">{finished.ok ? '다 만들었어요' : '실행하지 못했어요'}</span>
            <span className="canvas-run-meta"><span className="canvas-run-time">{elapsed(finished.ms)}</span>
              <button type="button" onClick={() => onSelect(finished.id)}>{finished.ok ? '결과 보기' : '이유 보기'}</button></span>
          </div>
        </>}
      </div>}
      {consoleLines.length > 0 && !(staged && roomOpen) && <div className="canvas-run-console" data-state={staged ? 'running' : finished?.ok ? 'done' : 'failed'} aria-hidden="true">
        <span className="canvas-run-eq">{[0, 1, 2, 3].map(index => <i key={index} style={{animationDelay: [0, .2, .4, .1][index] + 's'}} />)}</span>
        <b>{staged ? staged.title : finished?.title}</b>
        <span className="canvas-run-lines"><span key={consoleIndex + consoleLines[consoleIndex]} className="canvas-run-line">› {consoleLines[consoleIndex]}</span></span>
      </div>}
      {/* Said once when a run starts or ends; the ticking time above is left out so a screen reader is not interrupted every second. */}
      <p className="sr-only" role="status">{running.length ? running.map(tile => tile.title).join(', ') + ' 실행 중'
        : finished ? `${finished.title} ${finished.ok ? '완료' : '실패'}` : ''}</p>
      {dragSource && <div className="canvas-connection-hint" role="status">파란 테두리의 노드 위에 놓으면 연결됩니다.</div>}
      {clickSource && editable && <div className="canvas-connection-hint" role="status">
        {tiles.find(tile => tile.id === clickSource.node)?.title} 출력 선택됨 · 연결할 입력 포트를 누르세요.
      </div>}
    </ReactFlow>
    {nodeMenu && <div className="canvas-node-menu" aria-label="노드 작업"
      style={{left: nodeMenu.x, top: nodeMenu.y}}>
      <strong>노드 {nodeMenu.ids.length}개 선택됨</strong>
      {nodeMenu.ids.length === 1 && <button type="button" autoFocus onClick={() => {
        onSelect(nodeMenu.ids[0]);
        setNodeMenu(undefined);
      }}>노드 편집</button>}
      <button type="button" className="canvas-node-delete" autoFocus={nodeMenu.ids.length > 1}
        disabled={!editable} onClick={() => {
          removeNodes(nodeMenu.ids);
          setNodeMenu(undefined);
        }}>
        {nodeMenu.ids.length === 1 ? '노드 삭제' : `노드 ${nodeMenu.ids.length}개 삭제`}
      </button>
    </div>}
  </div>;
}

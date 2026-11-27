import {Children, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent} from 'react';
import {createRoot} from 'react-dom/client';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import './style.css';
// Screen drafts follow the team design standard (AIE, antd theme) and its font.
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css';
import './prototype-aie.css';
import {WorkflowCanvas, canConnect, interviewNodeIds, isPreviousRoundNode, previousRoundNode, type WorkflowDefinition, type WorkflowTile, isJudgeNode} from './WorkflowCanvas';
import {StageBoard, MetroMap} from './FlowViews';
import {OfficeView} from './OfficeView';

const stages = {intake: '접수', interview: '인터뷰', planning: '기획', review: '검토', development: '개발', completed: '완료'};
const projectStages = Object.keys(stages) as (keyof typeof stages)[];
const stageColors = {intake: '#8394af', interview: '#12a8cf', planning: '#7560db',
  review: '#e9a024', development: '#3978eb', completed: '#12a982'};
const taskColors = {done: '#12a982', active: '#3978eb', review: '#e9a024', blocked: '#d35e51', todo: '#a5b3c8'};
const priorities = {'': '미정', high: '높음', normal: '보통', low: '낮음'};
const taskStatuses = {todo: '대기', active: '개발 중', review: '검수 대기', blocked: '막힘', done: '검수 통과'};
type TaskDraft = {title: string; status: keyof typeof taskStatuses; owner: string; next_action: string; priority?: keyof typeof priorities};
type DevelopmentTask = TaskDraft & {id: string};
type Draft = {name: string; description: string; stage: keyof typeof stages;
  priority: keyof typeof priorities; due_date: string | null; next_action: string;
  effect_before?: string; effect_after?: string; effect_note?: string; indicators?: Indicator[]};
// One number a project is measured by: the plan sets the value now, the target and how it is measured; a person enters
// the value seen after use.
type Indicator = {name: string; before: string; target: string; method: string; when: string; after: string; met?: boolean};
type RatingName = 'impact' | 'repetition' | 'chain' | 'dependence' | 'focus' | 'reach' | 'quality' | 'visibility' | 'scale';
type Assessment = {impact: number; repetition: number; chain: number; kind: '' | 'quick' | 'strategic'; themes: string[];
  // How much the way of working improves. Missing on a rating made before these were asked for.
  dependence?: number; focus?: number; reach?: number; quality?: number; visibility?: number; scale?: number;
  reasons?: Partial<Record<RatingName | 'kind', string>>};
// The four things a request is judged by, after the survey and again after the interview. 0 is "확인 필요".
// Whether the work can be done is only judged after the interview.
type AxisName = 'size' | 'timing' | 'feasible' | 'shared';
// `edited`: the scores a person set by hand (on the board), with the AI's score underneath (null when it had none).
type Judgment = Record<AxisName, number> & {themes: string[]; reasons?: Partial<Record<AxisName, string>>;
  edited?: Partial<Record<AxisName, {ai: number | null; ai_reason: string; by: string; at: number; note: string}>>};
// "사람이 고침", where a person set the score by hand, with the AI's score in the title.
const HandSet = ({rating, axis}: {rating?: Judgment | null; axis: AxisName}) => {
  const mark = rating?.edited?.[axis];
  return mark ? <small className="hand-set" title={`사람이 고친 점수 · AI ${mark.ai === null ? '점수 없음' : mark.ai ? mark.ai + '점' : '확인 필요'}${mark.by ? ' · ' + mark.by : ''}`}>사람이 고침</small> : null;
};
const judgmentAxes: {name: AxisName; title: string; short: string; meaning: string}[] = [
  {name: 'size', title: '얼마나 큰가', short: '크기', meaning: '줄어드는 시간과 그 불편을 겪는 사람 수를 함께 봅니다.'},
  {name: 'timing', title: '지금 해야 하는가', short: '시기', meaning: '요청한 쪽이 얼마나 급하고 함께할 준비가 되어 있는지를 봅니다.'},
  {name: 'feasible', title: '할 수 있는가', short: '실행', meaning: '필요한 자료를 받을 수 있는지, 권한·보안에 막히는 것이 있는지, 이어야 할 시스템이 얼마나 되는지를 봅니다.'},
  {name: 'shared', title: '다른 팀에도 쓰이는가', short: '공통', meaning: '이 요청을 해결하면 다른 팀도 같이 쓸 수 있는지를 봅니다.'},
];
type ProjectStep = {id: string; title: string; status: 'done' | 'next' | 'waiting'};
type Project = Draft & {id: string; progress_stage?: Draft['stage']; interview_round?: number; development_tasks?: DevelopmentTask[];
  steps?: ProjectStep[]; rounds?: {number: number; steps: ProjectStep[]}[]; recordings_to_transcribe?: number; created?: number;
  assessment?: Assessment | null; survey_rating?: Judgment | null; interview_rating?: Judgment | null; team?: string; selection?: '' | 'go' | 'hold' | 'drop'; selection_waiting?: boolean};
// What a person decided at the "과제 선정" node, and what that node's screen shows beside the rating.
type Decision = {choice: '' | 'go' | 'hold' | 'drop'; reason: string; score: number; unknowns: number; by: string; at: number};
type SelectionView = {enabled: boolean; ready: boolean; current: Decision | null; history: Decision[]; excerpt: string[];
  rules: {tone: 'info' | 'warn'; tag: string; text: string; rule: string}[]; assessment: Assessment | null};
const decisionWords = {go: '진행', hold: '보류', drop: '제외', '': '되돌림'};
// The "현장 적용" node: the result in use, what people who use it found and what was changed, and how the project ended.
type Feedback = {id: number; at: number; author: string; kind: 'problem' | 'error' | 'request' | 'note'; body: string; fix: string; fixed_at: number};
type Closure = {choice: '' | 'solved' | 'more' | 'stopped'; reason: string; by: string; at: number};
type RolloutView = {enabled: boolean; started: string; users: string; token: string; feedback: Feedback[];
  closure: Closure | null; history: Closure[]; indicators: Indicator[]};
const feedbackKinds = {problem: '불편', error: '오류', request: '요청', note: '의견'};
const closureWords = {solved: '해결됨', more: '더 고쳐야 함', stopped: '중단', '': '다시 엶'};
type Account = {email: string; organization: string; local?: boolean};
const blank: Draft = {name: '', description: '', stage: 'intake', priority: '', due_date: null, next_action: ''};
const serverUnreachable = '서버에 연결할 수 없습니다.';
class ApiError extends Error {
  constructor(public status: number, message: string) {super(message);}
}
function isAgentBusyError(error: unknown) {
  return error instanceof ApiError && error.status === 409 &&
    error.message === '다른 에이전트 작업이 진행 중입니다.';
}

// The address put in links that are sent to other people (survey, review, feedback). Normally the address the screen is
// open at. The screen opened on this computer for the server's data (localhost:8090) is given the server's address
// instead, since nobody else can open localhost.
declare const __AX_SHARE_ORIGIN__: string;
const shareOrigin = __AX_SHARE_ORIGIN__ || location.origin;

// A random id in the usual UUID form. The browser gives crypto.randomUUID only on https or localhost, and the program is
// also opened by its plain http address on the office network (http://10.30.152.95:8080), where it is missing and every
// node run stopped before its request was sent. getRandomValues is there on any address, so the id is made from it then.
function newId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function api<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + path, {method, signal, headers: body instanceof File ? {'Content-Type': 'application/octet-stream'} : body ? {'Content-Type': 'application/json'} : undefined,
      body: body instanceof File ? body : body ? JSON.stringify(body) : undefined});
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
    // The request never reached the server: it is off, restarting, or the network dropped.
    throw new ApiError(0, serverUnreachable);
  }
  const data = await res.json().catch(() => null);
  // A server that is down answers through the proxy with an empty 5xx.
  if (res.status >= 500 && typeof data?.detail !== 'string') throw new ApiError(0, serverUnreachable);
  if (!res.ok) throw new ApiError(res.status, typeof data?.detail === 'string' ? data.detail : '요청을 처리하지 못했습니다.');
  return data;
}

const attachmentTypes = {
  survey: {label: '설문 파일', accept: '.csv,.xlsx,.xls,.tsv,.pdf,.docx,.txt,.json'},
  audio: {label: '인터뷰 녹음', accept: '.mp3,.wav,.m4a,.aac,.ogg,.opus,.webm,.flac,.mp4'},
  transcript: {label: '인터뷰 텍스트 TXT', accept: '.txt'},
};
type Kind = keyof typeof attachmentTypes;
type TranscriptionReadiness = {ready: boolean; connected: boolean; model?: string | null; message: string;
  // Set when recordings wait in a queue for the Mac helper or the server, instead of OpenWhispr on this machine.
  queue?: boolean; worker?: 'helper' | 'server' | null};
type TranscriptionJob = {state: 'waiting' | 'working' | 'failed'; worker: 'helper' | 'server' | null; error: string | null};
type Attachment = {id: string; kind: Kind; filename: string; size: number; transcript_id?: string | null; interview_round?: number; duration_seconds?: number | null; transcription?: TranscriptionJob | null};
type InterviewRound = {
  number: number;
  working?: boolean;
  guide: string;
  survey: {file: string; text: string}[];
  references?: {number: number; title: string}[];
};

function TranscriptPreview({url, filename, close}: {url: string; filename: string; close: () => void}) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, {signal: controller.signal}).then(async response => {
      if (!response.ok) throw new Error();
      const bytes = await response.arrayBuffer();
      const prefix = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
      const encoding = prefix[0] === 255 && prefix[1] === 254 ? 'utf-16le'
        : prefix[0] === 254 && prefix[1] === 255 ? 'utf-16be' : 'utf-8';
      try {
        setContent(new TextDecoder(encoding, {fatal: true}).decode(bytes));
      } catch {
        setContent(new TextDecoder('euc-kr', {fatal: true}).decode(bytes));
      }
    }).catch(() => {if (!controller.signal.aborted) setError(true);});
    return () => controller.abort();
  }, [url]);

  return <div className="transcript-preview">
    <div className="attachment-heading"><h3>{filename} · 원문</h3>
      <button onClick={close}>원문 닫기</button></div>
    {error ? <p role="alert">원문을 표시할 수 없습니다. 다운로드해서 확인하세요.</p>
      : content === null ? <p role="status">원문 불러오는 중…</p>
      : <pre tabIndex={0} aria-label="자료 원문">{content}</pre>}
  </div>;
}

const agentStages = [
  {label: 'Agent 1', title: '인터뷰 분석', input: '대면 인터뷰 녹음 텍스트 · 사전 설문과 결과 추출은 선택', output: '현재 업무 흐름, 문제점, 요구사항과 원문 근거'},
  {label: 'Agent 2', title: '개선안·제품 비교', input: '인터뷰 분석 결과', output: '개선안, 자동화 방식 비교, 유사 제품과 출처'},
  {label: 'Agent 3', title: 'AX 기획서 작성', input: '인터뷰 분석과 개선안 비교 결과', output: '목표, 개선 후 업무 흐름, MVP 범위와 검증 계획'},
  {label: '사람 검토', title: 'AX 담당자 검토·승인', input: 'AX 기획서 초안과 원문 근거', output: '승인된 기획서 또는 수정 요청'},
  {label: 'Agent 4', title: '개발 작업 추출', input: '승인된 AX 기획서', output: '개발 업무 초안, 우선순위, 완료 조건과 테스트 기준'},
  {label: 'Claude 검토', title: '기획서 검토', input: 'AX 기획서 초안, 인터뷰 분석 및 개선안',
    output: '전달력, 근거 연결, MVP 범위와 검증 기준에 대한 수정 제안'},
  {label: 'UI Agent', title: '화면 시안 생성', input: '승인된 AX 기획서', output: '클릭으로 이동할 수 있는 화면 시안'},
  {label: 'AI 에이전트', title: '대면 인터뷰 결과 추출', input: '같은 회차의 대면 질문지와 녹음 텍스트',
    output: '질문별 실제 답변, 원문 근거, 미확인 질문과 추가 발견 사항'},
];

type AgentSettings = {instructions: string; model: string; skills: string;
  extra_prompt?: string; mcp?: string[]; a2a?: string[]};
type AgentEndpoints = {mcp: string[]; a2a: string[]};
type AgentResult = AgentSettings & {output: string; approved: boolean; built_in_guide?: string; default_model?: string;
  built_in_skills?: {name: string; text: string}[]};
const agentModelGroups = [
  {label: 'Claude', models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']},
  {label: 'Codex', models: ['gpt-6.1-sol', 'gpt-6-astra', 'gpt-6.1-terra', 'gpt-6-luna']},
];

function AgentModelOptions({fallback}: {fallback?: string}) {
  return <>
    <option value="">{fallback ? '자동 선택 · ' + fallback : 'Claude 기본 모델'}</option>
    {agentModelGroups.map(group => <optgroup key={group.label} label={group.label}>
      {group.models.map(model => <option key={model} value={model}>{model}</option>)}
    </optgroup>)}
  </>;
}

type Tokens = {input_tokens: number; cached_input_tokens: number; output_tokens: number};
type Usage = {runs: number; latest: Tokens; total: Tokens};
type UsageSum = {runs: number; total: Tokens; projects?: number};

// Token counts in everyday units: 9,099 stays as it is, 100,420 reads as 10만.
function tokenAmount(value: number) {
  if (value < 10000) return value.toLocaleString();
  const man = value / 10000;
  return (man >= 100 ? Math.round(man).toLocaleString() : String(Math.round(man * 10) / 10)) + '만';
}

// One run or a running total: how much the AI read and wrote, as words and as a bar.
function TokenUsage({label, tokens, note}: {label: string; tokens: Tokens; note?: string}) {
  const read = tokens.input_tokens;
  const reused = Math.min(tokens.cached_input_tokens, read);
  const written = tokens.output_tokens;
  const total = read + written;
  const share = (value: number) => (total ? Math.max(value ? 2 : 0, value / total * 100) : 0) + '%';
  return <div className="token-usage-block">
    <p className="token-usage-total"><span>{label}</span><strong>약 {tokenAmount(total)} 토큰</strong>{note && <small>{note}</small>}</p>
    <div className="token-usage-bar" role="img"
      aria-label={`읽은 양 ${read.toLocaleString()} 토큰, 쓴 양 ${written.toLocaleString()} 토큰`}>
      <i data-kind="read" style={{width: share(read - reused)}} />
      <i data-kind="reused" style={{width: share(reused)}} />
      <i data-kind="written" style={{width: share(written)}} />
    </div>
    <dl>
      <div title={read.toLocaleString() + ' 토큰'}><dt><i data-kind="read" />읽은 양</dt><dd>{tokenAmount(read)}</dd></div>
      {reused > 0 && <div title={reused.toLocaleString() + ' 토큰'}><dt><i data-kind="reused" />그중 재사용</dt><dd>{tokenAmount(reused)}</dd></div>}
      <div title={written.toLocaleString() + ' 토큰'}><dt><i data-kind="written" />쓴 양</dt><dd>{tokenAmount(written)}</dd></div>
    </dl>
  </div>;
}

type StageStatus = 'idle' | 'running' | 'done' | 'failed' | 'approval';

const stageStatusLabels: Record<StageStatus, string> = {
  idle: '실행 대기', running: '실행 중', done: '완료', failed: '실행 실패', approval: '승인 대기',
};

function StageBadge({status}: {status: StageStatus}) {
  return <small className="stage-badge">{stageStatusLabels[status]}</small>;
}

const skillSeparator = '\n\n<!-- ax-skill-separator -->\n\n';

// One list for every skill of an agent: the built-in ones for its role (read only) first, then the ones added here.
function SkillList({value, disabled, builtIn = []}: {value: string; disabled: boolean; builtIn?: {name: string; text: string}[]}) {
  const [skills, setSkills] = useState(() => value ? value.split(skillSeparator).map((text, id) => ({id, text})) : []);
  const nextId = useRef(skills.length);
  return <fieldset className="agent-skill-list" disabled={disabled}>
    <legend>스킬 · {builtIn.length + skills.length}개</legend>
    <input type="hidden" name="skills" value={skills.map(skill => skill.text.trim()).filter(Boolean).join(skillSeparator)} />
    {builtIn.length + skills.length === 0 && <p>추가한 스킬 지침이 없습니다.</p>}
    {builtIn.map(skill => <details key={skill.name} className="agent-skill-fixed">
      <summary><span>{skill.name}</span><small>기본</small></summary>
      <p>{skill.text}</p>
    </details>)}
    {skills.map((skill, index) => <details key={skill.id} open={skill.id >= value.split(skillSeparator).length || !value}>
      <summary><span>{skill.text.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 70) || `새 스킬 ${index + 1}`}</span><small>추가</small></summary>
      <label>스킬 지침<textarea rows={4} maxLength={64000} value={skill.text}
        placeholder="첫 줄에 이름을 적고, 아래에 적용할 절차나 SKILL.md 내용을 붙여넣으세요."
        onChange={event => {
          const text = event.target.value;
          setSkills(previous => previous.map(item => item.id === skill.id ? {...item, text} : item));
        }} /></label>
      <button type="button" onClick={() => setSkills(previous => previous.filter(item => item.id !== skill.id))}>이 스킬 빼기</button>
    </details>)}
    <button type="button" onClick={() => {
      const id = nextId.current++;
      setSkills(previous => [...previous, {id, text: ''}]);
    }}>＋ 스킬 지침 추가</button>
    <label>스킬 파일 추가<input type="file" accept=".md,.txt" onChange={async event => {
      const input = event.currentTarget;
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      if (file.size > 16000) {
        input.setCustomValidity('스킬 파일은 16KB 이하로 추가하세요.');
        input.reportValidity();
        input.setCustomValidity('');
        return;
      }
      try {
        const content = await file.text();
        if (!content.trim()) return;
        const id = nextId.current++;
        setSkills(previous => [...previous, {id, text: content}]);
      } catch {
        input.setCustomValidity('스킬 파일을 읽지 못했습니다.');
        input.reportValidity();
        input.setCustomValidity('');
      }
    }} /></label>
  </fieldset>;
}

function AgentSettingsForm({projectId, result, pending, editableName, extensionsEnabled = true, save}: {
  projectId: string; result: AgentResult; pending: boolean; editableName?: string; extensionsEnabled?: boolean;
  save: (settings: AgentSettings, name?: string) => void;
}) {
  const [endpoints, setEndpoints] = useState<AgentEndpoints>();
  const [endpointError, setEndpointError] = useState(false);
  useEffect(() => {
    if (!extensionsEnabled) return;
    let active = true;
    api<AgentEndpoints>('/projects/' + projectId + '/agent-endpoints')
      .then(value => {if (active) setEndpoints(value);})
      .catch(() => {if (active) setEndpointError(true);});
    return () => {active = false;};
  }, [projectId, extensionsEnabled]);

  const saved = JSON.stringify([result.instructions, result.model, result.skills, result.extra_prompt, result.mcp, result.a2a]);
  // The save button wakes up only once something was edited. A node that was just added has to be saved once as it is.
  const [edited, setEdited] = useState(false);
  useEffect(() => {setEdited(false);}, [saved]);
  const changed = edited || !extensionsEnabled;
  return <form key={saved} className="agent-settings-form" onInput={() => setEdited(true)} onChange={() => setEdited(true)}
    onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      save({
        instructions: String(data.get('instructions')), model: String(data.get('model')), skills: String(data.get('skills')),
        ...(extensionsEnabled ? {extra_prompt: String(data.get('extra_prompt'))} : {}),
        ...(extensionsEnabled && endpoints ? {mcp: data.getAll('mcp').map(String), a2a: data.getAll('a2a').map(String)} : {}),
      }, data.get('agent-name')?.toString().trim());
    }}>
    {editableName !== undefined && <label>에이전트 이름
      <input name="agent-name" defaultValue={editableName} required maxLength={80} disabled={pending} />
    </label>}
    <label>{editableName !== undefined ? '역할 · 실행 지침' : '프롬프트 · 실행 지침'}
      {editableName !== undefined && <small>어떤 일을 맡고 어떤 결과를 만들어야 하는지 적어 주세요.</small>}
      <FittedTextarea name="instructions" defaultValue={result.instructions} rows={5}
      maxLength={12000} required disabled={pending} /></label>
    {extensionsEnabled && <label>추가 프롬프트
      <FittedTextarea name="extra_prompt" defaultValue={result.extra_prompt ?? ''}
      rows={2} maxLength={12000} disabled={pending} /></label>}
    <details className="agent-advanced">
      <summary>고급 설정 <small>모델 · 스킬</small></summary>
      <label>에이전트 모델
        <select name="model" defaultValue={result.model ?? ''} disabled={pending}>
          <AgentModelOptions fallback={result.default_model} />
        </select></label>
      <SkillList value={result.skills ?? ''} disabled={pending} builtIn={result.built_in_skills} />
      {extensionsEnabled && (['mcp', 'a2a'] as const).map(kind => {
        const selected = result[kind] ?? [];
        const names = [...new Set([...(endpoints?.[kind] ?? []), ...selected])];
        // With nothing registered on the server there is nothing to choose, so the group stays out of the way.
        if (!endpointError && !names.length) return null;
        return <fieldset className="node-input-settings agent-endpoint-options" key={kind} disabled={pending || !endpoints}>
          <legend>{kind === 'mcp' ? 'MCP 도구 서버' : 'A2A 협업 에이전트'}</legend>
          {endpointError ? <p>등록 목록을 불러오지 못했습니다.</p>
            : names.map(name => <label key={name}>
              <input type="checkbox" name={kind} value={name} defaultChecked={selected.includes(name)} />
              {name}{endpoints && !endpoints[kind].includes(name) && ' (서버에서 제거됨)'}
            </label>)}
          {kind === 'a2a' && names.length > 0 && <small>선택한 에이전트에 이 노드의 입력을 보내고 응답을 참고합니다.</small>}
        </fieldset>;
      })}
    </details>
    <div className="agent-save">
      <small role="status">{changed ? '저장하지 않은 변경이 있습니다.' : '바꾼 내용이 없습니다.'}</small>
      <button className="primary" disabled={pending || !changed}>노드 설정 저장</button>
    </div>
  </form>;
}

// A text box that shows all of what is written in it, up to a height where it scrolls, so a long prompt is not read
// through a five-line window. It measures again when a closed section around it is opened.
function FittedTextarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const box = useRef<HTMLTextAreaElement>(null);
  const fit = () => {
    const node = box.current;
    if (!node || !node.scrollHeight) return;
    node.style.height = 'auto';
    node.style.height = node.scrollHeight + 2 + 'px';
  };
  useEffect(() => {
    fit();
    const sections: HTMLElement[] = [];
    for (let parent = box.current?.parentElement; parent; parent = parent.parentElement) if (parent.tagName === 'DETAILS') sections.push(parent);
    sections.forEach(section => section.addEventListener('toggle', fit));
    return () => sections.forEach(section => section.removeEventListener('toggle', fit));
  }, [props.value]);
  return <textarea {...props} ref={box} className={'fitted-textarea' + (props.className ? ' ' + props.className : '')}
    onInput={event => {fit(); props.onInput?.(event);}} />;
}

function StageCard({projectId, stage, status, result, usage, projectUsage, allUsage, pending, runBlocked, editableName, openSettings, extensionsEnabled, save, run, openResult, stop, stopping, comparisonEvidence, setComparisonEvidence}: {
  projectId: string; stage: typeof agentStages[number]; status: StageStatus; result?: AgentResult; usage?: Usage; projectUsage: UsageSum; allUsage?: UsageSum;
  pending: boolean; runBlocked: boolean;
  comparisonEvidence: string; setComparisonEvidence: (value: string) => void;
  editableName?: string;
  openSettings: boolean;
  extensionsEnabled: boolean;
  save: (settings: AgentSettings, name?: string) => void; run: (comparisonEvidence?: string) => void; openResult: () => void;
  // Set while this node is running: ends the run without saving.
  stop?: () => void; stopping?: boolean;
}) {
  return <div className="stage-card agent-stage" data-status={status}>
    <div className="inspector-run">
      <div className="inspector-run-state"><StageBadge status={status} />
        <small>{runBlocked ? '저장 후 실행 가능' : result?.output ? '저장된 결과 있음' : '실행하면 결과 탭에 표시됩니다'}</small>
      </div>
      <div className="inspector-run-actions">
        {result?.output && <button type="button" onClick={openResult}>결과 보기</button>}
        {stop ? <button type="button" className="button-danger" disabled={stopping} onClick={stop}>{stopping ? '멈추는 중…' : '실행 멈추기'}</button>
          : result && <button type="button" className="primary" disabled={pending || runBlocked}
            onClick={() => run(comparisonEvidence)}>노드 실행</button>}
      </div>
    </div>
    {(stage.label === 'Agent 3' || stage.label === 'UI Agent' || stage.label === 'Agent 4') && <ClickUpExportStatus projectId={projectId}
      kind={stage.label === 'Agent 3' ? 'plan' : stage.label === 'Agent 4' ? 'tasks' : 'prototype'} output={result?.output ?? ''} />}
    <dl className="stage-summary"><dt>입력</dt><dd>{stage.input}</dd><dt>산출물</dt><dd>{stage.output}</dd></dl>
    {(stage.label === 'Agent 2' || stage.label === 'UI Agent') && <ReferenceLinks projectId={projectId}
      stage={stage.label === 'Agent 2' ? '2' : 'p'} watch={status + (result?.output.length ?? 0)} />}
    {/* This is handed over with a run, not kept with the node settings, so it sits by the run button and not above "저장". */}
    {stage.label === 'Agent 2' && result && <label className="stage-evidence">제품·시제품 비교 자료
      <small>노드를 실행할 때 함께 전달됩니다.</small>
      <FittedTextarea rows={2} maxLength={24000}
        placeholder="제품명, 공식 문서 URL과 발췌문, 확인한 화면과 사용자 동선을 입력하세요."
        value={comparisonEvidence} onChange={event => setComparisonEvidence(event.target.value)}
        disabled={pending} /></label>}
    <details className="inspector-section stage-settings" open={openSettings}>
      <summary>실행 설정</summary>
      {result && <div className="stage-controls">
        <AgentSettingsForm projectId={projectId} result={result} pending={pending}
          editableName={editableName} extensionsEnabled={extensionsEnabled} save={save} />
      </div>}
    </details>
    <details className="inspector-section">
      <summary>토큰 사용량</summary>
      <div className="token-usage">
          {usage ? <>
            <TokenUsage label="마지막 실행" tokens={usage.latest} />
            <TokenUsage label={`누적 ${usage.runs}회`} tokens={usage.total}
              note={usage.runs > 1 ? `1회 평균 약 ${tokenAmount(Math.round(
                (usage.total.input_tokens + usage.total.output_tokens) / usage.runs))}` : undefined} />
          </> : <p>기록된 사용량이 없습니다.</p>}
          {projectUsage.runs > 0 && <div className="token-usage-all">
            <TokenUsage label={`이 프로젝트 전체 ${projectUsage.runs}회`} tokens={projectUsage.total}
              note={usage ? `이 노드가 약 ${Math.round((usage.total.input_tokens + usage.total.output_tokens) /
                Math.max(1, projectUsage.total.input_tokens + projectUsage.total.output_tokens) * 100)}%` : undefined} />
            {allUsage && allUsage.runs > 0 && <TokenUsage label={`모든 프로젝트 ${allUsage.projects ?? 0}개 · ${allUsage.runs}회`} tokens={allUsage.total} />}
          </div>}
          {(usage || projectUsage.runs > 0) && <p className="token-usage-help">읽은 양은 지침과 연결된 자료의 길이, 쓴 양은 결과의 길이에 따라 늘어납니다.
              재사용은 앞서 읽은 내용을 다시 쓴 부분이라 사용량 부담이 적습니다. 숫자에 마우스를 올리면 정확한 값이 보입니다.</p>}
        </div>
    </details>

  </div>;
}

type SurveySummaryItem = {id: string; name: string; summary: string; pending: boolean; responses: number; team: string;
  wants: string; pain: string; change: string; feature: string; when: string};

// What each project's survey response asks for: a short conclusion first, then the answers it rests on.
function SurveySummaries({openQuestionnaire, openProject}: {openQuestionnaire: (id: string) => void; openProject: (id: string) => void}) {
  const [items, setItems] = useState<SurveySummaryItem[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    async function load() {
      try {
        const result = await api<SurveySummaryItem[]>('/survey-summaries');
        if (!active) return;
        setItems(result);
        // Summaries are written in the background, so the list is read again until none is missing.
        if (result.some(item => item.pending)) timer = window.setTimeout(load, 4000);
      } catch {
        if (active) setFailed(true);
      }
    }
    void load();
    return () => {active = false; window.clearTimeout(timer);};
  }, []);
  if (failed) return <p role="alert">설문 응답 요약을 불러오지 못했습니다.</p>;
  if (!items) return <p role="status">불러오는 중…</p>;
  if (!items.length) return <p>설문 응답이 등록된 프로젝트가 없습니다.</p>;
  const details: [keyof SurveySummaryItem, string][] = [['wants', '개선하고 싶은 업무'], ['pain', '불편한 점'],
    ['feature', '있으면 좋을 기능'], ['change', '기대하는 변화'], ['when', '희망 시기']];
  return <ul className="survey-summary-list">
    {items.map(item => <li key={item.id}>
      <div className="survey-summary-heading">
        <h3>{item.name}</h3>
        <div className="survey-summary-actions">
          <button type="button" onClick={() => openQuestionnaire(item.id)}>질문지</button>
          <button type="button" onClick={() => openProject(item.id)}>캔버스 →</button>
        </div>
      </div>
      {(() => {
        // The first sentence is the conclusion and stands out; the reason follows in ordinary type.
        // The model sometimes labels its two sentences ("첫 문장:", "둘째 문장:"); the labels are not part of what was said.
        const summary = item.summary.replace(/(첫째?|둘째|두\s*번째)\s*문장\s*[:：]\s*/g, '').replace(/\s{2,}/g, ' ').trim();
        const text = summary || (item.pending ? '요약을 만드는 중…' : item.wants || '요약이 아직 없습니다.');
        const end = summary ? summary.indexOf('. ') : -1;
        return <p className="survey-summary-text" data-pending={!summary}>
          {end < 0 ? text : <><strong>{text.slice(0, end + 1)}</strong><span>{text.slice(end + 2)}</span></>}</p>;
      })()}
      {details.some(([key]) => item[key]) && <details>
        <summary>응답 내용 보기{item.responses > 1 && <small>최근 응답 · 전체 {item.responses}건</small>}</summary>
        <dl>{details.filter(([key]) => item[key]).map(([key, label]) =>
          <div key={key}><dt>{label}</dt><dd>{item[key]}</dd></div>)}</dl>
      </details>}
    </li>)}
  </ul>;
}

function formatRecordingDuration(seconds: number) {
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  return String(minutes).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}

function SavedRecordingDuration({file, url}: {file: Attachment; url: string}) {
  const [mediaDuration, setMediaDuration] = useState<number>();
  const duration = mediaDuration ?? file.duration_seconds;
  return <>
    {duration != null && <span className="source-duration">녹음 {formatRecordingDuration(duration)}</span>}
    {file.duration_seconds == null && <audio hidden preload="metadata" src={url}
      onDurationChange={event => {
        const seconds = event.currentTarget.duration;
        if (Number.isFinite(seconds)) setMediaDuration(seconds);
      }} />}
  </>;
}

function useInterviewRecorder(projectId: string, round: number, onRecording: (file: Attachment) => void) {
  const onRecordingRef = useRef(onRecording);
  useEffect(() => { onRecordingRef.current = onRecording; }, [onRecording]);
  const recorder = useRef<MediaRecorder | null>(null);
  const active = useRef(true);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const startedAtClock = useRef(0);
  const stoppedAtClock = useRef<number | null>(null);
  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setElapsed((performance.now() - startedAtClock.current) / 1000), 250);
    return () => window.clearInterval(timer);
  }, [recording]);
  const [opening, setOpening] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      const capture = recorder.current;
      if (capture?.state === 'recording') capture.stop();
      capture?.stream.getTracks().forEach(track => track.stop());
    };
  }, []);

  async function start() {
    setOpening(true);
    setError('');
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio: true});
      if (!active.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const format = ['audio/mp4', 'audio/webm;codecs=opus'].find(type => MediaRecorder.isTypeSupported(type));
      const capture = new MediaRecorder(stream, format ? {mimeType: format} : undefined);
      const extension = capture.mimeType.includes('mp4') ? 'mp4' : capture.mimeType.includes('ogg') ? 'ogg' : 'webm';
      const uploadPath = '/projects/' + projectId + '/recordings/' + newId();
      const startedAt = new Date();
      const twoDigits = (value: number) => String(value).padStart(2, '0');
      const date = [startedAt.getFullYear(), startedAt.getMonth() + 1, startedAt.getDate()].map(twoDigits).join('-');
      const time = [startedAt.getHours(), startedAt.getMinutes(), startedAt.getSeconds()].map(twoDigits).join('-');
      const metadata = new URLSearchParams({filename: date + '_' + time + '.' + extension, interview_round: String(round)});
      let uploads = Promise.resolve();
      let offset = 0;
      let queuedBytes = 0;
      let interrupted = false;
      let uploadFailed = false;

      async function retry<T>(send: () => Promise<T>): Promise<T> {
        for (let attempt = 0; ; attempt++) {
          try { return await send(); }
          catch (e) {
            if (attempt >= 2 || (e instanceof ApiError && e.status < 500)) throw e;
          }
        }
      }

      function interrupt() {
        interrupted = true;
        if (capture.state === 'recording') {
          stoppedAtClock.current = performance.now();
          capture.stop();
        }
      }

      capture.ondataavailable = event => {
        if (!event.data.size || interrupted) return;
        queuedBytes += event.data.size;
        if (queuedBytes > 32 * 1024 * 1024) {
          interrupt();
          return;
        }
        const data = event.data;
        uploads = uploads.then(async () => {
          if (uploadFailed) return;
          for (let start = 0; start < data.size; start += 1024 * 1024) {
            const part = new File([data.slice(start, start + 1024 * 1024)], 'recording-part');
            const result = await retry(() => api<{offset: number}>(uploadPath + '?offset=' + offset,
              'PUT', part, AbortSignal.timeout(15000)));
            offset = result.offset;
          }
          queuedBytes -= data.size;
        }).catch(() => {uploadFailed = true; interrupt();});
      };
      capture.onerror = interrupt;
      capture.onstop = async () => {
        capture.stream.getTracks().forEach(track => track.stop());
        recorder.current = null;
        if (active.current) {
          setSaving(true);
          setRecording(false);
        }
        try {
          const duration = ((stoppedAtClock.current ?? performance.now()) - startedAtClock.current) / 1000;
          await uploads;
          if (!interrupted) metadata.set('duration_seconds', duration.toFixed(2));
          const saved = await retry(() => api<Attachment>(uploadPath + '/finish?' + metadata,
            'POST', undefined, AbortSignal.timeout(15000)));
          if (active.current) {
            if (interrupted) setError('녹음이 중단되어 서버에 도착한 부분까지만 저장했습니다.');
            onRecordingRef.current(saved);
          }
        } catch (e) {
          if (active.current) setError(e instanceof Error ? e.message : '녹음을 저장하지 못했습니다.');
        } finally {
          if (active.current) setSaving(false);
        }
      };
      startedAtClock.current = performance.now();
      stoppedAtClock.current = null;
      setElapsed(0);
      capture.start(3000);
      recorder.current = capture;
      setRecording(true);
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      // On a plain http address other than localhost the browser does not open the microphone at all, whatever the
      // permission says, so that is what the person is told.
      if (active.current) setError(window.isSecureContext ? '마이크를 열 수 없습니다. 브라우저의 마이크 권한을 확인하세요.'
        : '이 주소(http)에서는 브라우저가 마이크를 열지 않습니다. 녹음은 localhost나 https 주소로 연 화면에서 해 주세요.');
    } finally {
      if (active.current) setOpening(false);
    }
  }

  return {recording, opening, saving, elapsed, error, start, stop: () => {
    stoppedAtClock.current = performance.now();
    recorder.current?.stop();
  }};
}

function RecordButton({capture, disabled, readiness}: {
  capture: ReturnType<typeof useInterviewRecorder>; disabled: boolean; readiness: TranscriptionReadiness | null;
}) {
  return <button type="button" className="record-button" data-recording={capture.recording}
    data-connection={!readiness ? 'checking' : readiness.ready ? 'ready' : readiness.connected ? 'warning' : 'offline'}
    title={readiness ? (readiness.queue ? readiness.message : 'OpenWhispr · ' + readiness.message + (readiness.model ? ' · ' + readiness.model : '')) : 'OpenWhispr 연결 확인 중'}
    disabled={!capture.recording && (disabled || capture.opening || capture.saving)}
    onClick={() => capture.recording ? capture.stop() : void capture.start()}>
    <span className="record-indicator" aria-hidden="true" />
    {capture.recording && <span className="record-timer">{formatRecordingDuration(capture.elapsed)}</span>}
    <span className="record-button-label">
      <span>{capture.recording ? '녹음 종료 및 저장' : capture.saving ? '녹음 저장 중…' : capture.opening ? '마이크 연결 중…' : '인터뷰 녹음'}</span>
      {!capture.recording && !capture.opening && !capture.saving &&
        <small>{!readiness ? '연결 확인 중' : readiness.queue ? (readiness.worker === 'helper' ? '맥북 변환' : readiness.worker === 'server' ? '서버 변환' : '나중에 변환')
          : readiness.ready ? '연결됨'
          : readiness.connected ? '모델 준비 필요' : '미연결'}</small>}
    </span>
  </button>;
}

type GoogleSurveyStatus = {available: boolean; local: boolean; callback_url: string; oauth_managed?: boolean; needs_reconnect?: boolean; google?: boolean; connected: boolean; tab: string; code: string | null; shared_tab?: string; uses_shared_sheet?: boolean};

type SurveyAutomation = {
  enabled: boolean; project_code: string | null;
  // Only whether each destination is set. The addresses are kept in the server's settings file.
  destinations?: {mail: boolean; clickup: boolean; responses: boolean}; baseline_ready: boolean;
  mail_ready: boolean; clickup_ready: boolean; needs_project_code: boolean; shared_response_tab: boolean;
  shared_auto_owned_elsewhere: boolean;
  jobs: {id: string; round_number: number | null; generation: string; mail: string;
    clickup: string; clickup_url: string; error: string}[];
};

const deliveryLabels: Record<string, string> = {
  pending: '대기', done: '완료', failed: '실패', skipped: '미설정',
  sending: '전송 중 또는 확인 필요', uncertain: '전송 확인 필요',
};

function SurveyAutomationPanel({projectId, code, connectionAction, onCodeSaved, managed = false}: {projectId: string; code: string | null; connectionAction: React.ReactNode; onCodeSaved: (code: string | null) => void;
  // The connection is set up on the server, so the panel is one switch and the history.
  managed?: boolean}) {
  const path = '/projects/' + projectId + '/survey-automation';
  const [status, setStatus] = useState<SurveyAutomation>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const result = await api<SurveyAutomation>(path);
        if (active) setStatus(result);
      } catch {
        if (active) setMessage('자동 처리 상태를 불러오지 못했습니다.');
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10000);
    return () => {active = false; window.clearInterval(timer);};
  }, [path]);

  const [projectCodeDraft, setProjectCodeDraft] = useState<string>();
  const [autoGenerateDraft, setAutoGenerateDraft] = useState<boolean>();
  const projectCode = projectCodeDraft ?? status?.project_code ?? code ?? '';
  const autoAvailable = !status?.shared_auto_owned_elsewhere;
  const autoGenerate = autoAvailable && (autoGenerateDraft ?? status?.enabled ?? false);
  const savedAutomationOn = Boolean(status?.enabled && autoAvailable && !status.needs_project_code);
  const deliveryDestinations = [status?.destinations?.mail && '메일', status?.destinations?.clickup && 'ClickUp']
    .filter(Boolean).join('과 ');
  // The project code only matters when several projects share one response sheet, so it shows up only then.
  const showCode = !managed || Boolean(status?.needs_project_code || projectCode);
  const automationHint = !autoAvailable ? '다른 프로젝트에서 이 탭의 새 응답을 처리하고 있습니다.'
    : status?.enabled && status.needs_project_code ? '이 프로젝트에서 자동 처리를 시작하려면 설정을 저장하세요.'
    : savedAutomationOn && !status?.baseline_ready ? '첫 확인을 기다리는 중입니다. 그 이후 제출부터 처리합니다.'
    : deliveryDestinations ? `새 응답이 오면 질문지를 만들고 ${deliveryDestinations}으로 보냅니다.`
    : '새 응답이 오면 질문지를 만들어 이 프로젝트에 저장합니다.';
  async function save(event?: FormEvent<HTMLFormElement>, enabled = autoGenerate) {
    event?.preventDefault();
    setBusy(true);
    try {
      const saved = await api<SurveyAutomation>(path, 'PUT', {
        enabled, project_code: projectCode.trim(),
      });
      setStatus(saved);
      setProjectCodeDraft(undefined);
      setAutoGenerateDraft(undefined);
      onCodeSaved(saved.project_code);
      setMessage(saved.enabled ? '설정을 저장했습니다. 새 응답을 자동 처리합니다.' : '설정을 저장했습니다.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '설정을 저장하지 못했습니다.');
    } finally { setBusy(false); }
  }

  async function retry(id: string) {
    setBusy(true);
    try {
      await api(path + '/' + id + '/retry', 'POST');
      setStatus(await api<SurveyAutomation>(path));
      setMessage('재시도 결과를 아래 처리 기록에서 확인하세요.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '다시 시도하지 못했습니다.');
    } finally { setBusy(false); }
  }

  // New responses are picked up once for the whole workspace, by one project. In every other project the switch
  // could not be used and only raised questions, so it is not shown there.
  const handledElsewhere = managed && Boolean(status) && !autoAvailable;
  if (handledElsewhere && !status?.jobs.length) return null;
  return <section className="survey-automation" aria-label="설문 자동 처리">
    {!handledElsewhere && <div className="survey-automation-heading">
      <h3>새 응답 자동 처리</h3>
      {status && <span className="survey-pill" data-active={savedAutomationOn}>{savedAutomationOn ? '켜짐' : '꺼짐'}</span>}
    </div>}
    {!status && !message && <p role="status">설정을 불러오는 중…</p>}
    {status && !handledElsewhere && <form onSubmit={save} onInvalidCapture={event => {
      const group = (event.target as HTMLElement).closest('details');
      if (group) group.open = true;
    }}>
      <label className="survey-toggle"><span>질문지 자동 생성<small>{automationHint}</small></span>
        <input type="checkbox" role="switch" name="enabled" checked={autoGenerate} disabled={!autoAvailable || busy}
          onChange={event => {
            setAutoGenerateDraft(event.target.checked);
            // With nothing else to fill in, the switch saves by itself.
            if (!showCode) void save(undefined, event.target.checked);
          }} />
      </label>
      {!managed && status.shared_response_tab && autoAvailable && autoGenerate && !projectCode.trim() &&
        <p className="survey-setting-note">이 프로젝트에서 공유 탭의 모든 새 응답을 처리합니다.</p>}
      {!managed && (!status.mail_ready || !status.clickup_ready) && <p className="survey-setting-note">
        작업 공간 설정이 필요합니다. {[!status.mail_ready && '메일 서버', !status.clickup_ready && 'ClickUp 토큰'].filter(Boolean).join(' · ')}
      </p>}
      {showCode && <>
        <details className="survey-settings-group" open={Boolean(status.needs_project_code)}>
          <summary>고급 설정 <small>{projectCode ? '프로젝트 코드 사용' : '선택 사항'}</small></summary>
          <label>프로젝트 코드<input name="project_code" maxLength={120} value={projectCode}
            onChange={event => setProjectCodeDraft(event.target.value)} placeholder="예: AX-TEST" /></label>
        </details>
        <button type="submit" className="primary" disabled={busy}>{busy ? '저장 중…' : '설정 저장'}</button>
      </>}
    </form>}
    {message && <p role="status">{message}</p>}
    {status && <details className="survey-settings-group">
      <summary>처리 기록 <small>{status.jobs.length ? `최근 ${status.jobs.length}건` : '아직 없음'}</small></summary>
      {!status.jobs.length && <p>응답을 처리하면 질문지, 메일, ClickUp 결과가 여기에 표시됩니다.</p>}
      {status.jobs.map(job => <div className="survey-delivery" key={job.id}>
        <strong>{job.round_number ? job.round_number + '차 질문지' : '새 설문 응답'}</strong>
        <p>질문지 {deliveryLabels[job.generation]} · 메일 {deliveryLabels[job.mail]} · ClickUp {deliveryLabels[job.clickup]}</p>
        {job.error && <p>{job.error}</p>}
        {job.clickup_url && <a href={job.clickup_url} target="_blank" rel="noreferrer">ClickUp에서 보기</a>}
        {[job.generation, job.mail, job.clickup].includes('failed') &&
          <button type="button" disabled={busy || (job.generation === 'failed' && !savedAutomationOn)} onClick={() => void retry(job.id)}>실패한 단계 재시도</button>}
      </div>)}
    </details>}
    {!managed && <details className="survey-settings-group survey-connection-action">
      <summary>연결 관리</summary>
      {connectionAction}
    </details>}
  </section>;
}

function GoogleSurveyConnection({projectId, onGenerated, previewOnly = false, disabled = false}: {
  projectId: string; onGenerated?: (result: AgentResult) => void; previewOnly?: boolean; disabled?: boolean;
}) {
  const path = '/projects/' + projectId + '/google-survey';
  const [status, setStatus] = useState<GoogleSurveyStatus>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const previewDialog = useRef<HTMLDialogElement>(null);
  type ResponsePreview = {headers: string[]; rows: string[][]; total: number; ids: string[]; selected: string[]};
  const [responsePreview, setResponsePreview] = useState<ResponsePreview>();
  const [selectedResponses, setSelectedResponses] = useState<string[]>([]);
  const previewRows = useRef(new Map<string, {headers: string[]; row: string[]}>());
  const [generating, setGenerating] = useState(false);
  const [waitingForAgent, setWaitingForAgent] = useState(false);
  const [previewError, setPreviewError] = useState('');

  const [responseOffset, setResponseOffset] = useState(0);

  async function loadResponses(offset = 0, resetSelection = false) {
    setResponsePreview(undefined);
    setPreviewError('');
    setResponseOffset(offset);
    try {
      const preview = await api<ResponsePreview>(path + '/preview?offset=' + offset);
      if (resetSelection) previewRows.current.clear();
      preview.ids.forEach((id, index) => {
        previewRows.current.set(id, {headers: preview.headers, row: preview.rows[index]});
      });
      setResponsePreview(preview);
      if (resetSelection) setSelectedResponses(preview.selected.filter(id => preview.ids.includes(id)));
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : '응답을 불러오지 못했습니다.');
    }
  }

  function openResponsePreview() {
    previewDialog.current?.showModal();
    void loadResponses(0, true);
  }

  function downloadResponses(ids: string[]) {
    const sections = ids.map(id => {
      const entry = previewRows.current.get(id);
      return entry?.headers.map((question, index) =>
        question && entry.row[index] ? question + '\n' + entry.row[index] : ''
      ).filter(Boolean).join('\n\n') ?? '';
    });
    const url = URL.createObjectURL(new Blob([sections.join('\n\n──────────\n\n')], {type: 'text/plain;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    const submitted = ids.length === 1 ? previewRows.current.get(ids[0])?.row[0] : undefined;
    link.download = '설문 응답 ' + (submitted ? submitted.replace(/[^\p{L}\p{N} ._-]/gu, '-') : ids.length + '건') + '.txt';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function generateFromSelection() {
    setGenerating(true);
    setPreviewError('');
    const deadline = Date.now() + 180_000;
    try {
      while (true) {
        try {
          const result = await api<AgentResult & {delivery?: {mail: string; clickup: string}}>(path + '/selection', 'POST', {ids: selectedResponses});
          onGenerated?.(result);
          previewDialog.current?.close();
          setMessage(result.delivery
            ? `질문지를 저장했습니다. 메일 ${deliveryLabels[result.delivery.mail]} · ClickUp ${deliveryLabels[result.delivery.clickup]}. 자세한 상태는 자동 처리 설정에서 확인하세요.`
            : '질문지를 저장했습니다. 메일이나 ClickUp으로 보내려면 서버 설정 파일(.env)에 전송 대상을 넣으세요.');
          break;
        } catch (error) {
          if (!isAgentBusyError(error)) throw error;
          if (Date.now() >= deadline) throw new Error('다른 작업이 아직 끝나지 않았습니다. 응답 선택을 유지했으니 잠시 뒤 다시 눌러 주세요.');
          setWaitingForAgent(true);
          await new Promise(resolve => window.setTimeout(resolve, 4000));
          if (!previewDialog.current?.open) return;
        }
      }
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : '질문지를 만들지 못했습니다.');
    } finally {
      setWaitingForAgent(false);
      setGenerating(false);
    }
  }

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    if (query.get('surveyProject') === projectId) {
      const result = query.get('googleSurvey');
      if (result === 'connected') setMessage('Google 연결을 저장했습니다. 설문 응답 선택과 자동 처리 설정을 사용할 수 있습니다.');
      else if (result === 'missing-code') setMessage('응답 시트에 프로젝트 코드 열이 없습니다.');
      else if (result === 'conflict') setMessage('같은 시트를 쓰는 프로젝트에는 서로 다른 프로젝트 코드가 필요합니다.');
      else if (result === 'cancelled') setMessage('Google 권한 승인이 완료되지 않았습니다. 다시 연결해 주세요.');
      else if (result === 'token-error') setMessage('Google 인증 정보를 받지 못했습니다. 클라이언트 ID, 보안 비밀번호와 리디렉션 URI를 확인해 주세요.');
      else if (result === 'sheet-tab') setMessage('응답 탭을 열지 못했습니다. 시트 하단의 탭 이름을 그대로 입력해 주세요.');
      else if (result === 'sheet-forbidden') setMessage('Google Sheets 읽기 권한이 없습니다. Sheets API 활성화와 로그인 계정의 시트 접근 권한을 확인해 주세요.');
      else if (result === 'sheet-missing') setMessage('응답 스프레드시트를 찾을 수 없습니다. 링크와 로그인 계정의 접근 권한을 확인해 주세요.');
      else if (result === 'sheet-error') setMessage('Google 응답 시트에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      else if (result === 'failed') setMessage('Google 연결에 실패했습니다. 로그인 계정의 시트 접근 권한과 탭 이름을 확인해 주세요.');
      query.delete('surveyProject');
      query.delete('googleSurvey');
      history.replaceState(history.state, '', location.pathname + (query.size ? '?' + query : '') + location.hash);
    }
    let active = true;
    api<GoogleSurveyStatus>(path).then(result => {if (active) setStatus(result);})
      .catch(error => {if (active) setMessage(error.message);});
    return () => {active = false;};
  }, [path, projectId]);

  useEffect(() => {
    function resetAfterBack(event: PageTransitionEvent) {
      if (event.persisted) setBusy(false);
    }
    window.addEventListener('pageshow', resetAfterBack);
    return () => window.removeEventListener('pageshow', resetAfterBack);
  }, []);

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setMessage('');
    try {
      setStatus(await api<GoogleSurveyStatus>(path + '/settings', 'PUT', Object.fromEntries(fields)));
      form.reset();
      setMessage('OAuth 정보를 저장했습니다. 아래에서 응답 시트를 연결하세요.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'OAuth 정보를 저장하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      const result = await api<{url: string}>(path, 'POST', Object.fromEntries(fields));
      location.assign(result.url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Google 연결에 실패했습니다.');
      setBusy(false);
    }
  }

  // When the server already knows the response sheet, a project is connected to it without anyone pressing a button.
  const autoConnect = useRef(false);
  useEffect(() => {
    if (previewOnly || autoConnect.current || !status?.oauth_managed || !status.available || status.connected || !status.shared_tab) return;
    autoConnect.current = true;
    void configureSharedSheet('POST', true);
  }, [status, previewOnly]);

  async function configureSharedSheet(method: 'POST' | 'PUT', quiet = false) {
    setBusy(true);
    setMessage('');
    try {
      setStatus(await api<GoogleSurveyStatus>(path + '/shared-source', method));
      if (!quiet) setMessage(method === 'POST'
        ? '공통 응답 시트를 연결했습니다. 미리보기에서 이 프로젝트에 사용할 응답을 선택하세요.'
        : '이 응답 시트를 작업 공간의 공통 시트로 저장했습니다.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '공통 응답 시트를 설정하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!window.confirm('Google Sheets 연결을 해제할까요? 새 응답의 자동 수집이 중단됩니다.')) return;
    setBusy(true);
    setMessage('');
    try {
      await api(path, 'DELETE');
      setStatus(previous => previous && {...previous, connected: false});
      setMessage('Google 연결을 해제했습니다.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '연결 해제에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }

  const managed = Boolean(status?.oauth_managed);
  return <section className="interview-questionnaire google-survey-panel">
    {!previewOnly && managed && !status?.needs_reconnect && <p className="survey-connected" data-active={Boolean(status?.connected)} role="status">
      {status?.connected ? '설문 응답과 연결돼 있어요' : status?.shared_tab ? '설문 응답을 연결하는 중…' : '설문 응답 연결이 아직 준비되지 않았어요. 관리자에게 알려 주세요.'}
    </p>}
    {!previewOnly && status?.needs_reconnect && <div className="survey-reconnect" role="alert">
      <p><strong>Google 연결이 끊겼어요</strong>
        <span>로그인 유효 기간이 지나 새 설문 응답을 가져오지 못하고 있습니다. 다시 로그인하면 그동안 들어온 응답부터 이어서 처리합니다.</span></p>
      <button type="button" className="primary" disabled={busy} onClick={async () => {
        setBusy(true);
        try {
          location.assign((await api<{url: string}>(path + '/reconnect', 'POST')).url);
        } catch (error) {
          setMessage(error instanceof Error ? error.message : 'Google 연결에 실패했습니다.');
          setBusy(false);
        }
      }}>Google 다시 연결</button>
    </div>}
    {!previewOnly && !managed && <div className="survey-connection-card">
      <span className="survey-sheet-icon" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
          <rect x="5" y="3" width="14" height="18" rx="3" /><path d="M8 9h8M8 13h8m-8 4h8m-4-8v8" />
        </svg>
      </span>
      <div className="survey-connection-copy">
        <h3>Google Sheets</h3>
        <p>{status?.connected ? status.tab : '사전 설문 응답을 가져옵니다'}</p>
        {status?.connected && status.uses_shared_sheet && <small>작업 공간 공통 시트</small>}
        {status?.connected && status.code && <small>프로젝트 코드 · {status.code}</small>}
      </div>
      <span className="survey-pill" data-active={Boolean(status?.connected)}>
        {status?.connected ? '연결됨' : status ? '미연결' : '확인 중'}
      </span>
    </div>}
    {status?.connected && <>
      <button type="button" className={previewOnly ? undefined : "primary survey-preview-button"} disabled={busy || disabled}
        onClick={openResponsePreview}>{previewOnly ? '기존 설문 응답으로 만들기' : '설문 응답 선택'} <span aria-hidden="true">↗</span></button>
      {!previewOnly && <SurveyAutomationPanel projectId={projectId} code={status.code} managed={managed}
        onCodeSaved={code => setStatus(previous => previous && {...previous, code})}
        connectionAction={<>
          {!status.uses_shared_sheet && <button type="button" disabled={busy || disabled}
            onClick={() => void configureSharedSheet('PUT')}>이 시트를 공통으로 사용</button>}
          <button type="button" disabled={busy} onClick={() => void disconnect()}>Google 연결 해제</button>
        </>} />}
    </>}
    {status && !status.local && <p>Google 계정 연결은 로컬 모드에서 사용할 수 있습니다.</p>}
    {!previewOnly && status?.local && !status.connected && !status.oauth_managed && <details key={String(status.available)} open={!status.available}>
      <summary>{status.available ? '작업 공간 OAuth 설정 변경' : '작업 공간 Google OAuth 설정'}</summary>
      <p>OAuth 설정은 이 작업 공간의 모든 프로젝트에서 재사용합니다.</p>
      <p>Google Cloud에서 웹 애플리케이션 OAuth 클라이언트를 만들고 아래 주소를 승인된 리디렉션 URI에 등록하세요.</p>
      <label>리디렉션 URI<input readOnly value={status.callback_url} onFocus={event => event.currentTarget.select()} /></label>
      <form onSubmit={saveSettings} autoComplete="off">
        <label>클라이언트 ID<input name="client_id" required maxLength={512} /></label>
        <label>클라이언트 보안 비밀번호<input name="client_secret" type="password" required maxLength={512} /></label>
        <button type="submit" disabled={busy}>OAuth 설정 저장</button>
      </form>
    </details>}
    {!previewOnly && status?.available && !status.connected && !managed && <>
      {status.shared_tab && <div className="survey-connection-card">
        <div className="survey-connection-copy"><h3>공통 응답 시트</h3><p>{status.shared_tab}</p>
          <small>설문 응답 선택에서 이 프로젝트에 쓸 제출 건을 고르세요.</small>
        </div>
        <button type="button" className="primary" disabled={busy || disabled}
          onClick={() => void configureSharedSheet('POST')}>공통 시트 사용</button>
      </div>}
      <details open={!status.shared_tab}>
        <summary>{status.shared_tab ? '다른 응답 시트 연결' : '응답 시트 연결'}</summary>
        <form onSubmit={connect}>
          <label>응답 스프레드시트 링크<input name="url" type="url" required maxLength={1000}
            placeholder="https://docs.google.com/spreadsheets/d/…" /></label>
          <label>응답 탭 이름<input name="tab" required maxLength={100} defaultValue="설문지 응답 시트1" /></label>
          <label>프로젝트 코드<input name="code" maxLength={120} placeholder="같은 시트를 여러 프로젝트에서 쓸 때 입력" /></label>
          <button type="submit" className="primary" disabled={busy || disabled}>Google 계정 연결</button>
        </form>
      </details>
    </>}
    {status && !status.connected && !status.shared_tab && !managed && <p>Google 계정을 연결하면 응답을 미리 볼 수 있습니다.</p>}
    <dialog ref={previewDialog} className="prototype-dialog survey-response-dialog" aria-label={status?.google === false ? '설문 응답 선택' : 'Google 설문 응답 선택'}
      onCancel={event => {if (generating) event.preventDefault();}}>
      <div className="prototype-dialog-heading">
        <h2>{status?.google === false ? '설문 응답 선택' : 'Google 설문 응답 선택'}</h2>
        <button type="button" disabled={generating} onClick={() => previewDialog.current?.close()}>닫기</button>
      </div>
      {previewError && <p role="alert" className="error">{previewError}</p>}
      {waitingForAgent && <p role="status">다른 작업이 끝나기를 기다리고 있습니다. 선택한 응답으로 자동 재시도합니다.</p>}
      {!responsePreview ? !previewError && <p role="status">응답 불러오는 중…</p>
        : !responsePreview.total ? <p>아직 도착한 응답이 없습니다.</p>
        : <>
          <p>전체 {responsePreview.total}건 · {responseOffset + 1}–{responseOffset + responsePreview.rows.length}번째 · {selectedResponses.length}건 선택</p>
          <div className="source-actions">
            <button type="button" disabled={generating || !responseOffset}
              onClick={() => void loadResponses(responseOffset - 20)}>최신 쪽</button>
            <button type="button" disabled={generating || responseOffset + 20 >= responsePreview.total}
              onClick={() => void loadResponses(responseOffset + 20)}>이전 응답 더 보기</button>
          </div>
          <p>현재 프로젝트에 사용할 설문 제출 건을 선택하세요. 선택한 제출 건의 답변 전체로 질문지를 만들고 현재 회차에 저장합니다. 최대 20건까지 선택할 수 있습니다.</p>
          {responsePreview.rows.map((row, index) => <div key={responsePreview.ids[index]} className="survey-preview-row" data-selected={selectedResponses.includes(responsePreview.ids[index])}>
            <div className="survey-preview-row-heading">
            <label><input type="checkbox" disabled={generating || (selectedResponses.length >= 20 && !selectedResponses.includes(responsePreview.ids[index]))}
              checked={selectedResponses.includes(responsePreview.ids[index])}
              onChange={event => {
                const id = responsePreview.ids[index];
                const checked = event.target.checked;
                setSelectedResponses(previous => checked ? [...previous, id] : previous.filter(item => item !== id));
              }} /> 이 응답 전체 선택 <span>{row[0]}</span></label>
            <button type="button" aria-label={row[0] + ' 응답 다운로드'}
              onClick={() => downloadResponses([responsePreview.ids[index]])}>TXT 다운로드</button>
            </div>
            <details>
            <summary>{row[0]} 응답</summary>
            <dl>{responsePreview.headers.slice(1).map((question, offset) => question && row[offset + 1]
              ? <div key={offset}><dt>{question}</dt><dd>{row[offset + 1]}</dd></div> : null)}</dl>
            </details>
          </div>)}
          <div className="survey-selection-actions"><button type="button" className="primary" disabled={!selectedResponses.length || generating}
            onClick={() => void generateFromSelection()}>
            {waitingForAgent ? '다른 작업 완료 대기 중…' : generating ? '질문지 만드는 중…' : `선택한 ${selectedResponses.length}건으로 질문지 만들기`}
          </button><button type="button" disabled={!selectedResponses.length}
            onClick={() => downloadResponses(selectedResponses)}>선택한 응답 다운로드</button></div>
        </>}
    </dialog>
    {message && <p role="status">{message}</p>}
  </section>;
}

function InterviewQuestionnaire({projectId}: {projectId: string}) {
  const path = '/projects/' + projectId + '/agents';
  const [result, setResult] = useState<AgentResult>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    api<Record<string, AgentResult>>(path).then(agents => {
      if (active) setResult(agents['0']);
    }).catch(error => {if (active) setError(error.message);});
    return () => {active = false;};
  }, [path]);

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const settings = Object.fromEntries(new FormData(event.currentTarget));
    setSaving(true);
    setError('');
    setNotice('');
    try {
      setResult(await api<AgentResult>(path + '/0', 'PUT', settings));
      setNotice('질문지 작성 설정을 저장했습니다.');
    } catch (error) {
      setError(error instanceof Error ? error.message : '설정을 저장하지 못했습니다.');
    } finally {
      setSaving(false);
    }
  }

  return <div className="questionnaire-tools">
    <section>
      <h3>AI 작성 설정</h3>
      {result && <form key={JSON.stringify([result.instructions, result.model, result.skills])} onSubmit={saveSettings}>
        <label>작성 지침<textarea name="instructions" rows={5} maxLength={12000}
          defaultValue={result.instructions} required disabled={saving} /></label>
        <label>AI 모델<select name="model" defaultValue={result.model ?? ''} disabled={saving}>
          <AgentModelOptions fallback={result.default_model} />
        </select></label>
        <SkillList value={result.skills ?? ''} disabled={saving} builtIn={result.built_in_skills} />
        <button type="submit" disabled={saving}>{saving ? '저장 중…' : '작성 설정 저장'}</button>
      </form>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert" className="error">{error}</p>}
    </section>
    <div>
      <GoogleSurveyConnection projectId={projectId} onGenerated={setResult} />
      <section className="interview-questionnaire">
        <h3>생성 결과</h3>
        {result?.output ? <ResultDialog title="대면 인터뷰 질문지"><DocumentView content={result.output} /></ResultDialog>
          : <p>사용할 설문 응답을 선택하면 질문지를 만들 수 있습니다.</p>}
      </section>
    </div>
  </div>;
}

type WorkflowProposal = {
  base: WorkflowDefinition;
  prompt_edit?: {node: string; previous: string; instructions: string} | null;
  proposal: {
    reply: string;
    agents: WorkflowDefinition['custom_agents'];
    links: WorkflowDefinition['links'];
    tools?: {node: string; kind: 'skill' | 'mcp'; name: string; source?: string; instructions?: string}[];
  };
};

type RunStatus = 'running' | 'done' | 'waiting' | 'failed' | 'interrupted';
type RunEvent = {node: string; title: string; status: RunStatus; at: number; message: string; duration?: number};
type WorkflowRun = {id: string; at: number; total: number; status: RunStatus; events: RunEvent[]};
const runLabels: Record<RunStatus, string> = {
  running: '실행 중', done: '완료', waiting: '조건 대기', failed: '실패', interrupted: '기록 중단',
};
const runTime = (at: number) => new Date(at).toLocaleTimeString('ko-KR');

function Attachments({project, initialNode, initialRound, close, edit, importWorkflow, saveToLibrary, reload}: {project: Project; initialNode?: string; initialRound?: number; close: () => void; edit: () => void; importWorkflow: () => void; saveToLibrary: () => void;
  // Reads the project list again, for what the project itself carries (its 1차·2차 judgments).
  reload: () => void}) {
  const roundsPath = '/projects/' + project.id + '/interview-rounds';
  const [rounds, setRounds] = useState<InterviewRound[]>([]);
  const [viewedRound, setViewedRound] = useState<number | undefined>(initialRound);
  const [roundBusy, setRoundBusy] = useState(false);
  // Deleting a round changes the canvas on the server, so the canvas is read again.
  const [workflowReload, setWorkflowReload] = useState(0);
  // The working round runs and takes new files. It is the latest round unless an earlier one was resumed.
  const latestRound = rounds.at(-1)?.number ?? 1;
  const currentRound = rounds.find(item => item.working)?.number ?? latestRound;
  const displayRound = viewedRound ?? currentRound;
  const round = rounds.find(item => item.number === displayRound);

  async function createRound() {
    setRoundBusy(true);
    try {
      await api<InterviewRound>(roundsPath, 'POST');
      setRounds(await api<InterviewRound[]>(roundsPath));
      // Stay on the round that was just closed. The user opens the new round from the round list.
      setViewedRound(currentRound);
      await refreshAgents();
      setAgentMessage(`${latestRound + 1}차 캔버스를 만들었습니다. 회차 선택에서 ${latestRound + 1}차를 고르세요.`);
    } catch (e) {
      setAgentMessage(e instanceof Error ? e.message : '회차를 만들지 못했습니다.');
    } finally {
      setRoundBusy(false);
    }
  }
  // 결과 초기화: what the workflow made after the questionnaire in this round goes, so it can be run again from there.
  // The server keeps the questionnaire, the inputs, the canvas and its connections, and what people wrote.
  async function resetResults() {
    setRoundBusy(true);
    try {
      await api('/projects/' + project.id + '/workflow/reset-results', 'POST');
      setPreview(null);
      await refreshAgents();
      await loadSelection();
      setRounds(await api<InterviewRound[]>(roundsPath));
      reload();
      setAgentMessage(`${currentRound}차의 질문지 뒤 결과를 지웠습니다. '전체 실행'으로 다시 돌릴 수 있습니다.`);
    } catch (e) {
      setAgentMessage(e instanceof Error ? e.message : '결과를 초기화하지 못했습니다.');
    } finally {
      setRoundBusy(false);
    }
  }
  async function reloadRounds() {
    setViewedRound(undefined);
    setRoundRecords({});
    setRounds(await api<InterviewRound[]>(roundsPath));
    await refreshAgents();
    // The working canvas changed on the server.
    setWorkflowReload(previous => previous + 1);
  }
  async function deleteRound() {
    setRoundBusy(true);
    try {
      await api(roundsPath + '/' + latestRound, 'DELETE');
      await reloadRounds();
      setAgentMessage(latestRound === currentRound
        ? `${latestRound}차를 삭제하고 ${latestRound - 1}차로 돌아왔습니다.` : `${latestRound}차를 삭제했습니다.`);
    } catch (e) {
      setAgentMessage(e instanceof Error ? e.message : '회차를 삭제하지 못했습니다.');
    } finally {
      setRoundBusy(false);
    }
  }
  // Makes the round being viewed the working round, so it can run again. The other rounds stay as records.
  async function resumeRound(number: number) {
    setRoundBusy(true);
    try {
      await api(roundsPath + '/' + number + '/resume', 'POST');
      await reloadRounds();
      setAgentMessage(`${number}차를 다시 진행합니다. 다른 회차는 기록으로 남아 있습니다.`);
    } catch (e) {
      setAgentMessage(e instanceof Error ? e.message : '회차를 바꾸지 못했습니다.');
    } finally {
      setRoundBusy(false);
    }
  }
  const path = '/projects/' + project.id + '/attachments';
  const [files, setFiles] = useState<Attachment[] | null>(null);
  const [kind, setKind] = useState<Kind>('survey');
  const agentPath = '/projects/' + project.id + '/agents';
  const [liveAgents, setAgents] = useState<Record<string, AgentResult>>({});
  const [usage, setUsage] = useState<Record<string, Usage>>({});
  const [allUsage, setAllUsage] = useState<UsageSum>();
  // Every node of this project added up, to set one node's share against.
  const projectUsage = Object.values(usage).reduce<UsageSum>((sum, item) => ({runs: sum.runs + item.runs, total: {
    input_tokens: sum.total.input_tokens + item.total.input_tokens,
    cached_input_tokens: sum.total.cached_input_tokens + item.total.cached_input_tokens,
    output_tokens: sum.total.output_tokens + item.total.output_tokens}}),
    {runs: 0, total: {input_tokens: 0, cached_input_tokens: 0, output_tokens: 0}});
  const [runBusy, setAgentBusy] = useState(false);
  // A past round shows the results kept for that round and is read-only.
  const pastRound = displayRound !== currentRound;
  type RoundRecord = {results: Record<string, string>; workflow: WorkflowDefinition | null; approved: boolean | null};
  const [roundRecords, setRoundRecords] = useState<Record<number, RoundRecord>>({});
  // The previous round feeds the "previous round results" node of the canvas being viewed.
  const previousRound = displayRound - 1;
  useEffect(() => {
    let active = true;
    for (const number of [pastRound ? displayRound : 0, previousRound]) {
      if (number < 1) continue;
      void api<RoundRecord>(roundsPath + '/' + number + '/results').then(record => {
        if (active) setRoundRecords(previous => ({...previous, [number]: record}));
      }).catch(() => {});
    }
    return () => {active = false;};
  }, [roundsPath, displayRound, previousRound, pastRound]);
  const roundRecord = pastRound ? roundRecords[displayRound] : undefined;
  const pastOutputs = roundRecord?.results ?? {};
  const agents = pastRound
    ? Object.fromEntries([...new Set([...Object.keys(liveAgents), ...Object.keys(pastOutputs)])].map(id => [id, {
      ...(liveAgents[id] ?? {instructions: '', model: '', skills: ''}),
      output: id === '0' ? round?.guide ?? '' : pastOutputs[id] ?? '',
      approved: id === '3' && (roundRecord?.approved ?? Boolean(pastOutputs['3']))} as AgentResult]))
    : liveAgents;
  const agentBusy = runBusy || pastRound;
  const [activeStages, setActiveStages] = useState<string[]>([]);
  const prototypeRunning = activeStages.includes('p');
  const [prototypePhase, setPrototypePhase] = useState<'planning' | 'rendering' | null>(null);
  useEffect(() => {
    if (!prototypeRunning) {
      setPrototypePhase(null);
      return;
    }
    let active = true;
    async function refreshPhase() {
      try {
        const {phase} = await api<{phase: 'planning' | 'rendering' | null}>('/projects/' + project.id + '/prototype-progress');
        if (active && phase) setPrototypePhase(phase);
      } catch {
        // The run request reports execution errors.
      }
    }
    void refreshPhase();
    const timer = window.setInterval(refreshPhase, 1000);
    return () => {active = false; window.clearInterval(timer);};
  }, [project.id, prototypeRunning]);
  const activeStage = activeStages[0] ?? '';
  const setNodeActive = (node: string, running: boolean) => setActiveStages(previous =>
    running ? [...new Set([...previous, node])] : previous.filter(id => id !== node));
  const [failedStage, setFailedStage] = useState('');
  const [handoff, setHandoff] = useState<{target: string; sources: string[]}>();
  const [agentMessage, setAgentMessage] = useState('');
  // A run that could not start or was cut short is announced in a dialog, so nobody is left wondering whether it is broken.
  const [runProblem, setRunProblem] = useState<{title: string; text: string; hint: string}>();
  const runProblemDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (runProblem && !runProblemDialog.current?.open) runProblemDialog.current?.showModal();
  }, [runProblem]);
  function reportRunProblem(error: unknown, what = '') {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    // A run the person stopped is not a problem to explain.
    if (error instanceof Error && error.message.startsWith('실행을 멈췄습니다')) return;
    const text = error instanceof Error ? error.message : '다시 시도해 주세요.';
    if (error instanceof ApiError && error.status === 0) setRunProblem({
      title: '서버에 연결할 수 없어요', text: '서버가 꺼져 있거나 다시 켜지는 중이에요. 실행하던 작업이 있었다면 중단됐을 수 있습니다.',
      hint: '1~2분 뒤에 다시 실행해 주세요. 계속 안 되면 관리자에게 알려 주세요.'});
    else if (isAgentBusyError(error) || text.includes('다른 작업이 끝나지 않아')) setRunProblem({
      title: '지금은 실행할 수 없어요', text, hint: '앞선 작업이 끝난 뒤 다시 실행해 주세요.'});
    else setRunProblem({title: (what ? what + ' ' : '') + '실행에 실패했어요', text, hint: '자세한 이유는 로그 탭의 실행 기록에서 볼 수 있어요.'});
  }
  const [comparisonEvidence, setComparisonEvidence] = useState('');
  async function refreshAgents() {
    const [results, usageByStage] = await Promise.all([
      api<Record<string, AgentResult>>(agentPath),
      api<Record<string, Usage>>('/projects/' + project.id + '/agent-usage'),
    ]);
    setAgents(results);
    setUsage(usageByStage);
    void api<UsageSum>('/agent-usage').then(setAllUsage).catch(() => {});
    return results;
  }
  useEffect(() => {
    let active = true;
    void api<InterviewRound[]>(roundsPath).then(items => {
      if (active) setRounds(items);
    }).catch(() => {});
    return () => {active = false;};
  }, [roundsPath, liveAgents['0']?.output]);
  useEffect(() => {void refreshAgents().catch(e => setAgentMessage(e.message));}, [agentPath]);
  useEffect(() => {
    if (agentBusy) return;
    let active = true;
    let refreshing = false;
    const timer = window.setInterval(async () => {
      if (refreshing || document.hidden) return;
      refreshing = true;
      try {
        const [results, usageByStage, attachments] = await Promise.all([
          api<Record<string, AgentResult>>(agentPath),
          api<Record<string, Usage>>('/projects/' + project.id + '/agent-usage'),
          api<Attachment[]>(path),
        ]);
        if (active) {
          setAgents(results);
          setUsage(usageByStage);
          setFiles(attachments);
        }
      } catch {
        // Keep the current results if a background refresh fails.
      } finally {
        refreshing = false;
      }
    }, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [agentBusy, agentPath, path, project.id]);
  const runStorageKey = 'ax-executions:' + project.id;
  const [runs, setRuns] = useState<WorkflowRun[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(runStorageKey) ?? '[]') as WorkflowRun[];
      return saved.map(run => run.status === 'running' ? {...run, status: 'interrupted'} : run);
    } catch {
      return [];
    }
  });
  const [viewRunId, setViewRunId] = useState('');
  const [runPanelOpen, setRunPanelOpen] = useState(false);
  const executionInspector = useRef<HTMLElement>(null);
  const [inspectorTab, setInspectorTab] = useState<'settings' | 'conditions' | 'logs' | 'result'>(
    initialNode && !['survey', 'interview', '0', 'approve'].includes(initialNode) ? 'result' : 'settings');
  const viewedRun = runs.find(run => run.id === viewRunId) ?? runs[0];

  useEffect(() => {
    try {localStorage.setItem(runStorageKey, JSON.stringify(runs));} catch {
      // Records remain available for this visit when browser storage is unavailable.
    }
  }, [runStorageKey, runs]);

  function beginRun(total: number) {
    const id = newId();
    const run: WorkflowRun = {id, at: Date.now(), total, status: 'running', events: []};
    setRuns(previous => [run, ...previous].slice(0, 20));
    setViewRunId(id);
    setRunPanelOpen(true);
    return id;
  }

  function updateRun(id: string, status?: RunStatus, event?: Omit<RunEvent, 'at'>) {
    const at = Date.now();
    setRuns(previous => previous.map(run => run.id === id ? {...run, status: status ?? run.status,
      events: event ? [...run.events, {...event, at}] : run.events} : run));
  }

  const executionRequests = useRef(new Set<AbortController>());
  useEffect(() => {
    const requests = executionRequests.current;
    return () => requests.forEach(controller => controller.abort());
  }, []);

  async function executeNode(path: string, body: unknown, run: string, node: string, title: string) {
    const controller = new AbortController();
    executionRequests.current.add(controller);
    const deadline = Date.now() + 240_000;
    let waiting = false;
    try {
      while (!controller.signal.aborted) {
        try {
          await api(agentPath + path, 'POST', body, controller.signal);
          return;
        } catch (error) {
          if (!isAgentBusyError(error)) throw error;
          if (Date.now() >= deadline) {
            throw new Error('4분 동안 다른 작업이 끝나지 않아 실행 대기를 종료했습니다. 다시 실행해 주세요.');
          }
          if (!waiting) {
            waiting = true;
            const message = '다른 에이전트가 실행 중입니다. 완료되면 자동으로 다시 시도합니다.';
            setNodeActive(node, false);
            setAgentMessage(message);
            updateRun(run, undefined, {node, title, status: 'waiting', message});
          }
          await new Promise(resolve => window.setTimeout(resolve, 3000));
        }
      }
      throw new DOMException('실행 대기 중 화면을 닫았습니다.', 'AbortError');
    } finally {
      executionRequests.current.delete(controller);
    }
  }

  function deleteRun(run: WorkflowRun) {
    if (run.status === 'running' || !window.confirm('선택한 실행 기록을 삭제할까요?')) return;
    setRuns(previous => previous.filter(item => item.id !== run.id));
    setViewRunId('');
  }

  function stageStatus(id: string, complete: boolean, awaitingApproval = false): StageStatus {
    if (activeStages.includes(id)) return 'running';
    if (failedStage === id) return 'failed';
    if (complete) return 'done';
    return awaitingApproval ? 'approval' : 'idle';
  }

  // Stops the nodes that are running now. The server ends their AI process without saving, so earlier results stay.
  const [stopping, setStopping] = useState(false);
  async function stopRunning() {
    if (!activeStages.length || stopping) return;
    setStopping(true);
    setAgentMessage('실행을 멈추는 중…');
    try {
      await Promise.all(activeStages.filter(id => id !== 'approve').map(id => api(agentPath + '/' + id + '/stop', 'POST').catch(() => {})));
    } finally {
      setStopping(false);
    }
  }

  async function agentAction(path: string, method: string, body?: unknown, stageId = '') {
    const run = stageId ? beginRun(1) : undefined;
    const started = Date.now();
    const title = stageId ? nodeTitle(stageId) : '';
    if (run) updateRun(run, undefined, {node: stageId, title, status: 'running', message: '노드 실행을 시작했습니다.'});
    setAgentBusy(true);
    if (stageId) setNodeActive(stageId, true);
    setFailedStage('');
    setAgentMessage(stageId ? '에이전트 실행 중…' : '지침 저장 중…');
    try {
      if (run) await executeNode(path, body, run, stageId, title);
      else await api(agentPath + path, method, body);
      if (run) updateRun(run, 'done', {node: stageId, title, status: 'done', message: '결과를 저장했습니다.', duration: Date.now() - started});
      await refreshAgents().catch(() => {});
      setAgentMessage(stageId ? '실행 결과를 저장했습니다.' : '지침을 저장했습니다.');
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : '작업에 실패했습니다.';
      // A run the person stopped leaves the node as it was, not marked as failed.
      if (!message.startsWith('실행을 멈췄습니다')) setFailedStage(stageId);
      if (run) updateRun(run, 'failed', {node: stageId, title, status: 'failed', message, duration: Date.now() - started});
      setAgentMessage(message);
      if (stageId) reportRunProblem(e, title);
      return false;
    } finally {
      if (stageId) setNodeActive(stageId, false);
      setAgentBusy(false);
    }
  }

  const workflowPath = '/projects/' + project.id + '/workflow';
  const [liveWorkflow, setWorkflow] = useState<WorkflowDefinition>();
  const [liveSavedWorkflow, setSavedWorkflow] = useState<WorkflowDefinition>();
  // A finished round shows the canvas kept for it. Older rounds without one fall back to the current canvas.
  const roundCanvas = roundRecord?.workflow ?? undefined;
  const workflow = roundCanvas ?? liveWorkflow;
  const savedWorkflow = roundCanvas ?? liveSavedWorkflow;
  const [savingWorkflow, setSavingWorkflow] = useState(false);
  const [workflowPrompt, setWorkflowPrompt] = useState('');
  const [workflowChatModel, setWorkflowChatModel] = useState('');
  const [workflowChat, setWorkflowChat] = useState<{role: 'user' | 'assistant'; text: string}[]>([]);
  const [workflowProposal, setWorkflowProposal] = useState<WorkflowProposal>();
  const [proposingWorkflow, setProposingWorkflow] = useState(false);
  const [applyingWorkflowProposal, setApplyingWorkflowProposal] = useState(false);
  const [workflowChatError, setWorkflowChatError] = useState('');
  const workflowChatLog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const log = workflowChatLog.current;
    if (!log) return;
    const latest = log.lastElementChild;
    if (latest instanceof HTMLElement && latest.offsetHeight > log.clientHeight) {
      log.scrollTop = latest.offsetTop - 8;
    } else {
      log.scrollTop = log.scrollHeight;
    }
  }, [workflowChat, proposingWorkflow, workflowChatError]);
  const workflowDirty = JSON.stringify(workflow && {...workflow, positions: {}, stage_positions: null}) !==
    JSON.stringify(savedWorkflow && {...savedWorkflow, positions: {}, stage_positions: null});
  const stagePositionsDirty = JSON.stringify(workflow?.stage_positions ?? {}) !== JSON.stringify(savedWorkflow?.stage_positions ?? {});
  const positionsDirty = JSON.stringify(workflow?.positions) !== JSON.stringify(savedWorkflow?.positions);
  const layoutSave = useRef<Promise<void> | null>(null);
  const [layoutRevision, setLayoutRevision] = useState(0);
  const linksDirty = Boolean(workflow && savedWorkflow &&
    (JSON.stringify(workflow.links) !== JSON.stringify(savedWorkflow.links) ||
      JSON.stringify(workflow.prototype_feedback) !== JSON.stringify(savedWorkflow.prototype_feedback) ||
      JSON.stringify(workflow.round_links ?? []) !== JSON.stringify(savedWorkflow.round_links ?? []) ||
      JSON.stringify(workflow.stage_handles ?? {}) !== JSON.stringify(savedWorkflow.stage_handles ?? {}) ||
      JSON.stringify(workflow.stage_bends ?? {}) !== JSON.stringify(savedWorkflow.stage_bends ?? {})));
  const attemptedAutosave = useRef<WorkflowDefinition | undefined>(undefined);
  const workflowDraftKey = 'ax-workflow-draft:' + project.id;
  useEffect(() => {
    let active = true;
    api<WorkflowDefinition>(workflowPath).then(definition => {
      if (!active) return;
      let draft: WorkflowDefinition | undefined;
      let staleDraft = false;
      try {
        const stored = sessionStorage.getItem(workflowDraftKey);
        if (stored) {
          const parsed = JSON.parse(stored);
          const candidate = parsed.workflow ?? parsed;
          const matches = parsed.base
            ? JSON.stringify(parsed.base) === JSON.stringify(definition)
            : JSON.stringify(candidate.links) === JSON.stringify(definition.links);
          if (matches && Array.isArray(candidate.links) && Array.isArray(candidate.custom_agents)) {
            draft = candidate;
          } else {
            staleDraft = true;
            // Keep the old draft available without applying it to the current server graph.
            sessionStorage.setItem(workflowDraftKey + ':previous', stored);
            sessionStorage.removeItem(workflowDraftKey);
          }
        }
      } catch {
        // The server copy remains available when browser storage is unavailable.
      }
      setWorkflow(draft ?? definition);
      setSavedWorkflow(definition);
      if (staleDraft) setAgentMessage('저장된 연결선을 표시합니다. 이전 편집본은 별도로 보관했습니다.');
      else if (draft) setAgentMessage('저장 전 편집 내용을 복원했습니다.');
    }).catch(e => {if (active) setAgentMessage(e.message);});
    return () => {active = false;};
  }, [workflowPath, workflowDraftKey, workflowReload]);

  function editWorkflow(definition: WorkflowDefinition) {
    if (pastRound) return;
    try {
      sessionStorage.setItem(workflowDraftKey, JSON.stringify({workflow: definition, base: savedWorkflow}));
    } catch {
      // Explicit server saves remain available when browser storage is unavailable.
    }
    setWorkflow(definition);
  }

  async function downloadWorkflow() {
    try {
      const bundle = await api<object>(workflowPath + '/export');
      const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], {type: 'application/json'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = project.name.replace(/[\/:*?"<>|]/g, '-') + '.workflow.json';
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setAgentMessage('워크플로우 JSON을 다운로드했습니다.');
    } catch (e) {
      setAgentMessage(e instanceof Error ? e.message : '워크플로우를 다운로드하지 못했습니다.');
    }
  }

  function restoreSavedLinks() {
    if (!workflow || !savedWorkflow) return;
    const savedCustomIds = new Set(savedWorkflow.custom_agents.map(node => node.id));
    const currentCustomIds = new Set(workflow.custom_agents.map(node => node.id));
    const present = (id: string) => !savedCustomIds.has(id) || currentCustomIds.has(id);
    editWorkflow({...workflow, prototype_feedback: savedWorkflow.prototype_feedback &&
      (workflow.hidden_interview_nodes ?? []).some(id => id === 'p' || id === '1') ? false : savedWorkflow.prototype_feedback,
      ...(savedWorkflow.round_links || workflow.round_links ? {round_links: (savedWorkflow.round_links ?? []).filter(link =>
        present(link.source) && present(link.target) &&
        ![link.source, link.target].some(id => (workflow.hidden_interview_nodes ?? []).includes(id)))} : {}),
      links: savedWorkflow.links.filter(link =>
      present(link.source) && present(link.target))});
    setAgentMessage('마지막 저장 상태의 연결선을 불러왔습니다.');
  }

  async function requestWorkflowProposal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = workflowPrompt.trim();
    if (!message || !workflow || workflowDirty || agentBusy || savingWorkflow || proposingWorkflow) return;
    setProposingWorkflow(true);
    setWorkflowChatError('');
    setWorkflowChat(previous => [...previous, {role: 'user', text: message}]);
    setWorkflowPrompt('');
    try {
      const result = await api<WorkflowProposal>(workflowPath + '/chat', 'POST', {message, model: workflowChatModel, history: workflowChat.slice(-8), selected_node: selectedNode});
      setWorkflowChat(previous => [...previous, {role: 'assistant', text: result.proposal.reply}]);
      setWorkflowProposal(result.prompt_edit || result.proposal.agents.length || result.proposal.links.length || result.proposal.tools?.length
        ? result : undefined);
    } catch (error) {
      setWorkflowPrompt(message);
      setWorkflowChatError(error instanceof Error ? error.message : '변경안을 만들지 못했습니다.');
    } finally {
      setProposingWorkflow(false);
    }
  }

  async function saveWorkflow(chat?: WorkflowProposal, draft = workflow) {
    if (!workflow || !savedWorkflow || (chat && (workflowDirty || savingWorkflow || agentBusy))) return;
    setSavingWorkflow(true);
    if (chat) setApplyingWorkflowProposal(true);
    setAgentMessage('워크플로우를 저장하는 중…');
    try {
      await layoutSave.current;
      const saved = chat
        ? await api<WorkflowDefinition>(workflowPath + '/chat/apply', 'POST', chat)
        : await api<WorkflowDefinition>(workflowPath, 'PUT', draft);
      if (chat) {
        setWorkflowProposal(undefined);
        setWorkflowChat(previous => [...previous, {role: 'assistant', text: '변경안을 캔버스에 적용하고 저장했습니다.'}]);
      }
      setWorkflow(saved);
      setSavedWorkflow(saved);
      try {sessionStorage.removeItem(workflowDraftKey);} catch {
        // The workflow is already saved on the server.
      }
      setAgentMessage('워크플로우를 저장했습니다.');
      await refreshAgents().catch(() => {});
    } catch (e) {
      const message = e instanceof Error ? e.message : '워크플로우를 저장하지 못했습니다.';
      if (chat) setWorkflowChatError(message);
      setAgentMessage(message);
    } finally {
      if (chat) setApplyingWorkflowProposal(false);
      setSavingWorkflow(false);
    }
  }

  useEffect(() => {
    if (!workflow || !linksDirty || savingWorkflow || agentBusy || attemptedAutosave.current === workflow) return;
    attemptedAutosave.current = workflow;
    void saveWorkflow();
  }, [workflow, linksDirty, savingWorkflow, agentBusy]);

  // Places in the sorted-by-stage view save themselves the same way, apart from the free layout.
  useEffect(() => {
    if (!workflow || !savedWorkflow || workflowDirty || !stagePositionsDirty || savingWorkflow || agentBusy) return;
    const positions = workflow.stage_positions ?? {};
    const timer = window.setTimeout(() => {
      void api<WorkflowDefinition['positions']>(workflowPath + '/stage-positions', 'PATCH', positions)
        .then(saved => setSavedWorkflow(previous => previous && {...previous, stage_positions: saved}))
        .catch(error => {
          if (!(error instanceof ApiError && error.status === 409)) {
            setAgentMessage('노드 배치를 자동 저장하지 못했습니다. 연결을 확인하면 다시 시도합니다.');
          }
        });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [workflow, savedWorkflow, workflowDirty, stagePositionsDirty, savingWorkflow, agentBusy, workflowPath]);

  useEffect(() => {
    if (!workflow || !savedWorkflow || workflowDirty || !positionsDirty || savingWorkflow || agentBusy) return;
    const positions = workflow.positions;
    const timer = window.setTimeout(() => {
      if (layoutSave.current) return;
      const request = api<WorkflowDefinition['positions']>(workflowPath + '/positions', 'PATCH', positions)
        .then(saved => {
          setSavedWorkflow(previous => previous && {...previous, positions: saved});
        })
        .catch(error => {
          if (!(error instanceof ApiError && error.status === 409)) {
            setAgentMessage('노드 배치를 자동 저장하지 못했습니다. 연결을 확인하면 다시 시도합니다.');
          }
        })
        .finally(() => {
          layoutSave.current = null;
          setLayoutRevision(value => value + 1);
        });
      layoutSave.current = request;
    }, layoutRevision ? 1500 : 500);
    return () => window.clearTimeout(timer);
  }, [workflow, savedWorkflow, workflowDirty, positionsDirty, savingWorkflow, agentBusy, layoutRevision, workflowPath]);

  // The "과제 선정" node: a person reads the rating and decides, and only "진행" lets the next steps run.
  const selectionPath = '/projects/' + project.id + '/selection';
  const [selection, setSelection] = useState<SelectionView>();
  const [selectionBusy, setSelectionBusy] = useState(false);
  const [selectionProblem, setSelectionProblem] = useState('');
  const selectionDialog = useRef<HTMLDialogElement>(null);
  const analysisOutput = agents['1']?.output;
  async function loadSelection() {
    try {
      const view = await api<SelectionView>(selectionPath);
      setSelection(view);
      return view;
    } catch {
      return undefined;
    }
  }
  useEffect(() => {
    if (!savedWorkflow?.selection_node) {
      setSelection(undefined);
      return;
    }
    void loadSelection();
  }, [selectionPath, savedWorkflow?.selection_node, analysisOutput]);
  async function decide(choice: 'go' | 'hold' | 'drop' | '', reason: string, thenRun = false) {
    setSelectionBusy(true);
    setSelectionProblem('');
    try {
      setSelection(choice ? await api<SelectionView>(selectionPath, 'POST', {choice, reason})
        : await api<SelectionView>(selectionPath, 'DELETE'));
      if (thenRun) {
        selectionDialog.current?.close();
        void runWorkflow();
      }
    } catch (error) {
      setSelectionProblem(error instanceof Error ? error.message : '결정을 저장하지 못했습니다.');
    } finally {
      setSelectionBusy(false);
    }
  }

  const rolloutPath = '/projects/' + project.id + '/rollout';
  const [rollout, setRollout] = useState<RolloutView>();
  const [rolloutBusy, setRolloutBusy] = useState(false);
  const [rolloutProblem, setRolloutProblem] = useState('');
  const rolloutDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!savedWorkflow?.rollout_node) {
      setRollout(undefined);
      return;
    }
    let active = true;
    void api<RolloutView>(rolloutPath).then(view => {if (active) setRollout(view);}).catch(() => {});
    return () => {active = false;};
  }, [rolloutPath, savedWorkflow?.rollout_node]);
  // Every change on the "현장 적용" screen answers with the whole view, so one helper sends and shows it.
  async function rolloutAction(path: string, method: string, body?: unknown) {
    setRolloutBusy(true);
    setRolloutProblem('');
    try {
      const result = await api<RolloutView | {token: string}>(rolloutPath + path, method, body);
      setRollout('token' in result && !('feedback' in result) ? previous => previous && {...previous, token: result.token} : result as RolloutView);
      return true;
    } catch (error) {
      setRolloutProblem(error instanceof Error ? error.message : '저장하지 못했습니다.');
      return false;
    } finally {
      setRolloutBusy(false);
    }
  }

  async function runWorkflow({approve = false, restart = false} = {}) {
    if (!workflow || workflowDirty || savingWorkflow) return;
    await layoutSave.current;
    const participating = new Set(workflow.links.flatMap(link => [link.source, link.target]));
    if (approve && interviewVisible('approve')) participating.add('approve');
    workflow.custom_agents.forEach(node => participating.add(node.id));
    const runnable = [...participating].filter(id => id !== 'survey' && id !== 'interview' && id !== 'rollout' && !isPreviousRoundNode(id));
    if (!runnable.length) {
      setAgentMessage('단독으로 실행할 노드를 선택하고 노드 실행을 누르세요.');
      return;
    }
    if (restart && Object.values(agents).some(agent => agent.output) &&
        !window.confirm('처음부터 다시 실행하면 기존 분석과 이후 결과 및 승인이 갱신됩니다. 계속할까요?')) {
      return;
    }
    const run = beginRun(runnable.length);
    setAgentBusy(true);
    setFailedStage('');
    setAgentMessage('실행할 단계를 확인하는 중…');
    const completed = new Set<string>();
    const failed = new Set<string>();
    let firstFailure: {error: unknown; title: string} | undefined;
    const waiting = new Set<string>();
    const completedThisRun = new Set<string>();
    const remaining = new Set(runnable);
    const dependencies = (id: string) => workflow.links
      .filter(link => link.target === id && participating.has(link.source) && runnable.includes(link.source))
      .map(link => link.source);

    try {
      let results = await refreshAgents();
      let decided = workflow.selection_node ? (await loadSelection())?.current?.choice : undefined;
      while (remaining.size) {
        const ready = [...remaining].filter(id => dependencies(id).every(source => !remaining.has(source))).slice(0, 3);
        if (!ready.length) throw new Error('순환 연결을 제거한 뒤 다시 실행하세요.');
        const batch = ready.filter(id => {
          const title = nodeTitle(id);
          // The run stops at "과제 선정" until a person has said "진행"; everything after it waits with it.
          if (id === 'select' && dependencies(id).every(source => completed.has(source)) && decided !== 'go') {
            remaining.delete(id);
            waiting.add(id);
            updateRun(run, undefined, {node: id, title, status: 'waiting', message: decided
              ? `'${decisionWords[decided]}'로 결정된 과제라 여기서 멈춥니다.` : '진행·보류·제외 중 하나를 결정해야 다음 단계로 넘어갑니다.'});
            return false;
          }
          if (dependencies(id).some(source => !completed.has(source)) || (id === 'approve' && !results['3']?.approved && !approve)) {
            remaining.delete(id);
            waiting.add(id);
            updateRun(run, undefined, {node: id, title, status: 'waiting',
              message: id === 'approve' ? '연결된 앞 단계의 완료 또는 담당자 승인이 필요합니다.' : '연결된 앞 단계가 완료될 때까지 기다립니다.'});
            return false;
          }
          const reusable = id === 'approve' ? results['3']?.approved : id === 'select' ? true
            : results[id]?.output && !(restart && (id === '1' || id === '5'));
          if (!reusable) return true;
          remaining.delete(id);
          completed.add(id);
          updateRun(run, undefined, {node: id, title, status: 'done',
            message: id === 'select' ? "'진행'으로 결정되어 있습니다." : '기존 결과를 사용했습니다.'});
          return false;
        });
        // Approval writes the shared plan. Keep it separate from model execution.
        const executing = batch.includes('approve') ? ['approve'] : batch;
        if (!executing.length) continue;
        const target = executing.find(id => dependencies(id).some(source => completedThisRun.has(source)));
        if (target && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          setHandoff({target, sources: dependencies(target).filter(source => completedThisRun.has(source))});
          await new Promise(resolve => window.setTimeout(resolve, 420));
          setHandoff(undefined);
        }
        setAgentMessage(executing.map(nodeTitle).join(' · ') + ' 실행 중…');
        await Promise.all(executing.map(async id => {
          const title = nodeTitle(id);
          const started = Date.now();
          setNodeActive(id, true);
          updateRun(run, undefined, {node: id, title, status: 'running', message: '노드 실행을 시작했습니다.'});
          try {
            await executeNode(id === 'approve' ? '/approve' : '/' + id + '/run',
              id === '2' ? {comparison_evidence: comparisonEvidence} : undefined, run, id, title);
            completed.add(id);
            completedThisRun.add(id);
            updateRun(run, undefined, {node: id, title, status: 'done', message: '완료했습니다.', duration: Date.now() - started});
            // Show this node's result right away while other nodes of the batch keep running.
            void refreshAgents().catch(() => {});
          } catch (error) {
            failed.add(id);
            firstFailure ??= {error, title};
            if (!(error instanceof Error && error.message.startsWith('실행을 멈췄습니다'))) setFailedStage(id);
            updateRun(run, undefined, {node: id, title, status: 'failed',
              message: error instanceof Error ? error.message : '다시 시도해 주세요.', duration: Date.now() - started});
          } finally {
            remaining.delete(id);
            setNodeActive(id, false);
          }
        }));
        results = await refreshAgents();
        // A new analysis asks for the decision again, so the answer is read after every batch.
        if (workflow.selection_node) decided = (await loadSelection())?.current?.choice;
      }
      updateRun(run, failed.size ? 'failed' : waiting.size ? 'waiting' : 'done');
      if (firstFailure) reportRunProblem(firstFailure.error, firstFailure.title);
      const undecided = !failed.size && waiting.has('select') && completed.has('1');
      setAgentMessage(failed.size ? '실패한 노드의 이유를 실행 기록에서 확인하세요.' : undecided
        ? (decided ? `과제 선정에서 '${decisionWords[decided]}'로 결정되어 다음 단계를 실행하지 않았습니다.` : '과제 선정에서 결정을 기다립니다.')
        : waiting.size ? '다음 단계의 조건을 실행 기록에서 확인하세요.' : '워크플로우를 완료했습니다.');
      if (undecided) {
        setSelectedNode('select');
        setInspectorTab('settings');
        setShowInspector(true);
        if (!decided && !selectionDialog.current?.open) selectionDialog.current?.showModal();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '다시 시도해 주세요.';
      updateRun(run, 'failed', {node: '', title: '워크플로우', status: 'failed', message});
      setAgentMessage(message);
      reportRunProblem(error, '워크플로우');
    } finally {
      setHandoff(undefined);
      setActiveStages([]);
      setAgentBusy(false);
    }
  }

  const [selectedNode, setSelectedNode] = useState(initialNode ?? 'survey');
  // A judgment opened with "이유 보기" in 과제 선정 shows a button back to it; one opened from the canvas does not.
  const [judgeFromSelection, setJudgeFromSelection] = useState(false);
  useEffect(() => { if (!isJudgeNode(selectedNode)) setJudgeFromSelection(false); }, [selectedNode]);
  const [focusConnections, setFocusConnections] = useState(true);
  // How the workflow is shown: a board of stages, a subway-style map, or the editing canvas. Remembered per browser.
  const [flowView, setFlowView] = useState<'board' | 'metro' | 'office' | 'canvas'>(() => {
    try {
      const saved = localStorage.getItem('ax-flow-view');
      return saved === 'metro' || saved === 'office' || saved === 'canvas' ? saved : 'board';
    } catch { return 'board'; }
  });
  useEffect(() => {
    try { localStorage.setItem('ax-flow-view', flowView); } catch { /* only a convenience */ }
  }, [flowView]);
  const [showInspector, setShowInspector] = useState(Boolean(initialNode));
  const [expandedAgent, setExpandedAgent] = useState("");
  const customAgents = workflow?.custom_agents ?? [];
  const hasInterviewNodes = workflow?.interview_nodes !== false;
  const hiddenInterviewNodes = workflow?.hidden_interview_nodes ?? [];
  // A judgment node is on the canvas whenever the node it is made from is: "1차" with the survey, "2차" with the analysis.
  const interviewVisible = (id: string): boolean => id === 'judge1' ? interviewVisible('survey') : id === 'judge2' ? interviewVisible('1')
    : hasInterviewNodes && (id === 'rollout' ? Boolean(workflow?.rollout_node) : id === 'select' ? Boolean(workflow?.selection_node)
    : interviewNodeIds.includes(id) && !hiddenInterviewNodes.includes(id));
  const hasWorkflowNodes = interviewNodeIds.some(interviewVisible) || customAgents.length > 0;
  const selectionStatus = !selection?.ready ? '분석 대기' : !selection.current ? '결정 대기'
    : selection.current.choice === 'go' ? '진행으로 결정' : decisionWords[selection.current.choice];
  const selectionTone: StageStatus = selection?.current?.choice === 'go' ? 'done' : selection?.ready && !selection.current ? 'approval' : 'idle';

  const rolloutStatus = rollout?.closure ? closureWords[rollout.closure.choice] : rollout?.started ? '사용 중' : '적용 전';
  const rolloutTone: StageStatus = rollout?.closure?.choice === 'solved' ? 'done' : rollout?.started && !rollout.closure ? 'approval' : 'idle';
  // Puts "현장 적용" at the end, fed by the development tasks. Nothing that exists is moved.
  function addRolloutNode() {
    if (!workflow || workflow.rollout_node || agentBusy || savingWorkflow) return;
    const from = interviewVisible('4') ? '4' : '';
    const beside = workflow.positions[from || '1'] ?? {x: 235, y: 265};
    editWorkflow({...workflow, rollout_node: true,
      // Straight under the development tasks, so the line between them is short and crosses nothing.
      positions: {...workflow.positions, rollout: {x: beside.x, y: beside.y + 170}},
      links: from ? [...workflow.links, {source: from, target: 'rollout', sourceHandle: 'bottom', targetHandle: 'top'}] : workflow.links});
    setSelectedNode('rollout');
    setInspectorTab('settings');
    setShowInspector(true);
  }
  // Puts "과제 선정" right after the analysis: what the analysis fed now passes through the decision first.
  function addSelectionNode() {
    if (!workflow || workflow.selection_node || !interviewVisible('1') || agentBusy || savingWorkflow) return;
    const moved = workflow.links.filter(link => link.source === '1');
    if (!window.confirm(`인터뷰 분석 바로 뒤에 '과제 선정' 노드를 넣을까요?\n\n` + (moved.length
      ? `인터뷰 분석에서 나가던 연결 ${moved.length}개(${moved.map(link => nodeTitle(link.target)).join(', ')})가 과제 선정을 거쳐 가도록 바뀝니다. 다른 연결은 그대로 둡니다.\n\n`
      : '') + `'진행'으로 결정해야 그 뒤 단계가 실행됩니다. 노드를 지우면 연결은 원래대로 돌아갑니다.`)) return;
    const analysis = workflow.positions['1'] ?? {x: 235, y: 73};
    editWorkflow({...workflow, selection_node: true,
      positions: {...workflow.positions, select: {x: analysis.x + 40, y: analysis.y - 170}},
      // A moved line keeps the port it arrives at; its bend belonged to the old starting point and is dropped.
      links: [...workflow.links.map(link => link.source === '1'
        ? {source: 'select', target: link.target, targetHandle: link.targetHandle} : link),
        {source: '1', target: 'select', sourceHandle: 'top', targetHandle: 'bottom'}]});
    setSelectedNode('select');
    setInspectorTab('settings');
    setShowInspector(true);
  }
  const inspectorVisible = showInspector && (interviewVisible(selectedNode) || isPreviousRoundNode(selectedNode) ||
    customAgents.some(node => node.id === selectedNode));

  async function addInterviewTemplate() {
    if (!workflow || hasInterviewNodes || agentBusy || savingWorkflow) return;
    setSavingWorkflow(true);
    try {
      const template = await api<WorkflowDefinition>(workflowPath + '/interview-template');
      editWorkflow({...workflow, interview_nodes: true, selection_node: template.selection_node,
        positions: {...workflow.positions, ...template.positions}, links: [...workflow.links, ...template.links]});
      setSelectedNode('survey');
      setShowInspector(true);
    } catch (error) {
      setAgentMessage(error instanceof Error ? error.message : '인터뷰 템플릿을 불러오지 못했습니다.');
    } finally {
      setSavingWorkflow(false);
    }
  }
  const canvasAgents = [
    ...([['1', 0], ['2', 1], ['3', 2], ['r', 5], ['4', 4], ['p', 6], ['5', 7]] as const)
      .map(([id, index]) => ({id, stage: agentStages[index]})),
    ...customAgents.map(node => ({id: node.id, stage: {
      label: '사용자 에이전트', title: node.name, input: '실행 지침 및 연결된 노드의 결과(선택)', output: '실행 지침에 따른 문서',
    }})),
  ];
  const selectedAgent = canvasAgents.find(node => node.id === selectedNode);
  // Status messages show as a short popup instead of staying above the canvas.
  const [statusToast, setStatusToast] = useState<{text: string; key: number}>();
  useEffect(() => {if (agentMessage) setStatusToast({text: agentMessage, key: Date.now()});}, [agentMessage]);
  useEffect(() => {
    if (!statusToast) return;
    const timeout = window.setTimeout(() => setStatusToast(undefined),
      Math.min(7000, 3000 + statusToast.text.length * 50));
    return () => window.clearTimeout(timeout);
  }, [statusToast]);
  // A round is complete when every connected node has a result and the plan is approved.
  const roundNodes = [...new Set([...(liveWorkflow?.links ?? []).flatMap(link => [link.source, link.target]),
    ...(liveWorkflow?.custom_agents ?? []).map(node => node.id)])]
    .filter(id => id !== 'survey' && id !== 'interview' && id !== 'rollout' && !isPreviousRoundNode(id));
  const roundComplete = roundNodes.length > 0 && roundNodes.every(id =>
    id === 'approve' ? liveAgents['3']?.approved : id === 'select' ? selection?.current?.choice === 'go' : liveAgents[id]?.output);
  const currentRoundLabel = `${currentRound}차 · ${roundComplete ? '완료' : '진행 중'}`;

  function addAgent() {
    if (!workflow || agentBusy || savingWorkflow) return;
    const id = [...'abcdefghijklmnoqstuvwxyz'].find(candidate =>
      !customAgents.some(node => node.id === candidate) &&
      !savedWorkflow?.custom_agents.some(node => node.id === candidate));
    if (!id || customAgents.length >= 12) return;
    const rightmost = Math.max(705, ...Object.values(workflow.positions).map(position => position.x));
    editWorkflow({...workflow,
      custom_agents: [...customAgents, {id, name: '새 에이전트 ' + (customAgents.length + 1),
        instructions: '연결된 입력을 참고해 요청한 작업의 결과를 작성하세요.'}],
      positions: {...workflow.positions, [id]: {x: rightmost + 235, y: 73}},
    });
    setSelectedNode(id);
    setInspectorTab('settings');
    setExpandedAgent(id);
    setShowInspector(true);
    setAgentMessage('오른쪽에서 에이전트의 이름과 역할을 정하고 노드 설정을 저장하세요.');
  }

  function deleteAgents(ids: string[]) {
    if (!workflow || agentBusy || savingWorkflow) return;
    ids = ids.filter(id => !isJudgeNode(id));
    const removed = new Set(ids.filter(id => interviewVisible(id) || customAgents.some(agent => agent.id === id)));
    if (!removed.size || !window.confirm(`선택한 노드 ${removed.size}개와 해당 연결선을 삭제할까요?`)) return;
    // Removing "과제 선정" hands the lines it passed on back to the analysis, so nothing after it is left unconnected.
    const reconnected = removed.has('select') && !removed.has('1') ? workflow.links
      .filter(link => link.source === 'select' && !removed.has(link.target) &&
        !workflow.links.some(other => other.source === '1' && other.target === link.target))
      .map(link => ({source: '1', target: link.target, targetHandle: link.targetHandle})) : [];
    editWorkflow({...workflow,
      ...(removed.has('select') ? {selection_node: false} : {}),
      ...(removed.has('rollout') ? {rollout_node: false} : {}),
      hidden_interview_nodes: [...new Set([...hiddenInterviewNodes, ...ids.filter(id => id !== 'select' && id !== 'rollout' && interviewVisible(id))])],
      positions: Object.fromEntries(Object.entries(workflow.positions).filter(([id]) => !removed.has(id))),
      stage_positions: workflow.stage_positions && Object.fromEntries(Object.entries(workflow.stage_positions).filter(([id]) => !removed.has(id))),
      custom_agents: workflow.custom_agents.filter(agent => !removed.has(agent.id)),
      ...(workflow.prototype_feedback && (removed.has('p') || removed.has('1')) ? {prototype_feedback: false} : {}),
      ...(workflow.round_links ? {round_links: workflow.round_links.filter(link =>
        !removed.has(link.source) && !removed.has(link.target))} : {}),
      links: [...workflow.links.filter(link => !removed.has(link.source) && !removed.has(link.target)), ...reconnected],
    });
    if (removed.has(selectedNode)) setShowInspector(false);
    setAgentMessage('노드를 삭제했습니다. 워크플로우를 저장하면 적용됩니다.');
  }

  function renderAgent({id, stage}: typeof canvasAgents[number]) {
    const custom = customAgents.find(node => node.id === id);
    const newAgent = custom && !savedWorkflow?.custom_agents.some(node => node.id === id);
    const result = newAgent ? {instructions: custom.instructions, model: custom.model ?? '',
      skills: custom.skills ?? '', output: '', approved: false} : agents[id];
    const status = stageStatus(id, Boolean(result?.output));
    return <StageCard key={id} projectId={project.id} stage={stage} status={status} editableName={custom?.name} openSettings={expandedAgent === id} extensionsEnabled={!newAgent}
      result={result} usage={usage[id]} projectUsage={projectUsage} allUsage={allUsage} openResult={() => setInspectorTab('result')} pending={agentBusy || savingWorkflow} runBlocked={workflowDirty}
      comparisonEvidence={comparisonEvidence} setComparisonEvidence={setComparisonEvidence}
      save={async (settings, name) => {
        if (custom && !name) {
          setAgentMessage('에이전트 이름을 입력하세요.');
          return;
        }
        if (workflow && custom && name && (newAgent || name !== custom.name)) {
          const updated = {...workflow, custom_agents: workflow.custom_agents.map(node =>
            node.id === id ? {...node, ...(newAgent ? settings : {}), name} : node)};
          if (newAgent || await agentAction('/' + id, 'PUT', settings)) {
            editWorkflow(updated);
            await saveWorkflow(undefined, updated);
          }
          return;
        }
        await agentAction('/' + id, 'PUT', settings);
      }}
      run={evidence => void agentAction('/' + id + '/run', 'POST',
        id === '2' ? {comparison_evidence: evidence} : undefined, id)}
      stop={activeStages.includes(id) ? () => void stopRunning() : undefined} stopping={stopping} />;
  }
  const [pasteSurvey, setPasteSurvey] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {if (notice) setStatusToast({text: notice, key: Date.now()});}, [notice]);
  const [preview, setPreview] = useState<Attachment | null>(null);
  const [readiness, setReadiness] = useState<TranscriptionReadiness | null>(null);
  const [transcribing, setTranscribing] = useState<string | null>(null);
  const [transcriptionErrors, setTranscriptionErrors] = useState<Record<string, string>>({});

  async function checkReadiness() {
    const status = await api<TranscriptionReadiness>('/transcription/readiness')
      .catch(() => ({ready: false, connected: false, message: '텍스트 변환 준비 상태를 확인하지 못했습니다.'}));
    setReadiness(status);
    return status;
  }

  useEffect(() => {
    if (!hasInterviewNodes) return;
    void checkReadiness();
    const timer = window.setInterval(() => void checkReadiness(), 15_000);
    return () => window.clearInterval(timer);
  }, [project.id, hasInterviewNodes]);
  useEffect(() => {
    api<Attachment[]>(path).then(setFiles).catch(e => setError(e.message));
  }, [path]);
  // While a recording waits for the Mac helper or the server, look again every ten seconds for its text.
  const queued = files?.some(file => file.transcription && file.transcription.state !== 'failed') ?? false;
  useEffect(() => {
    if (!queued) return;
    const timer = window.setInterval(() => {
      api<Attachment[]>(path).then(next => setFiles(previous => {
        const done = next.filter(file => file.kind === 'audio' && file.transcript_id &&
          previous?.some(old => old.id === file.id && old.transcription));
        if (done.length) setNotice('녹음을 텍스트로 변환해 저장했습니다. 내용을 확인한 뒤 전체 실행을 누르세요.');
        return next;
      })).catch(() => undefined);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [path, queued]);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const answer = String(data.get('survey-answer') ?? '').trim();
    const file = kind === 'survey' && pasteSurvey
      ? new File([answer], 'Google Forms 응답.txt', {type: 'text/plain'})
      : data.get('attachment');
    if (!(file instanceof File) || !file.size) {
      setError('업로드할 파일을 선택하세요.');
      return;
    }
    setPending(true);
    setError('');
    setNotice('');
    try {
      const query = new URLSearchParams({kind, filename: file.name, interview_round: String(currentRound)});
      const saved = await api<Attachment>(path + '?' + query, 'POST', file);
      setFiles(previous => [...(previous ?? []), saved]);
      form.reset();
      setNotice(kind === 'transcript' ? '녹음 텍스트를 저장했습니다. 새 내용을 반영하려면 전체 실행을 누르세요.' : '파일을 저장했습니다.');
    } catch (e) {
      setError(e instanceof Error ? e.message : '업로드에 실패했습니다.');
    } finally {
      setPending(false);
    }
  }

  async function transcribe(file: Attachment) {
    setTranscribing(file.id);
    setTranscriptionErrors(previous => ({...previous, [file.id]: ''}));
    setNotice('');
    try {
      const transcript = await api<Attachment>(path + '/' + file.id + '/transcribe', 'POST');
      if (transcript.id === file.id) {  // put in the queue: the Mac helper or the server sends the text later
        setFiles(previous => (previous ?? []).map(item => item.id === file.id ? transcript : item));
        setNotice('녹음을 텍스트 변환 대기열에 넣었습니다. 변환이 끝나면 여기에 텍스트가 붙습니다.');
        return;
      }
      setFiles(previous => [
        ...(previous ?? []).filter(item => item.id !== transcript.id)
          .map(item => item.id === file.id ? {...item, transcript_id: transcript.id} : item),
        transcript,
      ]);
      setPreview(transcript);
      setNotice('녹음을 텍스트로 변환해 저장했습니다. 내용을 확인한 뒤 전체 실행을 누르세요.');
      return transcript;
    } catch (e) {
      const message = e instanceof Error ? e.message : '텍스트 변환에 실패했습니다.';
      setTranscriptionErrors(previous => ({...previous, [file.id]: message}));
    } finally {
      setTranscribing(null);
    }
  }

  async function downloadRecordingText(file: Attachment) {
    setPending(true);
    try {
      const transcript = await transcribe(file);
      if (!transcript) return;
      const link = document.createElement('a');
      link.href = fileUrl(transcript);
      link.download = transcript.filename;
      document.body.append(link);
      link.click();
      link.remove();
    } finally {
      setPending(false);
    }
  }

  async function transcribeSavedRecording(saved: Attachment) {
    setPending(true);
    setError('');
    try {
      setFiles(previous => [...(previous ?? []).filter(item => item.id !== saved.id), saved]);
      setNotice('녹음을 저장했습니다.');
      if ((await checkReadiness()).ready) await transcribe(saved);
    } finally {
      setPending(false);
    }
  }

  const capture = useInterviewRecorder(project.id, currentRound, file => void transcribeSavedRecording(file));
  const returnBlocked = pending || agentBusy || savingWorkflow || capture.recording || capture.opening || capture.saving;
  useEffect(() => {
    function onBackspace(event: KeyboardEvent) {
      if (event.key !== 'Backspace' || event.defaultPrevented || event.isComposing ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (document.querySelector('dialog[open]') || event.composedPath().some(target =>
        target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea, select')))) return;
      event.preventDefault();
      if (!returnBlocked && !event.repeat) close();
    }
    window.addEventListener('keydown', onBackspace);
    return () => window.removeEventListener('keydown', onBackspace);
  }, [close, returnBlocked]);
  const recordingUnavailable = pending || files === null || readiness?.ready !== true;

  async function deleteAttachment(file: Attachment) {
    if (!window.confirm(`"${file.filename}"을 삭제할까요?`)) return;
    setPending(true);
    setError('');
    setNotice('');
    try {
      await api(path + '/' + file.id, 'DELETE');
      setFiles(previous => (previous ?? []).filter(item => item.id !== file.id));
      setPreview(previous => previous?.id === file.id ? null : previous);
      setNotice('파일을 삭제했습니다. 기존 분석 결과를 갱신하려면 전체 실행을 누르세요.');
    } catch (e) {
      setError(e instanceof Error ? e.message : '파일을 삭제하지 못했습니다.');
    } finally {
      setPending(false);
    }
  }

  function renderSourceGroup(title: string, groupFiles: Attachment[]) {
    const linkedTranscripts = new Set(groupFiles.filter(file => file.kind === 'audio').map(file => file.transcript_id));
    const visibleFiles = groupFiles.filter(file => file.kind !== 'transcript' || !linkedTranscripts.has(file.id));
    return <div className="source-group"><h3>{title} <span className="source-count">{visibleFiles.length}</span></h3>
      {visibleFiles.length === 0 ? <p className="source-empty">아직 등록한 자료가 없습니다.</p> : <ul>{visibleFiles.map(file => {
        const transcript = files?.find(item => item.id === file.transcript_id);
        const job = transcript ? null : file.transcription;
        const failure = transcriptionErrors[file.id] || (job?.state === 'failed' ? job.error || '텍스트 변환에 실패했습니다.' : '');
        const inQueue = job?.state === 'waiting' || job?.state === 'working';
        return <li key={file.id}>
          <div><strong>{file.filename}</strong><p className="source-meta">{attachmentTypes[file.kind].label}
            {file.kind === 'audio' && <SavedRecordingDuration file={file} url={fileUrl(file)} />}
          </p>
            {file.kind === 'audio' && <p role="status">{transcribing === file.id ? '텍스트로 변환 중…'
              : transcript ? '텍스트 변환 완료' : job?.state === 'waiting' ? '텍스트 변환 대기 중'
              : job?.state === 'working' ? (job.worker === 'helper' ? '맥북에서 텍스트로 변환 중…' : '서버에서 텍스트로 변환 중…')
              : failure ? '텍스트 변환 실패' : '녹음 저장됨'}</p>}
            {failure && <p role="alert" className="error">{failure}</p>}
          </div>
          {(() => {
            const viewable = file.kind === 'transcript' || (file.kind === 'survey' && /\.(txt|csv|tsv|json)$/i.test(file.filename));
            // The one thing people do with this file comes first; everything else waits under "더 보기".
            const actions = [
              file.kind === 'audio' && !transcript && !inQueue && <button key="convert" disabled={pending} onClick={async () => {
                setPending(true);
                try {await transcribe(file);}
                finally {setPending(false);}
              }}>{failure ? '텍스트 변환 재시도' : '텍스트로 변환'}</button>,
              transcript && <button key="read" onClick={() => setPreview(transcript)}>변환된 텍스트 보기</button>,
              viewable && <button key="view" onClick={() => setPreview(file)}>원문 보기</button>,
              file.kind === 'audio' && !transcript && !readiness?.queue && <button key="convert-download" disabled={pending}
                onClick={() => void downloadRecordingText(file)}>텍스트로 변환해 TXT 다운로드</button>,
              transcript && <a key="text" className="source-download" href={fileUrl(transcript)} download={transcript.filename}>TXT 다운로드</a>,
              <a key="download" className="source-download" href={fileUrl(file)} download={file.filename}>{file.kind === 'audio' ? '녹음 원본 다운로드' : '다운로드'}</a>,
              <button key="delete" disabled={pending || agentBusy} onClick={() => void deleteAttachment(file)}>{transcript ? '녹음만 삭제' : '삭제'}</button>,
            ].filter(Boolean);
            return <div className="source-actions">
              {actions[0]}
              <details className="source-more">
                <summary aria-label={file.filename + ' 더 보기'}>더 보기</summary>
                <div>{actions.slice(1)}</div>
              </details>
            </div>;
          })()}
        </li>;
      })}</ul>}
    </div>;
  }

  const showPreviousRound = hasInterviewNodes && previousRound >= 1;
  const previousResults = roundRecords[previousRound]?.results ?? {};
  // The new canvas continues from the last nodes of the previous round, shown as nodes of their own.
  const previousCanvas = roundRecords[previousRound]?.workflow ?? liveWorkflow;
  const previousStage = (id: string) => id.slice(previousRoundNode.length + 1);
  // From the second round on, the canvas has one node that stands for the previous round's results.
  // Per-node ones already linked on a saved canvas stay visible too.
  const previousNodes = showPreviousRound
    ? [...new Set([previousRoundNode, ...(workflow?.links ?? []).map(link => link.source).filter(isPreviousRoundNode)])] : [];
  const previousTitle = (id: string) => id === previousRoundNode ? '결과'
    : canvasAgents.find(node => node.id === previousStage(id))?.stage.title
      ?? previousCanvas?.custom_agents.find(node => node.id === previousStage(id))?.name ?? '이전 노드';
  const previousOutput = (id: string) => id === previousRoundNode
    ? Object.values(previousResults).join('\n\n---\n\n') : previousResults[previousStage(id)] ?? '';
  const nodeTitle = (id: string) => {
    const agent = canvasAgents.find(node => node.id === id);
    if (agent) return agent.stage.title;
    if (isPreviousRoundNode(id)) return previousRound + '차 ' + previousTitle(id);
    if (id === 'survey') return '사전 인터뷰 설문';
    if (id === '0') return '대면 인터뷰 질문지 생성';
    if (id === 'interview') return '대면 인터뷰';
    if (id === 'select') return '과제 선정';
    if (id === 'judge1') return '1차 판단';
    if (id === 'judge2') return '2차 판단';
    if (id === 'rollout') return '현장 적용';
    return 'AX 담당자 검토·승인';
  };
  const approvalStatus = stageStatus('approve', Boolean(agents['3']?.approved), Boolean(agents['r']?.output));
  // The nodes as every view shows them: the editing canvas, the stage board and the subway map.
  const canvasTiles: WorkflowTile[] = [
          ...previousNodes.map(id => id === previousRoundNode
            ? {id, title: previousRound + '차 결과', label: '이전 회차',
              tone: previousOutput(id) ? 'done' : 'idle',
              status: Object.keys(previousResults).length ? '결과 ' + Object.keys(previousResults).length + '개' : '결과 없음'}
            : {id, title: previousTitle(id), label: previousRound + '차 결과',
              tone: previousOutput(id) ? 'done' : 'idle', status: previousOutput(id) ? '완료' : '결과 없음'}),
          {id: 'survey', title: '사전 인터뷰 설문', label: 'Google 폼 응답', tone: 'idle',
            status: (files?.filter(file => file.kind === 'survey').length ?? 0) + '개 등록'},
          {id: '0', title: '대면 인터뷰 질문지 생성', label: 'AI 에이전트', configurable: true,
            tone: stageStatus('0', Boolean(round?.guide)),
            status: failedStage === '0' ? '실행 실패' : activeStages.includes('0') ? '질문지 생성 중' : round?.guide ? '질문지 준비됨' : '질문지 대기'},
          {id: 'interview', title: '대면 인터뷰', label: '녹음 · 텍스트', tone: 'idle',
            status: (files?.filter(file => file.kind === 'transcript').length ?? 0) + '개 텍스트'},
          ...canvasAgents.map(({id, stage}) => {
            const tone = stageStatus(id, Boolean(agents[id]?.output));
            return {id, title: stage.title, label: stage.label, configurable: true,
              tone, status: stageStatusLabels[tone]};
          }),
          {id: 'approve', title: 'AX 담당자 검토·승인', label: '사람 검토',
            tone: activeStages.includes('approve') ? 'running' : approvalStatus,
            status: stageStatusLabels[activeStages.includes('approve') ? 'running' : approvalStatus]},
          {id: 'judge1', title: '1차 판단', label: '설문 뒤 · 자동', tone: project.survey_rating ? 'done' : 'idle',
            status: project.survey_rating ? judgmentSum(project.survey_rating) + '점 / 15점' : '설문 응답 대기'},
          {id: 'judge2', title: '2차 판단', label: '인터뷰 뒤 · 자동', tone: project.interview_rating ? 'done' : 'idle',
            status: project.interview_rating ? judgmentSum(project.interview_rating) + '점 / 20점' : '인터뷰 분석 대기'},
          {id: 'select', title: '과제 선정', label: '사람 결정', tone: selectionTone, status: selectionStatus},
          {id: 'rollout', title: '현장 적용', label: '쓰면서 고치기', tone: rolloutTone, status: rolloutStatus},
        ].filter(tile => isPreviousRoundNode(tile.id) || interviewVisible(tile.id) || customAgents.some(node => node.id === tile.id));
  // Nodes that left a result in the previous round, for its line on the subway map.
  const previousDoneIds = new Set([...Object.keys(previousResults).filter(id => previousResults[id]), 'survey', '0', 'interview', 'judge1']);
  function selectCanvasNode(id: string, openSettings?: boolean) {
    setExpandedAgent(openSettings || customAgents.some(node => node.id === id) ? id : "");
    setSelectedNode(id);
    setInspectorTab('settings');
    setShowInspector(true);
    if (id === 'survey') setKind('survey');
    if (id === 'interview') setKind(previous => previous === 'survey' ? 'audio' : previous);
    if (id !== selectedNode) setPreview(null);
  }
  const selectedResult = agents[selectedNode]?.output;
  const incomingLinks = workflow?.links.filter(link => link.target === selectedNode) ?? [];
  const acceptsAnalysisSource = (source: string) =>
    incomingLinks.length === 0 || incomingLinks.some(link => link.source === source);
  const nodeEvents = viewedRun?.events.filter(event => event.node === selectedNode) ?? [];
  const completedRunNodes = new Set(viewedRun?.events.filter(event => event.status === 'done').map(event => event.node)).size;
  const conditions = [
    {label: '워크플로우 저장', ready: Boolean(workflow && !workflowDirty && !savingWorkflow)},
    ...incomingLinks.filter(link => link.source !== 'survey' && link.source !== 'interview' && !isPreviousRoundNode(link.source))
      .map(({source}) => ({
        label: source === 'select' ? "과제 선정에서 '진행'으로 결정" : nodeTitle(source) + ' 완료',
        ready: Boolean(source === 'approve' ? agents['3']?.approved
          : source === 'select' ? selection?.current?.choice === 'go' : agents[source]?.output),
      })),
    ...((selectedNode === '1' && !incomingLinks.length) ||
        (incomingLinks.length > 0 && incomingLinks.every(link => link.source === 'survey' || link.source === 'interview'))
      ? [{label: '분석할 설문 응답 또는 녹음 텍스트 등록', ready: Boolean(files?.some(file =>
          (file.kind === 'survey' && acceptsAnalysisSource('survey')) ||
          (file.kind === 'transcript' && acceptsAnalysisSource('interview'))))}] : []),
    ...(selectedNode === '5' ? [{label: '인터뷰 녹음 텍스트 등록',
      ready: Boolean(files?.some(file => file.kind === 'transcript'))}] : []),
    ...(selectedNode === 'approve' ? [{label: '기획서 작성 완료', ready: Boolean(agents['3']?.output)}] : []),
    ...(selectedNode === '0' ? [{label: '사전 설문 응답 등록',
      ready: Boolean(files?.some(file => file.kind === 'survey'))}] : []),
  ];

  function showRunNode(event: RunEvent) {
    setSelectedNode(event.node);
    setInspectorTab(event.status === 'waiting' ? 'conditions' : 'logs');
    setShowInspector(true);
    requestAnimationFrame(() => executionInspector.current?.scrollIntoView({block: 'nearest'}));
  }

  function renderRunEvent(event: RunEvent) {
    return <><time dateTime={new Date(event.at).toISOString()}>{runTime(event.at)}</time>
      <strong>{event.title} · {runLabels[event.status]}</strong>
      <span>{event.message}{event.duration !== undefined && ' · ' + (event.duration / 1000).toFixed(1) + '초'}</span></>;
  }

  // A node shows only the tabs it has something for. The survey and interview nodes take files and are not run,
  // so they have settings alone; the approval step is run but keeps no result of its own.
  const nodeTabs = ([['settings', '설정'], ['conditions', '실행 조건'], ['logs', '로그'], ['result', '결과']] as const).filter(([id]) =>
    id === 'settings' || (!isPreviousRoundNode(selectedNode) && selectedNode !== 'survey' && selectedNode !== 'interview'
      && !isJudgeNode(selectedNode) && selectedNode !== 'rollout' && (id !== 'result' || (selectedNode !== 'approve' && selectedNode !== 'select'))));
  const shownTab = nodeTabs.some(([id]) => id === inspectorTab) ? inspectorTab : 'settings';
  const fileUrl = (file: Attachment) => '/api' + path + '/' + file.id;
  const recordingControls = <RecordButton capture={capture} disabled={recordingUnavailable} readiness={readiness} />;
  // The interview round the questionnaire and interview nodes show, and what that round's sheet built on.
  const roundPicker = <label className="round-picker">인터뷰 회차<select value={displayRound} onChange={event => {
    const number = Number(event.target.value);
    setViewedRound(number === currentRound ? undefined : number);
    setPreview(null);
  }}>
    {(rounds.length ? [...rounds].sort((a, b) => b.number - a.number) : [{number: currentRound}]).map(item =>
      <option key={item.number} value={item.number}>
        {item.number}차 · {item.number === currentRound ? '진행 중' : '기록'}</option>)}
  </select></label>;
  const roundReferences = Boolean(round?.references?.length) && <details className="inspector-section">
    <summary>이전 회차에서 가져온 입력</summary>
    <ul>{round?.references?.map(reference =>
      <li key={reference.title}>{reference.number}차 · {reference.title}</li>)}</ul>
    <p>질문지, 인터뷰 분석, 기획서, 화면 시안을 만들 때 산출물 종류별로 가장 최근 이전 결과를 참고합니다.</p>
  </details>;
  // The round's sheet and what it was made from: reading it beside the memos while the interview goes on,
  // reading it large, and the survey answers it rests on.
  const sheetTitle = displayRound + '차 대면 인터뷰 질문지';
  const surveyBasis = round && round.survey.length > 0 && <ResultDialog quiet title={displayRound + '차 사전 설문 근거'}>
    {round.survey.map((source, index) => <section key={index}><h3>{source.file}</h3><pre style={{whiteSpace: 'pre-wrap'}}>{source.text}</pre></section>)}
  </ResultDialog>;
  const sheetCard = round?.guide ? <SheetCard title={sheetTitle} guide={round.guide}>
    <InterviewDesk key={project.id + ':' + displayRound} projectId={project.id} title={sheetTitle} guide={round.guide} round={displayRound}
      recording={interviewVisible('interview') && displayRound === currentRound ? recordingControls : undefined} />
    <ResultDialog quiet title={sheetTitle}><DocumentView content={round.guide} /></ResultDialog>
    {surveyBasis}
  </SheetCard> : null;
  const uploadForm = (<form className="inspector-upload" onSubmit={upload}>
            <span className="inspector-eyebrow">직접 등록</span>
            <h3>{kind === 'survey' ? '사전 설문 응답 등록' : '대면 인터뷰 자료 등록'}</h3>
            {kind === 'survey' ? <label>입력 방식<select value={pasteSurvey ? 'paste' : 'file'}
              disabled={pending} onChange={e => setPasteSurvey(e.target.value === 'paste')}>
              <option value="file">응답 파일 업로드</option>
              <option value="paste">설문 답변 붙여넣기</option>
            </select></label> : <label>자료 유형<select value={kind} disabled={pending}
              onChange={e => setKind(e.target.value as Kind)}>
              <option value="audio">녹음 파일 (MP4 등)</option>
              <option value="transcript">녹음 텍스트 (TXT)</option>
            </select></label>}
            {/* Readiness is checked every 15 seconds on its own, so it is mentioned only while something is wrong.
                Recording has its one button above the canvas. */}
            {kind === 'audio' && readiness && !readiness.ready && <p role="status">{readiness.message}</p>}
            {kind === 'survey' && pasteSurvey
              ? <label>Google Forms 응답<textarea name="survey-answer" rows={5} required disabled={pending}
                  placeholder="질문과 답변을 함께 붙여넣으세요." /></label>
              : <><label>파일 선택<input key={kind} type="file" name="attachment" accept={attachmentTypes[kind].accept}
                  required disabled={pending || files === null}
                  // Choosing a file is the whole step: it uploads right away, with no second button to press.
                  onChange={event => {if (event.currentTarget.files?.length) event.currentTarget.form?.requestSubmit();}} /></label>
                <p className="upload-limit" role="status">{pending ? '저장 중…' : '파일당 최대 25 MB'}</p></>}
            {kind === 'survey' && pasteSurvey &&
              <button className="primary" disabled={pending || files === null}>{pending ? '저장 중…' : '응답 저장'}</button>}
          </form>);
  return <section className="card attachments">
    <dialog ref={selectionDialog} className="prototype-dialog selection-dialog" aria-labelledby="selection-title">
      {selection?.ready && <SelectionSheet name={project.name} view={selection} survey={project.survey_rating} interview={project.interview_rating}
        busy={selectionBusy || agentBusy} problem={selectionProblem}
        canRun={!workflowDirty && !savingWorkflow && !pastRound} decide={decide} close={() => selectionDialog.current?.close()} />}
    </dialog>
    <dialog ref={rolloutDialog} className="prototype-dialog selection-dialog rollout-dialog" aria-labelledby="rollout-title">
      {rollout && <RolloutSheet name={project.name} view={rollout} busy={rolloutBusy} problem={rolloutProblem}
        act={rolloutAction} close={() => rolloutDialog.current?.close()} />}
    </dialog>
    <div className="attachment-heading"><h2>{project.name}</h2>
      <div className="project-detail-actions">
        <button disabled={pending || agentBusy || savingWorkflow} onClick={edit}>프로젝트 설정</button>
        <button disabled={returnBlocked} onClick={close}>프로젝트 목록</button>
      </div></div>
    <section className="workflow" aria-label="인터뷰 분석 흐름">
    <p className="workflow-status" role="status">{!pastRound && workflowDirty && !savingWorkflow && !linksDirty
      ? '변경 사항을 저장한 뒤 실행하세요.' : ''}</p>
    <dialog ref={runProblemDialog} className="run-problem-dialog" role="alertdialog" aria-labelledby="run-problem-title"
      aria-describedby="run-problem-text" onClose={() => setRunProblem(undefined)}>
      {runProblem && <>
        <h2 id="run-problem-title">{runProblem.title}</h2>
        <p id="run-problem-text">{runProblem.text}</p>
        <p className="run-problem-hint">{runProblem.hint}</p>
        <form method="dialog"><button className="primary" autoFocus>확인</button></form>
      </>}
    </dialog>
    {statusToast && !pastRound && <div key={statusToast.key} className="workflow-library-toast workflow-status-toast" role="status">
      <div>{statusToast.text}</div>
    </div>}
    {capture.recording && <p className="workflow-status" role="status">마이크 녹음 중</p>}
    {capture.error && <p className="error" role="alert">{capture.error}</p>}
    {error && <p className="error" role="alert">{error}</p>}
      <div className="workflow-layout" data-inspector={inspectorVisible}>
      <div className="workflow-canvas-column">
      {/* The toolbar sits on top of the canvas in one frame with the stage bar, so the three read as one piece;
          the settings panel, when open, runs the full height beside them. */}
      <div className="workflow-toolbar">
        {hasInterviewNodes && (rounds.length > 1
          ? <select className="round-select" aria-label="인터뷰 회차" data-past={pastRound} value={displayRound}
            disabled={runBusy || savingWorkflow || workflowDirty}
            title={workflowDirty ? '캔버스 변경 사항을 먼저 저장하세요.' : '회차를 고르면 그 회차의 결과를 봅니다.'}
            onChange={event => {
              const number = Number(event.target.value);
              setViewedRound(number === currentRound ? undefined : number);
              setPreview(null);
            }}>
            {/* Rounds stay in number order, newest first, whichever one is being worked on. */}
            {[...rounds].sort((a, b) => b.number - a.number).map(item => <option key={item.number} value={item.number}>
              {item.number === currentRound ? currentRoundLabel : `${item.number}차 · 기록 (읽기 전용)`}</option>)}
          </select>
          : <span className="round-chip" data-complete={roundComplete}>{currentRoundLabel}</span>)}
        {hasInterviewNodes && pastRound && <button type="button" className="button-accent"
          disabled={roundBusy || runBusy || savingWorkflow}
          title={`읽기 전용 기록입니다. 다시 진행하면 ${displayRound}차에서 실행할 수 있고, ${currentRound}차는 지금 상태 그대로 기록으로 남습니다.`}
          onClick={() => void resumeRound(displayRound)}>
          {roundBusy ? '바꾸는 중…' : `${displayRound}차 다시 진행`}
        </button>}
        {hasInterviewNodes && !pastRound && <button type="button" className={roundComplete ? 'button-accent' : undefined}
          disabled={roundBusy || agentBusy || savingWorkflow || workflowDirty || pending || capture.recording || capture.opening || capture.saving}
          title={pastRound ? '진행 중인 회차에서 생성할 수 있습니다.' : `${currentRound}차 캔버스를 그대로 복사해 ${latestRound + 1}차 캔버스를 만듭니다.`}
          onClick={() => {
            if (window.confirm(`${currentRound}차 캔버스를 그대로 복사해 ${latestRound + 1}차를 생성할까요?\n\n${currentRound}차는 캔버스와 결과가 기록으로 남고, ${latestRound + 1}차는 결과가 비어 있는 상태로 시작합니다. 기록으로 남은 회차도 나중에 다시 진행할 수 있습니다.`)) void createRound();
          }}>{roundBusy ? '회차 만드는 중…' : '다음 회차 생성'}</button>}
        {hasInterviewNodes && <span className="toolbar-divider" aria-hidden="true" />}
        <button className="primary" disabled={agentBusy || savingWorkflow || workflowDirty || !workflow || !hasWorkflowNodes || (interviewVisible('1') && !agents['1'])}
          onClick={() => void runWorkflow({restart: true})}>전체 실행</button>
        {runBusy && activeStages.some(id => id !== 'approve') &&
          <button type="button" className="button-danger" disabled={stopping} onClick={() => void stopRunning()}
            title="지금 실행 중인 노드를 멈춥니다. 이전 결과는 그대로 남습니다.">{stopping ? '멈추는 중…' : '실행 멈추기'}</button>}
        {Object.values(agents).some(agent => agent.output) &&
          <button disabled={agentBusy || savingWorkflow || workflowDirty || !workflow} onClick={() => void runWorkflow()}>이어서 실행</button>}
        {(workflowDirty || savingWorkflow) && <button type="button" className="primary" disabled={agentBusy || savingWorkflow}
          onClick={() => {attemptedAutosave.current = workflow; void saveWorkflow();}}>
          {savingWorkflow ? '저장 중…' : linksDirty ? '연결 저장 재시도' : '워크플로우 저장'}
        </button>}
        <span className="toolbar-divider" aria-hidden="true" />
        <button type="button" disabled={!workflow || agentBusy || savingWorkflow || customAgents.length >= 12}
          onClick={addAgent}>＋ 에이전트 추가</button>
        {workflow && !hasInterviewNodes && !hasWorkflowNodes && <button type="button"
          disabled={workflowDirty || agentBusy || savingWorkflow} onClick={importWorkflow}>워크플로우 JSON 가져오기</button>}
        {workflow && !hasInterviewNodes && <button type="button" disabled={agentBusy || savingWorkflow}
          onClick={() => void addInterviewTemplate()}>인터뷰 템플릿 추가</button>}
        {workflow && hiddenInterviewNodes.length > 0 && <button type="button" disabled={agentBusy || savingWorkflow}
          onClick={() => editWorkflow({...workflow, hidden_interview_nodes: undefined})}>기본 노드 복원</button>}
        <div className="workflow-view-actions">
          {hasWorkflowNodes && <div className="flow-view-switch" role="group" aria-label="보기 방식">
            {([['board', '단계별 칸'], ['metro', '노선도'], ['office', 'AI 사무실'], ['canvas', '캔버스 편집']] as const).map(([view, name]) =>
              <button key={view} type="button" aria-pressed={flowView === view} onClick={() => setFlowView(view)}>{name}</button>)}
          </div>}
          {interviewVisible('interview') && recordingControls}
          {hasWorkflowNodes && <button type="button" className="button-quiet" aria-controls="workflow-inspector" aria-expanded={inspectorVisible}
            onClick={() => setShowInspector(open => !open)}>
            {inspectorVisible ? '설정 접기' : '설정 열기'}
          </button>}
          <details className="workflow-options">
            <summary>더 보기</summary>
            <div className="workflow-options-list">
              {/* Used now and then, so it waits here with the other things done to the whole workflow. */}
              <button type="button" disabled={!savedWorkflow || savingWorkflow || workflowDirty || agentBusy}
                title={workflowDirty ? '캔버스 변경 사항을 먼저 저장하세요.' : undefined}
                onClick={saveToLibrary}>공통 워크플로우로 저장</button>
              {workflow && !pastRound && interviewVisible('1') && !workflow.selection_node && <button type="button"
                disabled={agentBusy || savingWorkflow || workflowDirty}
                title={workflowDirty ? '캔버스 변경 사항을 먼저 저장하세요.' : '인터뷰 분석 뒤에 사람이 진행·보류·제외를 정하는 단계를 넣습니다.'}
                onClick={addSelectionNode}>과제 선정 노드 추가</button>}
              {workflow && !pastRound && hasInterviewNodes && !workflow.rollout_node && <button type="button"
                disabled={agentBusy || savingWorkflow || workflowDirty}
                title={workflowDirty ? '캔버스 변경 사항을 먼저 저장하세요.' : '결과를 쓰기 시작한 뒤의 의견과 고친 내용을 남기고, 해결됐는지 보고 프로젝트를 닫는 단계를 넣습니다.'}
                onClick={addRolloutNode}>현장 적용 노드 추가</button>}
              <button type="button" disabled={!savedWorkflow || savingWorkflow || workflowDirty}
                onClick={() => void downloadWorkflow()}>워크플로우 JSON 다운로드</button>
              {workflowDirty && <p>워크플로우를 저장하면 다운로드할 수 있습니다.</p>}
              <button type="button" aria-pressed={focusConnections} onClick={() => setFocusConnections(value => !value)}>
                선택한 노드의 연결선 강조
              </button>
              {linksDirty && !agentBusy && !savingWorkflow &&
                <button type="button" onClick={restoreSavedLinks}>저장된 연결선 복원</button>}
              {workflow && !pastRound && (() => {
                const hasResults = Object.entries(agents).some(([id, agent]) => id !== '0' && (agent.output || agent.approved))
                  || Boolean(project.interview_rating) || Boolean(selection?.current);
                return <button type="button" className="round-delete"
                  disabled={!hasResults || roundBusy || agentBusy || savingWorkflow || workflowDirty || pending || capture.recording || capture.opening || capture.saving}
                  title={workflowDirty ? '캔버스 변경 사항을 먼저 저장하세요.' : !hasResults ? '지울 결과가 없습니다.'
                    : '질문지는 남기고, 그 뒤 단계의 결과를 지워 처음 실행하기 전으로 되돌립니다.'}
                  onClick={() => {
                    if (window.confirm(`${currentRound}차의 결과를 초기화할까요?\n\n`
                      + '지우는 것: 질문지 뒤 모든 단계의 결과(대면 인터뷰 결과 추출, 인터뷰 분석, 개선안, 기획서와 승인, 기획서 검토, 화면 시안, 개발 작업 추출), '
                      + '2차 판단, 과제 선정 결정, 기획서에서 등록된 개발 작업(T-번호)\n\n'
                      + '남는 것: 질문지, 사전 설문 응답, 녹음, 1차 판단, 캔버스와 연결선, 메모, 직접 고친 점수, 리뷰 댓글, 직접 추가한 개발 작업, 다른 회차 기록, ClickUp에 이미 보낸 문서\n\n'
                      + '지운 결과는 되돌릴 수 없습니다.')) void resetResults();
                  }}>결과 초기화</button>;
              })()}
              {hasInterviewNodes && rounds.length > 1 && <button type="button" className="round-delete"
                disabled={roundBusy || agentBusy || savingWorkflow || workflowDirty || pending || capture.recording || capture.opening || capture.saving}
                title={pastRound ? '진행 중인 회차로 바꾼 뒤 삭제할 수 있습니다.' : '가장 최근에 만든 회차를 삭제하고 이전 회차로 돌아갑니다.'}
                onClick={() => {
                  if (window.confirm(`${latestRound}차를 삭제할까요?\n\n${latestRound}차의 캔버스, 질문지, 실행 결과가 삭제됩니다.${latestRound === currentRound ? ` ${latestRound - 1}차가 다시 진행 중인 회차가 됩니다.` : ''} 삭제한 회차는 되돌릴 수 없습니다.`)) void deleteRound();
                }}>{latestRound}차 회차 삭제</button>}
              <p>빈 영역을 드래그하면 캔버스가 이동합니다. Shift를 누른 채 드래그하면 여러 노드를 선택할 수 있습니다.</p>
              <p>포트를 드래그해 연결하거나 선을 끌어 곡선을 조정하세요.</p>
            </div>
          </details>
        </div>
      </div>
      {workflow && flowView === 'canvas' && <WorkflowCanvas key={'canvas:' + displayRound + ':' + Boolean(roundCanvas) + ':' + previousNodes.join() + ':' + hasInterviewNodes + ':' + Boolean(workflow.selection_node) + ':' + Boolean(workflow.rollout_node) + ':' + hiddenInterviewNodes.join() + ':' + customAgents.map(node => node.id).join()} definition={workflow} onDeleteAgents={deleteAgents} onConnectionError={setAgentMessage} editable={!agentBusy && !savingWorkflow} focusConnections={focusConnections}
        allowBackward={displayRound > 1}
        onChange={definition => {
          editWorkflow(definition);
          setAgentMessage('');
        }} selected={selectedNode} active={activeStage} handoff={handoff}
        onSelect={selectCanvasNode}
        tiles={canvasTiles} />}
      {workflow && flowView !== 'canvas' && (flowView === 'board'
        ? <StageBoard tiles={canvasTiles} links={workflow.links} selected={selectedNode} onSelect={id => selectCanvasNode(id)} />
        : flowView === 'metro' ? <MetroMap tiles={canvasTiles} links={workflow.links} selected={selectedNode} onSelect={id => selectCanvasNode(id)}
          currentRound={displayRound} previousRound={showPreviousRound ? previousRound : 0} previousDone={previousDoneIds} />
        : <OfficeView projectId={project.id} tiles={canvasTiles} links={workflow.links} definition={workflow} editable={!agentBusy && !savingWorkflow && !pastRound}
          onChange={definition => { editWorkflow(definition); setAgentMessage(''); }} selected={selectedNode} onSelect={id => selectCanvasNode(id)}
          previousRound={previousRound} previousResults={previousResults} previousTitle={stage => previousTitle(previousRoundNode + ':' + stage)} />)}
      <section className="workflow-chat" aria-label="워크플로우 만들기 채팅">
        <div ref={workflowChatLog} className="workflow-chat-history" role="log" aria-label="대화 기록"
          tabIndex={workflowChat.length || workflowChatError ? 0 : undefined}>
          {workflowChat.map((entry, index) => <div key={index} className="workflow-chat-message" data-role={entry.role}>
            {entry.role === 'user'
              ? <p>{entry.text}</p>
              : <Markdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={['img']}>{entry.text}</Markdown>}
            {entry.role === 'assistant' && workflowProposal &&
              !workflowChat.slice(index + 1).some(message => message.role === 'assistant') &&
              <div className="workflow-chat-proposal">
                <h3>워크플로우 변경안</h3>
                {workflowProposal.prompt_edit && <div>
                  <p>{nodeTitle(workflowProposal.prompt_edit.node)} · 실행 지침 수정</p>
                  <details><summary>수정할 프롬프트 보기</summary><p>{workflowProposal.prompt_edit.instructions}</p></details>
                  <details><summary>현재 프롬프트 보기</summary><p>{workflowProposal.prompt_edit.previous}</p></details>
                </div>}
                {workflowProposal.proposal.agents.map(agent => <details key={agent.id}>
                  <summary>{agent.name} 추가</summary><p>{agent.instructions}</p>
                </details>)}
                {workflowProposal.proposal.links.length > 0 && <ul>{workflowProposal.proposal.links.map(link => {
                  const title = (id: string) => workflowProposal.proposal.agents.find(agent => agent.id === id)?.name ?? nodeTitle(id);
                  return <li key={link.source + ':' + link.target}>{title(link.source)} → {title(link.target)}</li>;
                })}</ul>}
                {Boolean(workflowProposal.proposal.tools?.length) && <ul>
                  {workflowProposal.proposal.tools?.map(tool => <li key={tool.node + ':' + tool.kind + ':' + tool.name}>
                    {workflowProposal.proposal.agents.find(agent => agent.id === tool.node)?.name ?? nodeTitle(tool.node)}
                    {' · '}{tool.kind === 'skill' ? '스킬' : 'MCP'} {tool.name} 연결
                    {tool.source && <details>
                      <summary>가져온 스킬 지침 확인</summary>
                      <p><a href={tool.source} target="_blank" rel="noreferrer">GitHub에서 원본 스킬 보기 ↗</a></p>
                      <p>{tool.instructions}</p>
                    </details>}
                  </li>)}
                </ul>}
                <div className="workflow-chat-actions">
                  <button type="button" className="workflow-chat-dismiss" disabled={savingWorkflow || proposingWorkflow} onClick={() => {
                    setWorkflowProposal(undefined); setWorkflowChatError('');
                  }}>변경안 닫기</button>
                  <span className="workflow-chat-apply-status" role="status">
                    {applyingWorkflowProposal && <span className="workflow-chat-typing" aria-hidden="true"><i /><i /><i /></span>}
                    {applyingWorkflowProposal ? '저장 중…' : '적용 대기'}
                  </span>
                  <button type="button" className="primary" disabled={workflowDirty || savingWorkflow || agentBusy || proposingWorkflow}
                    onClick={() => {setWorkflowChatError(''); void saveWorkflow(workflowProposal);}}>
                    {applyingWorkflowProposal ? '적용 중…' : '캔버스에 적용'}
                  </button>
                </div>
              </div>}
          </div>)}
          {proposingWorkflow && <p className="workflow-chat-thinking" role="status">
            <span className="workflow-chat-typing" aria-hidden="true"><i /><i /><i /></span>
            AI가 답변을 준비하고 있어요
          </p>}
          {workflowChatError && <p className="error" role="alert">{workflowChatError}</p>}
        </div>
        {workflowDirty && <p>채팅을 사용하려면 캔버스 변경 사항을 먼저 저장하세요.</p>}
        <form className="workflow-chat-composer" onSubmit={requestWorkflowProposal}>
          <textarea aria-label="만들고 싶은 워크플로우" rows={1} maxLength={3000} value={workflowPrompt}
            onChange={event => setWorkflowPrompt(event.target.value)} disabled={proposingWorkflow}
            placeholder="워크플로우를 만들거나 노드에 스킬을 추가해 보세요"
            onFocus={event => {
              const composer = event.currentTarget.form;
              if (composer && composer.getBoundingClientRect().bottom > window.innerHeight) {
                composer.scrollIntoView({block: 'end'});
              }
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }} />
          <div className="workflow-chat-toolbar">
            <select aria-label="워크플로우 채팅 모델" value={workflowChatModel} disabled={proposingWorkflow}
              onChange={event => setWorkflowChatModel(event.target.value)}>
              <AgentModelOptions fallback="claude-sonnet-5-5" />
            </select>
            <button className="workflow-chat-send" disabled={!workflow || workflowDirty || savingWorkflow || agentBusy ||
              proposingWorkflow || !workflowPrompt.trim()}>
              {proposingWorkflow ? '생성 중…' : '보내기'}
            </button>
          </div>
        </form>
      </section>
      </div>
      <aside id="workflow-inspector" ref={executionInspector} hidden={!inspectorVisible} className="canvas-inspector" aria-label="선택한 노드 설정" key={'inspector:' + selectedNode}>
        <div className="inspector-heading">
          <div><span>노드 설정</span><h2>{nodeTitle(selectedNode)}</h2></div>
          <button type="button" aria-label="노드 설정 닫기" onClick={() => setShowInspector(false)}>×</button>
        </div>
        <div className="inspector-body">
        {selectedNode === 'p' && prototypeRunning && <p className="prototype-progress" role="status">
          {prototypePhase === 'rendering' ? '2/2 · 화면 시안 만드는 중' : '1/2 · 화면 구성 설계 중'}
        </p>}
{nodeTabs.length > 1 && <nav className="execution-tabs" aria-label="노드 상세 보기">
          {nodeTabs.map(([id, label]) => <button key={id} type="button" aria-pressed={shownTab === id}
              onClick={() => setInspectorTab(id)}>{label}</button>)}
        </nav>}
        {shownTab === 'conditions' && <ul className="execution-conditions">
          {conditions.map(condition => <li key={condition.label}><strong>{condition.ready ? '충족' : '대기'}</strong> {condition.label}</li>)}
        </ul>}
        {shownTab === 'logs' && (nodeEvents.length
          ? <ol className="execution-events">{nodeEvents.map((event, index) =>
            <li key={index} data-run-status={event.status}>{renderRunEvent(event)}</li>)}</ol>
          : <p>선택한 실행에 이 노드의 기록이 없습니다.</p>)}
        {shownTab === 'result' && <section aria-label="최근 저장 결과">
          <h3>최근 저장 결과</h3>
          {selectedNode === 'p' && selectedResult && <PrototypeDesignResult output={selectedResult} />}
          {selectedResult ? <ResultDialog title={nodeTitle(selectedNode) + ' 결과'} fixedViewport={selectedNode === 'p'}>
            {selectedNode === 'p'
              ? <InlinePrototypeReview key={selectedResult} projectId={project.id} output={selectedResult} />
              : selectedNode === '1' ? <AnalysisView content={selectedResult} />
              : isInsight(selectedResult) ? <InsightView content={selectedResult} />
              : isSystemMap(selectedResult) ? <SystemMapView content={selectedResult} />
              : isLaneFlow(selectedResult) ? <LaneFlowView content={selectedResult} /> : <DocumentView content={selectedResult} />}
          </ResultDialog> : <p>저장된 결과가 없습니다.</p>}
          {selectedNode === 'p' && selectedResult && displayRound > 1 && previousResults.p &&
            <PrototypeCompare before={previousResults.p} after={selectedResult}
              beforeLabel={previousRound + '차'} afterLabel={displayRound + '차'} />}
        </section>}
        <div hidden={shownTab !== 'settings'}>
        {selectedAgent && renderAgent(selectedAgent)}
        {selectedNode === 'approve' && <div className="stage-card" data-status={approvalStatus}>
          <div className="stage-heading"><strong>AX 담당자 검토·승인</strong><StageBadge status={approvalStatus} /></div>
          <div className="stage-controls">
            <button disabled={agentBusy || workflowDirty || savingWorkflow || !agents['3']?.output ||
              (workflow?.links.some(link => link.source === 'r' && link.target === 'approve') && !agents['r']?.output) ||
              agents['3']?.approved} className="primary"
              onClick={() => void runWorkflow({approve: true})}>
              {agents['3']?.approved ? '승인 완료' : '기획서 승인 및 계속 실행'}
            </button>
          </div>
        </div>}
        {selectedNode === 'rollout' && <div className="stage-card selection-card" data-status={rolloutTone}>
          <div className="stage-heading"><strong>현장 적용</strong><small className="stage-badge">{rolloutStatus}</small></div>
          <p>결과를 쓰기 시작한 뒤의 단계입니다. 써 본 사람의 의견과 고친 내용을 남기고, 효과 지표를 보고 프로젝트를 닫습니다.</p>
          {rollout && (rollout.started || rollout.feedback.length > 0) && <dl className="selection-now" data-choice={rollout.closure?.choice === 'solved' ? 'go' : ''}>
            {rollout.started && <div><dt>사용 시작</dt><dd>{rollout.started}{rollout.users && ' · ' + rollout.users}</dd></div>}
            <div><dt>의견</dt><dd>{rollout.feedback.length}건 · 고친 것 {rollout.feedback.filter(item => item.fix).length}건</dd></div>
            {rollout.closure && <div><dt>닫기</dt><dd><b>{closureWords[rollout.closure.choice]}</b></dd></div>}
          </dl>}
          <div className="stage-controls">
            <button type="button" className="primary" disabled={!rollout}
              onClick={() => {setRolloutProblem(''); rolloutDialog.current?.showModal();}}>현장 적용 열기</button>
          </div>
          {!rollout && <p>{workflowDirty ? '워크플로우를 저장하면 사용할 수 있습니다.' : '불러오는 중…'}</p>}
        </div>}
        {isJudgeNode(selectedNode) && (() => {
          const second = selectedNode === 'judge2', rating = second ? project.interview_rating : project.survey_rating;
          const shown = judgmentAxes.filter(axis => second || axis.name !== 'feasible');
          return <div className="stage-card selection-card judge-card" data-stage={second ? 'interview' : 'survey'} data-status={rating ? 'done' : 'idle'}>
            {judgeFromSelection && <button type="button" className="judge-back" onClick={() => setSelectedNode('select')}>
              <span aria-hidden="true">←</span> 과제 선정으로 돌아가기</button>}
            <div className="stage-heading"><strong>{second ? '2차 판단 · 인터뷰 뒤' : '1차 판단 · 설문 뒤'}</strong>
              <small className="stage-badge">{rating ? judgmentSum(rating) + '점 / ' + (second ? 20 : 15) + '점' : second ? '인터뷰 분석 대기' : '설문 응답 대기'}</small></div>
            <p>{second ? '인터뷰 분석이 끝나면 설문과 분석 결과를 함께 보고 프로그램이 스스로 다시 매기는 점수입니다. 네 가지 기준을 5점씩 봅니다.'
              : '설문 응답이 들어오면 그 답만 보고 프로그램이 스스로 매기는 점수입니다. 실제로 만들 수 있는지는 인터뷰 뒤에 보므로 세 가지 기준을 5점씩 봅니다.'}</p>
            {rating ? <ol className="judge-axes">{shown.map(axis => <li key={axis.name}>
              <div><strong>{axis.title}<HandSet rating={rating} axis={axis.name} /></strong><b>{rating[axis.name] ? rating[axis.name] + '점' : '확인 필요'}</b></div>
              {rating.reasons?.[axis.name] && <p>{rating.reasons[axis.name]}</p>}
            </li>)}</ol>
              : <p>{second ? '아직 인터뷰 분석 결과가 없어 점수가 없습니다.' : '아직 설문 응답이 없어 점수가 없습니다.'}</p>}
            <div className="judge-criteria"><CriteriaHint stage={second ? 'interview' : 'survey'} scores={{survey: project.survey_rating, interview: project.interview_rating}} /></div>
          </div>;
        })()}
        {selectedNode === 'select' && <div className="stage-card selection-card" data-status={selectionTone}>
          <div className="stage-heading"><strong>과제 선정</strong><small className="stage-badge">{selectionStatus}</small></div>
          <p>인터뷰 분석이 매긴 점수와 근거를 보고, 이 과제를 진행할지 사람이 정하는 단계입니다. '진행'으로 정해야 다음 단계가 실행됩니다.</p>
          {/* The two judgments that come into this step, each opening its own node for the reasons. */}
          {interviewVisible('judge1') && <ul className="selection-judges">
            {([['judge1', '1차 판단 · 설문 뒤', project.survey_rating, 15, '설문 응답 대기'], ['judge2', '2차 판단 · 인터뷰 뒤', project.interview_rating, 20, '인터뷰 분석 대기']] as const).map(([id, label, rating, full, waiting]) =>
              <li key={id} data-stage={id === 'judge1' ? 'survey' : 'interview'}>
                <span>{label}</span><b>{rating ? judgmentSum(rating) + '점 / ' + full + '점' : waiting}</b>
                <button type="button" onClick={() => {setSelectedNode(id); setJudgeFromSelection(true);}}>이유 보기</button>
              </li>)}
            {(project.survey_rating || project.interview_rating) && <li data-stage="sum">
              <span>합산 · 1차 + 2차</span>
              <b>{(project.survey_rating ? judgmentSum(project.survey_rating) : 0) + (project.interview_rating ? judgmentSum(project.interview_rating) : 0)}점 / 35점{project.interview_rating ? '' : ' · 1차만'}</b>
              {/* as wide as the 이유 보기 buttons above, so the scores line up */}<i className="selection-judges-spacer" aria-hidden="true">이유 보기</i></li>}
          </ul>}
          {interviewVisible('judge1') && <div className="judge-criteria"><CriteriaHint scores={{survey: project.survey_rating, interview: project.interview_rating}} /></div>}
          {selection?.current && <dl className="selection-now" data-choice={selection.current.choice}>
            <div><dt>지금 결정</dt><dd><b>{decisionWords[selection.current.choice]}</b> · {decisionTime(selection.current.at)}</dd></div>
            {selection.current.reason && <div><dt>이유</dt><dd>{selection.current.reason}</dd></div>}
          </dl>}
          <div className="stage-controls">
            <button type="button" className="primary" disabled={!selection?.ready}
              onClick={() => {setSelectionProblem(''); selectionDialog.current?.showModal();}}>
              {selection?.current ? '결정 다시 보기' : '과제 선정 열기'}
            </button>
          </div>
          {!selection?.ready && <p>{workflowDirty ? '워크플로우를 저장하면 사용할 수 있습니다.' : '인터뷰 분석을 실행하면 결정할 수 있습니다.'}</p>}
        </div>}
          {selectedNode === '0' && <section className="interview-questionnaire">
            <h3>대면 인터뷰 질문지</h3>
            <p>사전 인터뷰 설문 노드의 질문과 응답을 바탕으로 후속 질문을 만듭니다. Google Sheets에서 응답을 선택했다면 그 응답을 사용합니다.</p>
            {roundPicker}
            {sheetCard ?? <p className="sheet-card-empty">{activeStages.includes('0') ? `${displayRound}차 질문지를 만들고 있습니다.` : `아직 ${displayRound}차 질문지가 없습니다.`}</p>}
            {/* Once there is a sheet, the card's three buttons are all the panel shows: it is not made again from here.
                Before there is one, making it is the thing to do. */}
            {!round?.guide && <div className="questionnaire-actions">
              <button type="button" className="primary"
                disabled={roundBusy || displayRound !== currentRound || pending || agentBusy || !files?.some(file => file.kind === 'survey')}
                onClick={() => void agentAction('/0/run', 'POST', undefined, '0')}>
                {activeStages.includes('0') ? '질문지 생성 중…' : '질문지 생성'}
              </button>
              <GoogleSurveyConnection projectId={project.id} previewOnly disabled={roundBusy || displayRound !== currentRound || pending || agentBusy}
                onGenerated={result => {
                  setAgents(previous => ({...previous, '0': result}));
                  void api<InterviewRound[]>(roundsPath).then(setRounds).catch(() => {});
                  void api<Attachment[]>(path).then(setFiles).catch(() => {});
                }} />
              {surveyBasis}
            </div>}
            {roundReferences}
            {agents['0'] && <details className="inspector-section stage-settings" open={expandedAgent === '0'}>
              <summary>실행 설정</summary>
              <AgentSettingsForm projectId={project.id} result={agents['0']} pending={agentBusy}
                save={settings => void agentAction('/0', 'PUT', settings)} />
            </details>}
          </section>}
        {selectedNode === 'interview' && <section className="interview-questionnaire">
          {roundPicker}
          {roundReferences}
          {/* The interview is held with this node, so its sheet can be opened from here too. */}
          {sheetCard}
        </section>}
        {isPreviousRoundNode(selectedNode) && showPreviousRound && <section className="interview-questionnaire previous-round-panel">
          <h3>{nodeTitle(selectedNode)}</h3>
          <p>{previousRound}차에서 끝난 결과입니다. 이 노드에서 선을 이은 노드는 실행할 때 아래 내용을 이어받습니다.</p>
          {(() => {
            // Each kept result of that round, by the node that produced it.
            // Shown in the order the work happened, not in the order it was stored.
            const flow = ['5', '1', '2', '3', 'r', '4', 'p'];
            const place = (id: string) => flow.includes(id) ? flow.indexOf(id) : flow.length;
            const entries = (selectedNode === previousRoundNode ? Object.keys(previousResults) : [previousStage(selectedNode)])
              .filter(id => previousResults[id]).sort((a, b) => place(a) - place(b));
            const isDraft = (text: string) => {
              try {return Array.isArray((JSON.parse(text) as {screens?: unknown}).screens);} catch {return false;}
            };
            return entries.length === 0 ? <p>보관된 결과가 없습니다.</p>
              : <div className="previous-round-results">
                {entries.map((id, index) => {
                  const title = previousTitle(previousRoundNode + ':' + id);
                  const text = previousResults[id];
                  const draft = id === 'p' && isDraft(text);
                  return <details key={id} open={entries.length === 1 && index === 0}>
                    <summary><span>{title}</span><small>{text.length.toLocaleString()}자</small></summary>
                    <div className="previous-round-body">
                      {/* A long result reads better at full width than in the side panel. */}
                      <ResultDialog quiet title={previousRound + '차 ' + title} fixedViewport={draft}>
                        {draft ? <PrototypePreview output={text} />
                          : id === 'p' ? <pre>{text}</pre> : id === '1' ? <AnalysisView content={text} /> : <DocumentView content={text} />}
                      </ResultDialog>
                      {draft ? null : id === 'p' ? <pre>{text}</pre>
                        : <div className="document-view"><Markdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={['img']}>
                          {text}</Markdown></div>}
                    </div>
                  </details>;
                })}
              </div>;
          })()}
          <button type="button" disabled={runBusy || savingWorkflow || workflowDirty}
            onClick={() => {setViewedRound(previousRound); setPreview(null);}}>{previousRound}차 캔버스 보기</button>
        </section>}
        {(selectedNode === 'survey' || selectedNode === 'interview') && <div className="input-node-panel">
          {selectedNode === 'survey' && <GoogleSurveyConnection key={project.id} projectId={project.id} onGenerated={result => {
            setAgents(previous => ({...previous, '0': result}));
            void api<Attachment[]>(path).then(setFiles).catch(() => {});
          }} />}
          {selectedNode === 'survey' ? <details className="survey-manual survey-manual-upload">
            <summary>설문 응답 직접 등록</summary>
            {uploadForm}
          </details> : displayRound === currentRound ? uploadForm : null}
          {files && renderSourceGroup(
            selectedNode === 'survey' ? '등록된 설문' : '등록된 인터뷰 자료',
            files.filter(file => selectedNode === 'survey' ? file.kind === 'survey' : file.kind !== 'survey' && (file.interview_round ?? 1) === displayRound)
          )}
          {preview && <TranscriptPreview key={preview.id} url={fileUrl(preview)}
            filename={preview.filename} close={() => setPreview(null)} />}
        </div>}
        {agents[selectedNode]?.built_in_guide && <details className="inspector-section">
          <summary>기본 작업 절차</summary>
          <div className="prototype-guide"><DocumentView content={agents[selectedNode].built_in_guide!} /></div>
        </details>}
        </div>
        </div>
      </aside>
      </div>
      <details className="execution-panel" open={runPanelOpen} onToggle={event => setRunPanelOpen(event.currentTarget.open)}>
        <summary>실행 기록 {viewedRun && <span aria-live="polite">
          {completedRunNodes}/{viewedRun.total} 완료 · {runLabels[viewedRun.status]}
        </span>}</summary>
        {viewedRun ? <>
          <div className="execution-panel-actions"><label>실행 선택<select value={viewedRun.id} onChange={event => setViewRunId(event.target.value)}>
            {runs.map(run => <option key={run.id} value={run.id}>
              {new Date(run.at).toLocaleString('ko-KR')} · {runLabels[run.status]}
            </option>)}
          </select></label>
          <button type="button" className="button-danger" disabled={viewedRun.status === 'running'}
            onClick={() => deleteRun(viewedRun)}>선택한 기록 삭제</button>
          </div>
          {viewedRun.total > 0 && <progress aria-label="실행 진행도" value={completedRunNodes} max={viewedRun.total} />}
          <ol className="execution-events" aria-label="실행 로그">{viewedRun.events.map((event, index) => <li key={index}
            data-run-status={event.status}>
            {(interviewVisible(event.node) || customAgents.some(node => node.id === event.node))
              ? <button type="button" onClick={() => showRunNode(event)}>{renderRunEvent(event)}</button>
              : renderRunEvent(event)}
          </li>)}</ol>
        </> : <p>워크플로우나 노드를 실행하면 이곳에 기록됩니다.</p>}
      </details>
    </section>

  </section>;
}

type Screen = {
  title: string; description: string; sections: string[];
  layout?: 'list' | 'detail' | 'form' | 'dashboard'; columns?: string[]; rows?: string[][];
  metrics?: {label: string; value: string; context: string; delta?: string}[];
  actions?: {label: string; target: number}[];
  // Plan items (such as R-09 or T-01) this screen implements, and where on the screen.
  requirements?: {id: string; request?: string; where: string; target?: string}[];
  // Optional richer parts; a screen carries only the ones its task needs.
  tabs?: string[]; filters?: string[]; status_column?: number | null;
  fields?: {label: string; type: 'text' | 'number' | 'date' | 'select' | 'textarea' | 'checkbox'; value: string; options: string[]; required: boolean}[];
  chart?: {title: string; type: 'bar' | 'line'; unit: string; points: {label: string; value: number}[]} | null;
  // A dashboard's grid of cards: a share, a ranking, a trend, progress, or a short list of things to handle.
  panels?: {title: string; type: 'donut' | 'rank' | 'line' | 'progress' | 'list'; unit: string; previous_label?: string; items: {label: string; value: number; note?: string; previous?: number | null}[]}[];
  steps?: {items: string[]; current: number} | null;
  notice?: {tone: 'info' | 'warning' | 'success'; text: string} | null;
  timeline?: {label: string; detail: string}[];
};

// A status word reads as done, in progress, stopped or waiting; the badge tint follows, the word stays the message.
// The team design standard (AIE) colours a status by five levels only, whatever the work calls it.
function aieStatus(word: string) {
  if (/보류|중지|해당 없음|비활성|건너뜀|취소|미사용|미제공|제외/.test(word)) return 'neutral';
  if (/실패|지연|차단|오류|반려|초과|누락|미납|위험|장애|불가/.test(word)) return 'danger';
  // "승인 대기" or "미완료" is not done yet, so waiting words are read before the done ones.
  if (/대기|확인 필요|주의|임박|예정|미정|^미|요청|전$/.test(word)) return 'warning';
  if (/진행|실행 중|처리 중|검토|작성 중|확인 중|수집 중/.test(word)) return 'info';
  if (/완료|승인|정상|통과|성공|해결|확정|지급|마감됨/.test(word)) return 'success';
  return 'neutral';
}

// A column of amounts, counts or times reads right-aligned so the digits line up.
const numericCell = /^[-+]?[\d,]+(\.\d+)?\s*(%|건|개|원|만원|명|회|시간|분|초|일|주|개월|USD|KRW|GB|MB|TB|점|배|천원|억원)?$/;

function statusTone(word: string) {
  // "승인 대기" or "미완료" is not done yet, so waiting words are read first.
  if (/대기|예정|미정|없음|보류|전$|^미/.test(word)) return 'wait';
  if (/완료|승인|정상|해결|성공|확정|지급|마감됨/.test(word)) return 'done';
  if (/반려|지연|오류|실패|초과|누락|취소|미납|위험/.test(word)) return 'stop';
  if (/진행|검토|처리 중|작성 중|확인 중|요청/.test(word)) return 'doing';
  return 'wait';
}

function PrototypeChart({chart}: {chart: NonNullable<Screen['chart']>}) {
  const top = Math.max(...chart.points.map(point => point.value), 1);
  const amount = (value: number) => value.toLocaleString('ko-KR') + chart.unit;
  const x = (position: number) => (position + .5) / chart.points.length * 100;
  const y = (value: number) => 92 - value / top * 80;
  return <figure className="prototype-chart-figure" data-type={chart.type}>
    <figcaption>{chart.title}</figcaption>
    <div className="prototype-chart-plot" style={{'--points': chart.points.length} as React.CSSProperties}>
      {chart.type === 'line' && <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polyline points={chart.points.map((point, position) => `${x(position)},${y(point.value)}`).join(' ')} />
      </svg>}
      {chart.points.map((point, position) => <div key={position} className="prototype-chart-point">
        <span className="prototype-chart-track">
          {chart.type === 'line'
            ? <i style={{bottom: `${100 - y(point.value)}%`}}><b>{amount(point.value)}</b></i>
            : <i style={{height: `${Math.max(2, point.value / top * 100)}%`}}><b>{amount(point.value)}</b></i>}
        </span>
        <small>{point.label}</small>
      </div>)}
    </div>
  </figure>;
}

// Series colours of the team design standard (antd), in the order a card uses them.
const panelColors = ['#1677ff', '#13c2c2', '#faad14', '#722ed1', '#52c41a', '#8c8c8c'];

// One card of a dashboard. Every value is also written out as text, so no card depends on colour or shape alone.
function PrototypePanel({panel}: {panel: NonNullable<Screen['panels']>[number]}) {
  const amount = (value: number) => value.toLocaleString('ko-KR') + panel.unit;
  const total = panel.items.reduce((sum, item) => sum + item.value, 0);
  const compared = panel.items.some(item => typeof item.previous === 'number');
  const before = panel.previous_label || '이전';
  const top = Math.max(...panel.items.flatMap(item => [item.value, item.previous ?? 0]), 1);
  // "+12%" against the earlier period, or nothing when there is no earlier value to compare with.
  const change = (item: {value: number; previous?: number | null}) => {
    if (typeof item.previous !== 'number' || item.previous <= 0) return null;
    const percent = Math.round((item.value - item.previous) / item.previous * 100);
    return {text: (percent > 0 ? '+' : '') + percent + '%', direction: percent > 0 ? 'up' : percent < 0 ? 'down' : 'same'};
  };
  if (panel.type === 'donut') {
    const round = 2 * Math.PI * 40;
    let before = 0;
    return <div className="prototype-donut">
      <svg viewBox="0 0 100 100" role="img" aria-label={`${panel.title} 합계 ${amount(total)}`}>
        <circle cx="50" cy="50" r="40" fill="none" stroke="#f0f0f0" strokeWidth="14" />
        {total > 0 && panel.items.map((item, position) => {
          const length = item.value / total * round;
          const part = <circle key={position} cx="50" cy="50" r="40" fill="none" strokeWidth="14"
            stroke={panelColors[position % panelColors.length]} strokeDasharray={`${Math.max(0, length - 1)} ${round}`}
            strokeDashoffset={-before} transform="rotate(-90 50 50)" />;
          before += length;
          return part;
        })}
        <text x="50" y="48" textAnchor="middle">{total.toLocaleString('ko-KR')}</text>
        <text x="50" y="62" textAnchor="middle" className="prototype-donut-unit">{panel.unit || '합계'}</text>
      </svg>
      <ul>{panel.items.map((item, position) => <li key={position}>
        <i style={{background: panelColors[position % panelColors.length]}} aria-hidden="true" />
        <span>{item.label}</span><b>{amount(item.value)}</b>
        <small>{total > 0 ? Math.round(item.value / total * 100) : 0}%</small>
      </li>)}</ul>
    </div>;
  }
  if (panel.type === 'line') {
    const x = (position: number) => 4 + position / Math.max(1, panel.items.length - 1) * 92;
    // The line fills the height between its lowest and highest value, so a slow rise still reads as a rise.
    const all = panel.items.flatMap(item => typeof item.previous === 'number' ? [item.value, item.previous] : [item.value]);
    const low = Math.min(...all), span = Math.max(top - low, top * .02, 1);
    const y = (value: number) => 50 - (value - low) / span * 40;
    const path = panel.items.map((item, position) => `${x(position)},${y(item.value)}`).join(' ');
    const last = panel.items[panel.items.length - 1];
    const lastChange = change(last);
    const earlier = panel.items.map((item, position) => typeof item.previous === 'number' ? `${x(position)},${y(item.previous)}` : '').filter(Boolean).join(' ');
    return <div className="prototype-trend">
      <p><strong>{amount(last.value)}</strong><small>{last.label}</small>
        {lastChange && <em data-direction={lastChange.direction}>{before} 대비 {lastChange.text}</em>}</p>
      {compared && <p className="prototype-trend-legend"><span><i />이번</span><span><i data-earlier />{before}</span></p>}
      <svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
        <polygon points={`4,58 ${path} 96,58`} />{earlier && <polyline points={earlier} data-earlier />}<polyline points={path} />
      </svg>
      <ol>{panel.items.map((item, position) => <li key={position}><span>{item.label}</span><b>{amount(item.value)}</b>
        {compared && <small>{typeof item.previous === 'number' ? amount(item.previous) : '-'}</small>}</li>)}</ol>
    </div>;
  }
  if (panel.type === 'list') return <ul className="prototype-panel-list">{panel.items.map((item, position) => <li key={position}>
    <span>{item.label}</span>
    {item.note && <em className="prototype-status" data-tone={statusTone(item.note)} data-level={aieStatus(item.note)}>{item.note}</em>}
  </li>)}</ul>;
  const percent = panel.type === 'progress';
  return <ul className="prototype-bars" data-type={panel.type}>{panel.items.map((item, position) => {
    const share = percent ? Math.min(100, item.value) : item.value / top * 100;
    return <li key={position}>
      <span>{item.label}</span><b>{percent ? Math.round(item.value) + '%' : amount(item.value)}
        {!percent && change(item) && <em data-direction={change(item)!.direction}>{before} 대비 {change(item)!.text}</em>}</b>
      <i aria-hidden="true"><u style={{width: `${Math.max(1.5, share)}%`}} /></i>
      {item.note && <small>{item.note}</small>}
    </li>;
  })}</ul>;
}

// "own" items are plans a person put on the calendar (id to edit them); gathered items carry a key to hide them by.
type CalendarEvent = {day: string; time: string; project_id: string; project: string; team: string; kind: string; label: string;
  id?: number; key?: string; note?: string; room?: string; own?: boolean; project_ids?: string[]; projects?: string[];
  // several automatic records of one project on one day, shown as one mark in a calendar cell
  group?: CalendarEvent[]};
const calendarKinds: Record<string, string> = {
  survey: '설문', guide: '질문지', recording: '녹음', transcript: '텍스트 변환', run: '실행', approve: '승인', round: '회차', due: '마감', interview: '대면 인터뷰',
  task: '작업', meeting: '회의', records: '기록',
};
// Plans are what people look for on a calendar; everything the hub logged by itself is a record.
const isPlan = (event: CalendarEvent) => Boolean(event.own) || event.kind === 'due' || event.kind === 'interview';
const belongsTo = (event: CalendarEvent, id: string) => event.project_id === id || Boolean(event.project_ids?.includes(id));
// "실행 3 · 녹음 2": what kinds of records a group holds.
function recordCounts(events: CalendarEvent[]) {
  const counts = new Map<string, number>();
  for (const event of events) { const name = calendarKinds[event.kind] ?? '작업'; counts.set(name, (counts.get(name) ?? 0) + 1); }
  return [...counts].map(([name, count]) => `${name} ${count}`).join(' · ');
}
// What each kind of mark on the calendar stands for, shown when the pointer rests on it.
const calendarKindHelp: Record<string, string> = {
  survey: '사전 설문 응답이 들어온 날입니다.', interview: '대면 인터뷰를 하는 날입니다.',
  guide: '대면 인터뷰 질문지를 만든 날입니다.', recording: '인터뷰 녹음을 등록했거나 텍스트로 바꾼 날입니다.',
  run: '분석·기획 같은 단계를 실행했거나 현장 적용 기록이 생긴 날입니다.', approve: '사람이 검토하고 결정한 날입니다. 기획서 승인, 과제 선정, 현장 적용 닫기가 여기에 들어갑니다.',
  round: '다음 인터뷰 회차를 시작한 날입니다.', due: '프로젝트 마감일입니다.',
  task: '사람이 직접 넣은 작업입니다.', meeting: '사람이 직접 넣은 회의입니다.',
};
// Recordings and their text share one mark.
const calendarGroup = (kind: string) => kind === 'transcript' ? 'recording' : kind;
const calendarTeam = (name: string) => name.split(' · ')[0].replace(/\s+인터뷰(\s+\d{4}-\d{2}-\d{2})?$/, '').trim();

// Adding or editing a plan on the calendar. Plain fields, labels before the boxes, the same sheet as the other dialogs.
// The company's meeting rooms, named as in the booking list (seats in brackets).
const meetingRooms = ['S1 회의실 (8명)', 'S2 회의실 (6명)', 'S3 회의실 (4명)', 'S4 회의실 (4명)', 'S5 회의실 (8명)', 'S6 회의실 (4명)', 'S7 회의실 (4명)',
  'L1 회의실 (16명)', 'L2 회의실 (16명)', 'L3 회의실 (32명)', '3F 아카데미룸 (18명 + 11명)'];

// 회의록: a meeting's notes as a text file, summarized by the model, read and corrected by a person, and only then
// put under the one ClickUp page the server keeps for meetings.
type MeetingNote = {id: string; title: string; day: string; filename: string; status: 'running' | 'ready' | 'failed';
  url: string; sent: number; behind: boolean; summary?: string; source?: string};
type MeetingList = {notes: MeetingNote[]; can_summarize: boolean; can_send: boolean; place: string};
const meetingState = (note: MeetingNote, place: string): [string, string] => note.status === 'running' ? ['running', '요약 중']
  : note.status === 'failed' ? ['failed', '요약 실패'] : !note.url ? ['ready', '올리기 전']
  : note.behind ? ['behind', '고친 뒤 안 올림'] : ['sent', (place || 'ClickUp') + '에 올림'];
const meetingDay = (day: string) => {
  const [year, month, date] = day.split('-').map(Number);
  return `${year}년 ${month}월 ${date}일 (${'일월화수목금토'[new Date(year, month - 1, date).getDay()]})`;
};

// A line of the summary's overview ("- 참석자: …"), read out of the text and written back into it, so the boxes
// beside the text and the text itself never say different things.
const overviewLine = (summary: string, label: string) =>
  summary.match(new RegExp('^[ \\t]*[-*][ \\t]+' + label + '[ \\t]*[:：][ \\t]*(.*)$', 'm'))?.[1].trim() ?? '';
function setOverviewLine(summary: string, label: string, value: string) {
  const text = value.trim();
  const line = (name: string) => new RegExp('^([ \\t]*[-*][ \\t]+)' + name + '[ \\t]*[:：].*$', 'm');
  if (line(label).test(summary))
    return text ? summary.replace(line(label), (_, lead: string) => `${lead}${label}: ${text}`)
      : summary.replace(new RegExp(line(label).source + '\\n?', 'm'), '');
  if (!text) return summary;
  // a new line goes where the team's pages have it: 회의 날짜, 진행, 참석자, 목적
  for (const before of label === '진행' ? ['회의 날짜'] : ['진행', '회의 날짜']) {
    const found = summary.match(line(before));
    if (found) return summary.replace(line(before), () => `${found[0]}\n${found[1]}${label}: ${text}`);
  }
  return `## 회의 개요\n- ${label}: ${text}\n\n${summary}`;
}

// The action table of a summary ("## 액션 아이템": 항목 | 담당 | 기한), read out of the text as rows of boxes and written
// back into it, so a person fills in who does what without touching the table's bars. A cell keeps the spaces typed
// into it, apart from the one on each side that the table itself has.
const actionCells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
  .map(cell => cell.replace(/^ /, '').replace(/ $/, ''));
function actionTable(summary: string) {
  const lines = summary.split('\n');
  const heading = lines.findIndex(line => /^##\s*액션 아이템\s*$/.test(line.trim()));
  if (heading < 0) return {lines, heading, start: -1, end: -1, rows: [] as string[][]};
  let at = heading + 1;
  while (at < lines.length && !lines[at].trim()) at++;
  const isRow = (line?: string) => !!line && line.trim().startsWith('|');
  if (!isRow(lines[at]) || !/^\|[\s:|-]+\|?$/.test((lines[at + 1] ?? '').trim())) return {lines, heading, start: -1, end: -1, rows: [] as string[][]};
  const start = at + 2;
  let end = start;
  while (isRow(lines[end])) end++;
  return {lines, heading, start, end, rows: lines.slice(start, end).map(line => { const cells = actionCells(line); return [cells[0] ?? '', cells[1] ?? '', cells.slice(2).join(' / ')]; })};
}
function setActionRows(summary: string, rows: string[][]) {
  const table = actionTable(summary);
  const written = rows.map(row => `| ${row.map(cell => cell.replace(/[|\n]/g, '/')).join(' | ')} |`);
  if (table.start >= 0) return [...table.lines.slice(0, table.start), ...written, ...table.lines.slice(table.end)].join('\n');
  const whole = ['| 항목 | 담당 | 기한 |', '| --- | --- | --- |', ...written];
  if (table.heading < 0) return summary.replace(/\s*$/, '') + '\n\n## 액션 아이템\n' + whole.join('\n') + '\n';
  // a heading with no table under it (only "없음"): the table takes the place of what stood there
  let end = table.heading + 1;
  while (end < table.lines.length && !/^#{1,6}\s/.test(table.lines[end])) end++;
  return [...table.lines.slice(0, table.heading + 1), ...whole, '', ...table.lines.slice(end)].join('\n');
}
const actionOpen = (value: string) => /^\(?\s*(미정|미지정|미확인|확인 필요|TBD|TBA|언급 없음)\s*\)?$/i.test(value.trim());

function MeetingActionsEditor({summary, change}: {summary: string; change: (summary: string) => void}) {
  const rows = actionTable(summary).rows;
  const list = useRef<HTMLDivElement>(null);
  const set = (index: number, cell: number, value: string) =>
    change(setActionRows(summary, rows.map((row, at) => at === index ? row.map((old, part) => part === cell ? value : old) : row)));
  const open = rows.filter(row => actionOpen(row[1])).length;
  return <fieldset className="calendar-field meeting-action-edit">
    <legend>액션 아이템 <small>{rows.length}건{open > 0 && ` · 담당 미정 ${open}건`}</small></legend>
    <div ref={list}>
      {rows.length > 0 && <div className="meeting-action-row meeting-action-head" aria-hidden="true"><span>항목</span><span>담당</span><span>기한</span><span /></div>}
      {rows.map((row, index) => <div className="meeting-action-row" key={index}>
        <input aria-label={`항목 ${index + 1}`} value={row[0]} onChange={event => set(index, 0, event.target.value)} />
        <input aria-label={`담당 ${index + 1}`} value={row[1]} data-open={actionOpen(row[1]) || undefined} onChange={event => set(index, 1, event.target.value)} />
        <input aria-label={`기한 ${index + 1}`} value={row[2]} data-open={actionOpen(row[2]) || undefined} onChange={event => set(index, 2, event.target.value)} />
        <button type="button" aria-label={`${index + 1}번째 할 일 지우기`} onClick={() => change(setActionRows(summary, rows.filter((_, at) => at !== index)))}>지우기</button>
      </div>)}
    </div>
    <button type="button" className="meeting-term-add" onClick={() => {
      change(setActionRows(summary, [...rows, ['', '미정', '미정']]));
      window.setTimeout(() => list.current?.querySelector<HTMLInputElement>('.meeting-action-row:last-of-type input')?.focus());
    }}>할 일 추가</button>
  </fieldset>;
}

function MeetingAddDialog({close, added}: {close: () => void; added: (note: MeetingNote) => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const now = new Date();
  const [title, setTitle] = useState('');
  const [day, setDay] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`);
  const [file, setFile] = useState<File | null>(null);
  const [attendees, setAttendees] = useState('');
  const [schedule, setSchedule] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!file?.size) { setProblem('회의 내용이 든 글 파일(.txt)을 고르세요.'); return; }
    setBusy(true); setProblem('');
    try {
      added(await api<MeetingNote>('/meeting-notes?' + new URLSearchParams({title: title.trim(), day, filename: file.name, attendees: attendees.trim(), schedule: schedule.trim()}), 'POST', file));
      dialog.current?.close();
    } catch (e) { setProblem(e instanceof Error ? e.message : '올리지 못했습니다.'); } finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="prototype-dialog calendar-item-dialog" aria-labelledby="meeting-add-title" onClose={close}>
    <form onSubmit={save}>
      <div className="prototype-dialog-heading"><h2 id="meeting-add-title">회의록 올리기</h2>
        <button type="button" onClick={() => dialog.current?.close()}>닫기</button></div>
      <p className="meeting-dialog-lead">회의 내용을 적은 글 파일을 올리면 요약을 만듭니다. 요약은 확인한 뒤에 올릴 수 있습니다.</p>
      <label className="calendar-field"><span>회의 내용 파일 (.txt)</span>
        <input type="file" accept=".txt,text/plain" required onChange={event => {
          const next = event.currentTarget.files?.[0] ?? null;
          setFile(next);
          // the file's name is a good first guess at the meeting's name
          if (next && !title.trim()) setTitle(next.name.replace(/\.txt$/i, '').slice(0, 160));
        }} /></label>
      <label className="calendar-field"><span>회의 이름</span>
        <input value={title} onChange={event => setTitle(event.target.value)} maxLength={160} required placeholder="예: 11월 4주 주간 회의" /></label>
      <label className="calendar-field"><span>회의한 날</span>
        <input type="date" value={day} onChange={event => setDay(event.target.value)} required /></label>
      <label className="calendar-field"><span>참석자 (선택)</span>
        <input value={attendees} onChange={event => setAttendees(event.target.value)} maxLength={500} placeholder="예: 김민성 이사님, 송영하 부장님, 정경수 대리" /></label>
      <label className="calendar-field"><span>진행 시간 (선택)</span>
        <input value={schedule} onChange={event => setSchedule(event.target.value)} maxLength={160} placeholder="예: 오전 10:03 시작(83분)" /></label>
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="calendar-item-actions">
        <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>취소</button>
        <button type="submit" className="primary" disabled={busy}>{busy ? '올리는 중…' : '올리고 요약하기'}</button>
      </div>
    </form>
  </dialog>;
}

// Two lists the organization keeps for its meeting summaries, each a list of pairs edited in the same dialog:
// words that are often written down wrong with how they should read, and who looks after which subject (a recording
// turned into text does not say who spoke, so the owner of an action is filled in from its subject).
const meetingLists = {
  terms: {title: '바로잡을 말', path: '/meeting-terms', left: 'wrong', right: 'right', leftLabel: '잘못 적힌 말', rightLabel: '바른 말',
    leftHint: '예: 엑시키', rightHint: '예: 맥스위키',
    lead: '회의 글에 자주 잘못 적히는 낱말과 바른 낱말을 적어 두면, 다음에 만드는 요약부터 바르게 고쳐 씁니다. 이미 만든 요약은 ‘다시 요약’을 누르면 반영됩니다.'},
  owners: {title: '맡은 일', path: '/meeting-owners', left: 'topic', right: 'owner', leftLabel: '주제 (과제, 제품)', rightLabel: '맡은 사람',
    leftHint: '예: TMS', rightHint: '예: 오민석 과장',
    lead: '녹음을 옮긴 글에는 누가 말했는지 없어서 할 일의 담당을 알기 어렵습니다. 주제마다 맡은 사람을 적어 두면, 글만으로 알 수 없는 할 일은 그 주제를 맡은 사람으로 담당을 채웁니다. 회의에서 다른 사람이 맡기로 했을 수 있으니 올리기 전에 한 번 확인하세요.'},
} as const;
function MeetingListDialog({kind, close}: {kind: keyof typeof meetingLists; close: () => void}) {
  const about = meetingLists[kind];
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<{left: string; right: string}[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    api<Record<string, Record<string, string>[]>>(about.path).then(found => {
      const saved = (found[kind] ?? []).map(row => ({left: row[about.left] ?? '', right: row[about.right] ?? ''}));
      if (active) setRows(saved.length ? saved : [{left: '', right: ''}]);
    }).catch(e => { if (active) { setRows([]); setProblem(e instanceof Error ? e.message : '불러오지 못했습니다.'); } });
    return () => { active = false; };
  }, [about, kind]);
  const change = (index: number, key: 'left' | 'right', value: string) =>
    setRows(current => current && current.map((row, at) => at === index ? {...row, [key]: value} : row));
  async function save(event: React.FormEvent) {
    event.preventDefault();
    const kept = (rows ?? []).map(row => ({left: row.left.trim(), right: row.right.trim()})).filter(row => row.left || row.right);
    if (kept.some(row => row.left.length < 2 || row.right.length < 2)) { setProblem('두 칸 모두 두 글자 이상 적어 주세요. 쓰지 않는 줄은 지우면 됩니다.'); return; }
    setBusy(true); setProblem('');
    try { await api(about.path, 'PUT', {[kind]: kept.map(row => ({[about.left]: row.left, [about.right]: row.right}))}); dialog.current?.close(); }
    catch (e) { setProblem(e instanceof Error ? e.message : '저장하지 못했습니다.'); } finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="prototype-dialog calendar-item-dialog meeting-terms-dialog" aria-labelledby="meeting-list-title" onClose={close}>
    <form onSubmit={save}>
      <div className="prototype-dialog-heading"><h2 id="meeting-list-title">{about.title}</h2>
        <button type="button" onClick={() => dialog.current?.close()}>닫기</button></div>
      <p className="meeting-dialog-lead">{about.lead}</p>
      {!rows ? <p role="status">불러오는 중…</p> : <div className="meeting-terms" ref={list}>
        {rows.length > 0 && <div className="meeting-terms-head" aria-hidden="true"><span>{about.leftLabel}</span><span>{about.rightLabel}</span></div>}
        {rows.map((row, index) => <div className="meeting-term" key={index}>
          <input aria-label={`${about.leftLabel} ${index + 1}`} value={row.left} maxLength={80} placeholder={about.leftHint} onChange={event => change(index, 'left', event.target.value)} />
          <span aria-hidden="true">→</span>
          <input aria-label={`${about.rightLabel} ${index + 1}`} value={row.right} maxLength={80} placeholder={about.rightHint} onChange={event => change(index, 'right', event.target.value)} />
          <button type="button" aria-label={`${index + 1}번째 줄 지우기`} onClick={() => setRows(rows.filter((_, at) => at !== index))}>지우기</button>
        </div>)}
        <button type="button" className="meeting-term-add" disabled={rows.length >= 300} onClick={() => {
          setRows([...rows, {left: '', right: ''}]);
          // the new line's first box takes the cursor
          window.setTimeout(() => list.current?.querySelector<HTMLInputElement>('.meeting-term:last-of-type input')?.focus());
        }}>줄 추가</button>
      </div>}
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="calendar-item-actions">
        <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>취소</button>
        <button type="submit" className="primary" disabled={busy || !rows}>{busy ? '저장 중…' : '저장'}</button>
      </div>
    </form>
  </dialog>;
}

function MeetingNotes() {
  const [data, setData] = useState<MeetingList | null>(null);
  const [picked, setPicked] = useState('');
  const [note, setNote] = useState<MeetingNote | null>(null);
  const [tab, setTab] = useState('summary');
  const [draft, setDraft] = useState<{title: string; day: string; summary: string; attendees: string; schedule: string} | null>(null);
  const [adding, setAdding] = useState(false);
  const [listing, setListing] = useState<keyof typeof meetingLists | null>(null);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    api<MeetingList>('/meeting-notes').then(found => {
      if (!active) return;
      setData(found);
      setPicked(current => found.notes.some(item => item.id === current) ? current : found.notes[0]?.id ?? '');
    }).catch(e => { if (active) { setData(current => current ?? {notes: [], can_summarize: false, can_send: false, place: ''}); setProblem(e instanceof Error ? e.message : '불러오지 못했습니다.'); } });
    return () => { active = false; };
  }, [reload]);
  useEffect(() => {
    if (!picked) { setNote(null); return; }
    let active = true;
    api<MeetingNote>('/meeting-notes/' + picked).then(found => { if (active) setNote(found); }).catch(() => { if (active) setNote(null); });
    return () => { active = false; };
  }, [picked, reload]);
  // While a summary is being written, look again every few seconds.
  const waiting = !!data?.notes.some(item => item.status === 'running');
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setReload(count => count + 1), 3000);
    return () => window.clearTimeout(timer);
  }, [waiting, reload]);
  const shown = note?.id === picked ? note : null;
  async function act(name: string, run: () => Promise<MeetingNote | void>) {
    setBusy(name); setProblem('');
    try {
      const result = await run();
      if (result) setNote(result);
      setReload(count => count + 1);
    } catch (e) { setProblem(e instanceof Error ? e.message : '처리하지 못했습니다.'); } finally { setBusy(''); }
  }
  const pick = (id: string) => { if (draft && !window.confirm('고치던 내용을 저장하지 않고 다른 회의록을 열까요?')) return; setDraft(null); setProblem(''); setTab('summary'); setPicked(id); };
  const place = data?.place || 'ClickUp';
  const [stateKey, stateLabel] = shown ? meetingState(shown, place) : ['', ''];
  return <div className="meeting-home">
    {adding && <MeetingAddDialog close={() => setAdding(false)} added={added => { setDraft(null); setTab('summary'); setPicked(added.id); setNote(added); setReload(count => count + 1); }} />}
    {listing && <MeetingListDialog key={listing} kind={listing} close={() => setListing(null)} />}
    <div className="calendar-top"><h1>회의록</h1>
      <div className="meeting-top-actions"><button type="button" onClick={() => setListing('owners')}>맡은 일</button>
        <button type="button" onClick={() => setListing('terms')}>바로잡을 말</button>
        <button type="button" className="primary" disabled={!data?.can_summarize} onClick={() => setAdding(true)}>회의록 올리기</button></div></div>
    {data && !data.can_summarize && <p className="meeting-hint">이 서버에서는 요약을 만들 수 없어 새 회의록을 올릴 수 없습니다.</p>}
    {problem && <p className="error" role="alert">{problem}</p>}
    {!data ? <p role="status">불러오는 중…</p> : !data.notes.length ?
      <div className="meeting-empty"><strong>아직 올린 회의록이 없습니다</strong>
        <p>회의 내용을 적은 글 파일(.txt)을 올리면 결정한 것과 할 일을 정리해 드립니다.</p></div> :
      <div className="meeting-body">
        <nav aria-label="회의록 목록"><ul className="meeting-list">
          {data.notes.map(item => { const [key, label] = meetingState(item, place); return <li key={item.id}>
            <button type="button" aria-current={item.id === picked ? 'true' : undefined} onClick={() => pick(item.id)}>
              <strong>{item.title}</strong>
              <span>{meetingDay(item.day)}</span>
              <em data-state={key}>{label}</em>
            </button></li>; })}
        </ul></nav>
        {!shown ? <p role="status" className="meeting-detail">불러오는 중…</p> : draft ?
          <form className="meeting-detail meeting-edit" onSubmit={event => { event.preventDefault();
            void act('save', async () => { const saved = await api<MeetingNote>('/meeting-notes/' + shown.id, 'PUT', draft); setDraft(null); return saved; }); }}>
            <div className="calendar-field-row">
              <label className="calendar-field"><span>회의 이름</span><input value={draft.title} maxLength={160} required
                onChange={event => setDraft({...draft, title: event.target.value})} /></label>
              <label className="calendar-field"><span>회의한 날</span><input type="date" value={draft.day} required
                onChange={event => setDraft({...draft, day: event.target.value})} /></label>
            </div>
            <div className="calendar-field-row">
              <label className="calendar-field"><span>참석자</span><input value={draft.attendees} maxLength={500} placeholder="예: 김민성 이사님, 송영하 부장님"
                onChange={event => setDraft({...draft, attendees: event.target.value, summary: setOverviewLine(draft.summary, '참석자', event.target.value)})} /></label>
              <label className="calendar-field"><span>진행 시간</span><input value={draft.schedule} maxLength={160} placeholder="예: 오전 10:03 시작(83분)"
                onChange={event => setDraft({...draft, schedule: event.target.value, summary: setOverviewLine(draft.summary, '진행', event.target.value)})} /></label>
            </div>
            <MeetingActionsEditor summary={draft.summary} change={summary => setDraft({...draft, summary})} />
            <label className="calendar-field"><span>요약 <small>절 이름(회의 개요, 주요 논의 사항, 결정 사항, 액션 아이템, 참고 사항)과 표 모양은 그대로 두세요. 팀 대시보드가 이 모양대로 읽습니다</small></span>
              <textarea value={draft.summary} rows={22} spellCheck={false} onChange={event => setDraft({...draft, summary: event.target.value,
                attendees: overviewLine(event.target.value, '참석자'), schedule: overviewLine(event.target.value, '진행')})} /></label>
            <div className="calendar-item-actions">
              <button type="button" disabled={!!busy} onClick={() => setDraft(null)}>취소</button>
              <button type="submit" className="primary" disabled={!!busy}>{busy === 'save' ? '저장 중…' : '저장'}</button>
            </div>
          </form> :
          <section className="meeting-detail" aria-labelledby="meeting-detail-title">
            <div className="meeting-detail-heading">
              <div><h2 id="meeting-detail-title">{shown.title}</h2>
                <p>{meetingDay(shown.day)} · {shown.filename} <em data-state={stateKey}>{stateLabel}</em></p></div>
              <div className="meeting-actions">
                <button type="button" disabled={!!busy || shown.status === 'running'} onClick={() => {
                  if (window.confirm(`"${shown.title}" 회의록을 지울까요?\n\n허브에서만 지워집니다. 이미 올린 문서는 그대로 남습니다.`))
                    void act('remove', async () => { await api('/meeting-notes/' + shown.id, 'DELETE'); setPicked(''); });
                }}>삭제</button>
                <button type="button" disabled={!!busy || shown.status === 'running' || !data.can_summarize} onClick={() => {
                  if (!shown.summary || window.confirm('요약을 다시 만들까요?\n\n지금 요약은 새 요약으로 바뀝니다. 고친 내용도 함께 바뀝니다.'))
                    void act('rewrite', () => api<MeetingNote>('/meeting-notes/' + shown.id + '/summary', 'POST'));
                }}>다시 요약</button>
                <button type="button" disabled={!!busy || shown.status === 'running' || !shown.summary}
                  onClick={() => setDraft({title: shown.title, day: shown.day, summary: shown.summary ?? '',
                    attendees: overviewLine(shown.summary ?? '', '참석자'), schedule: overviewLine(shown.summary ?? '', '진행')})}>고치기</button>
                <button type="button" className="primary" disabled={!!busy || shown.status === 'running' || !shown.summary || !data.can_send}
                  onClick={() => void act('send', () => api<MeetingNote>('/meeting-notes/' + shown.id + '/send', 'POST'))}>
                  {busy === 'send' ? '올리는 중…' : shown.url ? place + '에 다시 올리기' : place + '에 올리기'}</button>
              </div>
            </div>
            {!data.can_send && <p className="meeting-hint">올릴 곳이 아직 서버에 설정되지 않아 올리기 버튼을 누를 수 없습니다.</p>}
            {shown.url && <p className="meeting-sent" role="status">{shown.behind ? '올린 뒤에 내용을 고쳤습니다. 다시 올리면 같은 문서가 새 내용으로 바뀝니다.' : '올렸습니다.'}
              {' '}<a href={shown.url} target="_blank" rel="noopener noreferrer">올린 문서 보기</a></p>}
            <ViewTabs label="회의록 보기" anchor="meeting-" list={[{id: 'summary', label: '요약'}, {id: 'source', label: '올린 글'}]} shown={tab} pick={setTab} />
            <div role="tabpanel" id="meeting-panel" aria-labelledby={'meeting-tab' + tab} tabIndex={0} className="analysis-panel meeting-panel">
              {tab === 'source' ? <pre className="meeting-source">{shown.source}</pre>
                : shown.status === 'running' ? <p role="status" className="meeting-wait">요약을 만들고 있습니다. 보통 1~2분 걸립니다. 이 화면을 떠나도 계속 만듭니다.</p>
                : <>{shown.status === 'failed' && <p className="error" role="alert">요약을 만들지 못했습니다. ‘다시 요약’을 눌러 주세요.</p>}
                  {shown.summary && <DocumentView content={shown.summary} />}</>}
            </div>
          </section>}
      </div>}
  </div>;
}

function CalendarItemDialog({projects, item, close, saved}: {
  projects: Project[]; item: Partial<CalendarEvent> & {day: string}; close: () => void; saved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState({project_ids: item.project_ids ?? (item.project_id ? [item.project_id] : []), day: item.day, time: item.time ?? '', kind: item.kind ?? 'task',
    label: item.label ?? '', note: item.note ?? '', room: item.room ?? ''});
  const [hour, minute] = form.time ? form.time.split(':') : ['', ''];
  const setTime = (nextHour: string, nextMinute: string) => setForm(current => ({...current, time: nextHour ? `${nextHour}:${nextMinute || '00'}` : ''}));
  const minutes = [...new Set(['00', '10', '20', '30', '40', '50', ...(minute ? [minute] : [])])].sort();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  const set = (key: Exclude<keyof typeof form, 'project_ids'>) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(current => ({...current, [key]: event.target.value}));
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!form.project_ids.length) { setProblem('프로젝트를 하나 이상 고르세요.'); return; }
    setBusy(true); setProblem('');
    try {
      await api(item.id ? '/calendar/items/' + item.id : '/calendar/items', item.id ? 'PUT' : 'POST', form);
      saved(); dialog.current?.close();
    } catch (e) { setProblem(e instanceof Error ? e.message : '저장하지 못했습니다.'); } finally { setBusy(false); }
  }
  async function remove() {
    if (!item.id || !window.confirm(`"${item.label}" 일정을 지울까요?\n\n지운 일정은 되돌릴 수 없습니다. 프로젝트의 다른 기록은 그대로 남습니다.`)) return;
    setBusy(true);
    try { await api('/calendar/items/' + item.id, 'DELETE'); saved(); dialog.current?.close(); }
    catch (e) { setProblem(e instanceof Error ? e.message : '지우지 못했습니다.'); } finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="prototype-dialog calendar-item-dialog" aria-labelledby="calendar-item-title" onClose={close}>
    <form onSubmit={save}>
      <div className="prototype-dialog-heading"><h2 id="calendar-item-title">{item.id ? '일정 편집' : '일정 추가'}</h2>
        <button type="button" onClick={() => dialog.current?.close()}>닫기</button></div>
      <fieldset className="calendar-field"><legend>프로젝트 <small>여러 개 고를 수 있습니다{form.project_ids.length > 1 && ` · ${form.project_ids.length}개 고름`}</small></legend>
        <div className="calendar-projects">
          {projects.map(project => <label key={project.id}>
            <input type="checkbox" checked={form.project_ids.includes(project.id)} onChange={event => setForm(current => ({...current,
              project_ids: event.target.checked ? [...current.project_ids, project.id] : current.project_ids.filter(id => id !== project.id)}))} />
            <span>{project.name}</span></label>)}
        </div></fieldset>
      <fieldset className="calendar-field"><legend>종류</legend>
        <div className="calendar-kind-pick" role="radiogroup" aria-label="종류">
          {(['task', 'meeting', 'interview', 'due'] as const).map(kind => <label key={kind} data-kind={kind}>
            <input type="radio" name="calendar-kind" value={kind} checked={form.kind === kind} onChange={set('kind')} />{calendarKinds[kind]}</label>)}
        </div></fieldset>
      <div className="calendar-field-row">
        <label className="calendar-field"><span>날짜</span><input type="date" value={form.day} onChange={set('day')} required /></label>
        <div className="calendar-field" role="group" aria-labelledby="calendar-time-label"><span id="calendar-time-label">시간 (선택)</span>
          <div className="calendar-time">
            <select aria-label="시" value={hour} onChange={event => setTime(event.target.value, minute)}>
              <option value="">시간 없음</option>
              {Array.from({length: 24}, (_, n) => String(n).padStart(2, '0')).map(value => <option key={value} value={value}>{value}시</option>)}
            </select>
            <select aria-label="분 (10분 단위)" value={hour ? minute : ''} disabled={!hour} onChange={event => setTime(hour, event.target.value)}>
              {!hour && <option value="">분</option>}
              {minutes.map(value => <option key={value} value={value}>{value}분</option>)}
            </select>
          </div></div>
      </div>
      <label className="calendar-field"><span>회의실 (선택)</span>
        <select value={form.room} onChange={set('room')}>
          <option value="">회의실 없음</option>
          {[...new Set([...meetingRooms, ...(form.room ? [form.room] : [])])].map(room => <option key={room} value={room}>{room}</option>)}
        </select></label>
      <label className="calendar-field"><span>내용</span><input value={form.label} onChange={set('label')} maxLength={160} required placeholder="예: 정산 담당자 회의" /></label>
      <label className="calendar-field"><span>메모 (선택)</span><textarea value={form.note} onChange={set('note')} maxLength={2000} rows={3} /></label>
      {problem && <p className="error" role="alert">{problem}</p>}
      <div className="calendar-item-actions">
        {item.id && <button type="button" className="button-danger" disabled={busy} onClick={() => void remove()}>삭제</button>}
        <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>취소</button>
        <button type="submit" className="primary" disabled={busy}>{busy ? '저장 중…' : '저장'}</button>
      </div>
    </form>
  </dialog>;
}

// Today on the home dashboard, read from the calendar: the plans people put in, and how much the hub recorded.
function TodaySummary({openCalendar, openProject}: {openCalendar: () => void; openProject: (id: string) => void}) {
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  useEffect(() => {
    let active = true;
    api<{events: CalendarEvent[]}>('/calendar?month=' + day.slice(0, 7)).then(result => { if (active) setEvents(result.events.filter(event => event.day === day)); })
      .catch(() => { if (active) setEvents([]); });
    return () => { active = false; };
  }, [day]);
  const plans = (events ?? []).filter(isPlan), records = (events ?? []).filter(event => !isPlan(event));
  const busy = [...new Set(records.map(event => event.team))];
  return <section className="dashboard-panel dashboard-today" aria-labelledby="dashboard-today-heading">
    <div className="dashboard-today-heading">
      <h3 id="dashboard-today-heading">오늘 <small>{now.getMonth() + 1}월 {now.getDate()}일 {'일월화수목금토'[now.getDay()]}요일</small></h3>
      <button type="button" onClick={openCalendar}>캘린더 열기</button>
    </div>
    {events === null ? <p className="dashboard-today-empty">불러오는 중…</p> : <div className="dashboard-today-body">
      <div>
        <h4>일정 <b>{plans.length}</b></h4>
        {plans.length ? <ul>{plans.slice(0, 4).map((event, index) => <li key={index} data-kind={event.kind}>
          <b className="dashboard-today-time">{event.time || '종일'}</b>
          <span><span className="dashboard-today-kind">{calendarKinds[event.kind] ?? '작업'}</span><strong>{event.label}</strong>
            <small>{event.room && event.room + ' · '}<button type="button" onClick={() => openProject(event.project_id)}>{event.team}</button>
              {event.projects && event.projects.length > 1 && ` 외 ${event.projects.length - 1}`}</small></span>
        </li>)}{plans.length > 4 && <li className="dashboard-today-more">외 {plans.length - 4}건</li>}</ul>
          : <p className="dashboard-today-empty">오늘 잡힌 일정이 없습니다.</p>}
      </div>
      <div>
        <h4>기록 <b>{records.length}</b></h4>
        {records.length ? <><p className="dashboard-today-counts">{recordCounts(records)}</p>
          <p className="dashboard-today-teams">{busy.slice(0, 4).join(', ')}{busy.length > 4 && ` 외 ${busy.length - 4}팀`}</p></>
          : <p className="dashboard-today-empty">오늘 기록된 작업이 아직 없습니다.</p>}
      </div>
    </div>}
  </section>;
}

function ProjectCalendar({projects, openProject, close}: {
  projects: Project[]; openProject: (id: string) => void; close: () => void;
}) {
  const today = new Date();
  const dayKey = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const [month, setMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [events, setEvents] = useState<CalendarEvent[] | null>(null);
  // Gathered items someone hid this month, and the plan being added or edited.
  const [hidden, setHidden] = useState<CalendarEvent[]>([]);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<(Partial<CalendarEvent> & {day: string}) | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [failed, setFailed] = useState('');
  const [team, setTeam] = useState('');
  // The kinds picked in the legend; none picked shows everything.
  // Remembered in this browser, so the calendar opens the way it was left.
  const [kinds, setKinds] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('ax-calendar-kinds') ?? '[]');
      return Array.isArray(saved) ? saved.filter((kind): kind is string => typeof kind === 'string' && kind in calendarKindHelp) : [];
    } catch { return []; }
  });
  useEffect(() => {
    try { localStorage.setItem('ax-calendar-kinds', JSON.stringify(kinds)); } catch { /* remembering is only a convenience */ }
  }, [kinds]);
  const [selectedDay, setSelectedDay] = useState(dayKey(today));
  // The item under the pointer or the keyboard focus, and where its card goes.
  const [peek, setPeek] = useState<{event: CalendarEvent; left: number; top: number; above: boolean} | null>(null);
  const showPeek = (event: CalendarEvent, chip: HTMLElement) => {
    const box = chip.getBoundingClientRect();
    const above = box.bottom + 290 > window.innerHeight && box.top > window.innerHeight - box.bottom;
    setPeek({event, above, left: Math.max(12, Math.min(box.left, window.innerWidth - 332)), top: above ? box.top - 6 : box.bottom + 6});
  };
  const monthPicker = useRef<HTMLInputElement>(null);
  // The day whose cell shows every item instead of the first four.
  const [expandedDay, setExpandedDay] = useState('');
  const monthKey = dayKey(month).slice(0, 7);
  useEffect(() => {
    let active = true;
    setEvents(null);
    setFailed('');
    api<{events: CalendarEvent[]; hidden?: CalendarEvent[]}>('/calendar?month=' + monthKey).then(result => {
      if (active) {setEvents(result.events); setHidden(result.hidden ?? []);}
    }).catch(e => {
      if (active) {setEvents([]); setFailed(e instanceof Error ? e.message : '일정을 불러오지 못했습니다.');}
    });
    return () => {active = false;};
  }, [monthKey, reload]);
  async function hide(event: CalendarEvent, show = false) {
    try {
      if (show) await api('/calendar/hidden/' + event.key, 'DELETE'); else await api('/calendar/hidden', 'POST', {key: event.key});
      setReload(count => count + 1);
    } catch (e) { setFailed(e instanceof Error ? e.message : '바꾸지 못했습니다.'); }
  }
  // Project due dates sit on the calendar next to the recorded work.
  const dueEvents: CalendarEvent[] = projects.filter(project => project.due_date?.startsWith(monthKey)).map(project => ({
    day: project.due_date as string, time: '', project_id: project.id, project: project.name,
    team: calendarTeam(project.name), kind: 'due', label: '프로젝트 마감일'}));
  const allEvents = [...dueEvents, ...(events ?? [])];
  const teams = [...new Set(allEvents.map(event => event.team).filter(Boolean))].sort();
  const inTeam = allEvents.filter(event => !team || event.team === team);
  const shown = inTeam.filter(event => !kinds.length || kinds.includes(calendarGroup(event.kind)));
  const stageOf = (id: string) => {
    const project = projects.find(item => item.id === id);
    return project ? project.progress_stage ?? project.stage : undefined;
  };
  const daysLeft = (due: string) => Math.round((Date.parse(due) -
    Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
  const active = new Set(shown.flatMap(event => event.project_ids ?? [event.project_id]));
  // Projects with work or a due date this month, the nearest due date first.
  const schedule = projects.filter(project => active.has(project.id) && (!team || calendarTeam(project.name) === team ||
    shown.some(event => belongsTo(event, project.id))))
    .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.name.localeCompare(b.name));
  const byDay = new Map<string, CalendarEvent[]>();
  for (const event of shown) byDay.set(event.day, [...(byDay.get(event.day) ?? []), event]);
  const leading = month.getDay();
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array(leading).fill(null), ...Array.from({length: count}, (_, index) =>
    dayKey(new Date(month.getFullYear(), month.getMonth(), index + 1)))];
  const move = (offset: number) => {
    const next = new Date(month.getFullYear(), month.getMonth() + offset, 1);
    setMonth(next);
    setSelectedDay(next.getFullYear() === today.getFullYear() && next.getMonth() === today.getMonth()
      ? dayKey(today) : dayKey(next));
  };
  // In the day list plans come first, then what was recorded.
  const selected = [...(byDay.get(selectedDay) ?? [])].sort((a, b) => Number(isPlan(b)) - Number(isPlan(a)));
  const [, selectedMonth, selectedDate] = selectedDay.split('-').map(Number);
  // A project picked on the calendar (by pressing one of its items): its items stand out, numbered in the order they
  // happened, and the rest fade. Pressing one of them again, Esc or "선택 해제" lets it go; the project opens from the
  // card at the top of the side panel, which appears there so the calendar itself does not move.
  const [picked, setPicked] = useState('');
  const togglePick = (id: string) => {setPeek(null); setPicked(current => current === id ? '' : id);};
  const pickedItems = picked ? shown.filter(event => belongsTo(event, picked))
    .sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time)) : [];
  const stepOf = new Map(pickedItems.map((event, index) => [event, index + 1]));
  const pickedEvent = allEvents.find(event => event.project_id === picked);
  const pickedName = pickedEvent?.project ?? projects.find(project => project.id === picked)?.name ?? '';
  // the team only where the project's name does not already start with it
  const pickedTeam = pickedEvent?.team && !pickedName.startsWith(pickedEvent.team) ? pickedEvent.team : '';
  return <section className="home-calendar" aria-labelledby="calendar-heading"
    onKeyDown={event => {if (event.key === 'Escape' && picked) {event.stopPropagation(); setPicked('');}}}>
    {editing && <CalendarItemDialog projects={projects} item={editing} close={() => setEditing(null)} saved={() => setReload(count => count + 1)} />}
    <div className="calendar-top">
      <h1>캘린더</h1>
      <button type="button" onClick={close}>프로젝트 홈으로</button>
    </div>
    <div className="calendar-heading">
      <div className="calendar-month">
        <button type="button" onClick={() => move(-1)}><span aria-hidden="true">‹</span> 이전 달</button>
        <h2 id="calendar-heading" aria-live="polite">
          <button type="button" className="calendar-month-pick" title="다른 달 고르기" onClick={() => {
            // Opens the browser's month picker anchored to the heading.
            try {monthPicker.current?.showPicker();} catch {monthPicker.current?.focus();}
          }}>{month.getFullYear()}년 {month.getMonth() + 1}월 <span aria-hidden="true">▾</span></button>
          <input ref={monthPicker} type="month" className="calendar-month-input" aria-label="월 이동" tabIndex={-1}
            value={monthKey} onChange={event => {
              const [year, value] = event.target.value.split('-').map(Number);
              if (year && value) move((year - month.getFullYear()) * 12 + value - 1 - month.getMonth());
            }} />
        </h2>
        <button type="button" onClick={() => move(1)}>다음 달 <span aria-hidden="true">›</span></button>
      </div>
      <div className="calendar-controls">
        <button type="button" onClick={() => {
          setMonth(new Date(today.getFullYear(), today.getMonth(), 1));
          setSelectedDay(dayKey(today));
        }}>오늘</button>
        <button type="button" className="primary" onClick={() => setEditing({day: selectedDay, project_id: picked || undefined})}>일정 추가</button>
      </div>
    </div>
    {failed && <p className="error" role="alert">{failed}</p>}
    {peek && <div id="calendar-peek" role="tooltip" className="calendar-peek" data-kind={peek.event.kind} data-above={peek.above}
      style={{left: peek.left, top: peek.top}}>
      <p className="calendar-peek-kind"><b>{calendarKinds[peek.event.kind] ?? '작업'}</b>
        <span>{Number(peek.event.day.slice(5, 7))}월 {Number(peek.event.day.slice(8))}일{peek.event.time && ' ' + peek.event.time}</span></p>
      <strong>{peek.event.label}</strong>
      <dl>
        {peek.event.team && peek.event.team !== peek.event.project && <><dt>팀</dt><dd>{peek.event.team}</dd></>}
        <dt>프로젝트</dt><dd>{peek.event.projects?.join(', ') ?? peek.event.project}</dd>
        {stageOf(peek.event.project_id) && <><dt>지금 단계</dt><dd>{stages[stageOf(peek.event.project_id)!]}</dd></>}
      </dl>
      {calendarKindHelp[calendarGroup(peek.event.kind)] && <p className="calendar-peek-help">{calendarKindHelp[calendarGroup(peek.event.kind)]}</p>}
      <p className="calendar-peek-help">{peek.event.own ? '누르면 이 일정을 고치거나 지울 수 있습니다.' : picked === peek.event.project_id ? '다시 누르면 선택이 풀립니다.' : '누르면 이 프로젝트의 일정만 또렷하게 보입니다.'}</p>
    </div>}
    <div className="calendar-filters" role="group" aria-label="달력에 보일 것 고르기">
      <select aria-label="팀 선택" value={team} onChange={event => setTeam(event.target.value)}>
        <option value="">전체 팀</option>
        {teams.map(name => <option key={name} value={name}>{name}</option>)}
      </select>
    <ul className="calendar-legend" aria-label="표시 종류. 누르면 그 종류만 봅니다." data-filtered={kinds.length > 0}>
      {(['survey', 'interview', 'guide', 'recording', 'run', 'approve', 'round', 'due', 'task', 'meeting'] as const).map(kind => {
        const name = kind === 'recording' ? '녹음·텍스트' : calendarKinds[kind];
        return <li key={kind} data-kind={kind}>
          <button type="button" aria-pressed={kinds.includes(kind)} aria-describedby={'calendar-help-' + kind}
            onClick={() => setKinds(current => current.includes(kind) ? current.filter(item => item !== kind) : [...current, kind])}>
            <i aria-hidden="true" />{name}<small>{inTeam.filter(event => calendarGroup(event.kind) === kind).length}</small>
          </button>
          <span role="tooltip" id={'calendar-help-' + kind}>{calendarKindHelp[kind]}</span>
        </li>;
      })}
      {(kinds.length > 0 || team) && <li><button type="button" className="calendar-legend-all" onClick={() => {setKinds([]); setTeam('');}}>전체 보기</button></li>}
    </ul>
    </div>
    <div className="calendar-layout">
      <div className="calendar-grid" aria-busy={events === null} data-picking={Boolean(picked)}>
        {['일', '월', '화', '수', '목', '금', '토'].map((name, column) => <span key={name} className="calendar-weekday"
          data-weekend={column === 0 ? 'sunday' : column === 6 ? 'saturday' : undefined}>{name}</span>)}
        {cells.map((day, index) => day === null ? <span key={'blank' + index} className="calendar-blank" /> : (() => {
          const items = byDay.get(day) ?? [];
          // The picked project's items come first in a day, so they are among the four shown.
          // Plans show one by one. Records the hub gathered are folded into one mark per project, so a busy day stays readable;
          // the picked project's records stay apart, since they are numbered in order.
          const marks: CalendarEvent[] = items.filter(event => isPlan(event) || event.project_id === picked);
          const folded = new Map<string, CalendarEvent[]>();
          for (const event of items) if (!isPlan(event) && event.project_id !== picked) folded.set(event.project_id, [...(folded.get(event.project_id) ?? []), event]);
          for (const group of folded.values()) marks.push(group.length === 1 ? group[0] : {...group[group.length - 1], kind: 'records', label: recordCounts(group), group});
          const ordered = picked ? [...marks.filter(event => belongsTo(event, picked)), ...marks.filter(event => !belongsTo(event, picked))] : marks;
          // The date selects the day, and an item picks its project.
          return <div key={day} className="calendar-day" data-selected={day === selectedDay} data-today={day === dayKey(today)}
            data-weekend={index % 7 === 0 ? 'sunday' : index % 7 === 6 ? 'saturday' : undefined}>
            <button type="button" className="calendar-date" aria-pressed={day === selectedDay}
              onClick={() => setSelectedDay(day)} aria-label={`${Number(day.slice(8))}일, 작업 ${items.length}건`}>
              <span>{Number(day.slice(8))}</span>
            </button>
            {(day === expandedDay ? ordered : ordered.slice(0, 4)).map((event, order) => <button key={order} type="button" className="calendar-chip"
              data-kind={event.kind} aria-describedby={peek?.event === event ? 'calendar-peek' : undefined}
              data-related={picked ? belongsTo(event, picked) : undefined} aria-pressed={belongsTo(event, picked)}
              onMouseEnter={hover => showPeek(event, hover.currentTarget)} onMouseLeave={() => setPeek(null)}
              onFocus={focus => showPeek(event, focus.currentTarget)} onBlur={() => setPeek(null)}
              onClick={() => { if (event.own) { setPeek(null); setSelectedDay(event.day); setEditing(event); } else togglePick(event.project_id); }}>
              {stepOf.has(event) && <i className="calendar-chip-step">{stepOf.get(event)}</i>}
              <b>{event.group ? '기록 ' + event.group.length : calendarKinds[event.kind] ?? '작업'}</b><span>{event.kind === 'due' ? event.project : event.group ? event.team : (event.time && event.own ? event.time + ' ' : '') + event.team + (event.projects && event.projects.length > 1 ? ` 외 ${event.projects.length - 1}` : '') + ' · ' + event.label}</span>
            </button>)}
            {ordered.length > 4 && <button type="button" className="calendar-more" aria-expanded={day === expandedDay}
              onClick={() => {setExpandedDay(day === expandedDay ? '' : day); setSelectedDay(day);}}>
              {day === expandedDay ? '접기' : `+${ordered.length - 4}개 더 보기`}
            </button>}
            {items.length > 0 && <span className="calendar-count" aria-hidden="true">{items.length}</span>}
          </div>;
        })())}
      </div>
      <div className="calendar-panels">
      <div className="calendar-detail" aria-live="polite">
        <h3>{selectedMonth}월 {selectedDate}일</h3>
        {events === null ? <p>불러오는 중…</p> : selected.length === 0 ? <p>이 날 기록된 작업이 없습니다.</p>
          : <ul>{selected.map((event, index) => <li key={index} data-related={picked ? belongsTo(event, picked) : undefined}>
            <span className="calendar-kind" data-kind={event.kind} title={calendarKindHelp[calendarGroup(event.kind)]}>{calendarKinds[event.kind] ?? '작업'}</span>
            <div>
              <strong>{event.team} · {event.label}</strong>
              <span>{event.time && event.time + ' · '}{event.room && event.room + ' · '}{(event.project_ids ?? [event.project_id]).map((id, order) => <button key={id} type="button" onClick={() => openProject(id)}>{event.projects?.[order] ?? event.project}</button>)}
                {stageOf(event.project_id) && <em className="calendar-stage" data-stage={stageOf(event.project_id)}>{stages[stageOf(event.project_id)!]}</em>}</span>
              {event.note && <span className="calendar-note">{event.note}</span>}
            </div>
            {event.own ? <button type="button" className="calendar-item-edit" onClick={() => setEditing(event)}>편집</button>
              : event.key && <button type="button" className="calendar-item-edit" title="달력에서만 숨깁니다. 프로젝트의 기록에는 남습니다." onClick={() => void hide(event)}>숨기기</button>}
          </li>)}</ul>}
        <button type="button" className="calendar-add-day" onClick={() => setEditing({day: selectedDay, project_id: picked || undefined})}>+ 이 날에 일정 추가</button>
        {hidden.length > 0 && <div className="calendar-hidden">
          <button type="button" aria-expanded={showHidden} onClick={() => setShowHidden(open => !open)}>숨긴 일정 {hidden.length}건 {showHidden ? '접기' : '보기'}</button>
          {showHidden && <ul>{hidden.map(event => <li key={event.key}>
            <span>{Number(event.day.slice(5, 7))}/{Number(event.day.slice(8))} · {calendarKinds[event.kind] ?? '작업'} · {event.team} · {event.label}</span>
            <button type="button" className="calendar-item-edit" onClick={() => void hide(event, true)}>다시 보이기</button>
          </li>)}</ul>}
        </div>}
      </div>
      <div className="calendar-detail calendar-schedule">
        <h3>{month.getMonth() + 1}월 프로젝트 현황</h3>
        {schedule.length === 0 ? <p>이 달에 작업이나 마감일이 있는 프로젝트가 없습니다.</p>
          : <ul>{schedule.map(project => {
            const stage = project.progress_stage ?? project.stage;
            const left = project.due_date ? daysLeft(project.due_date) : undefined;
            return <li key={project.id} data-picked={project.id === picked}>
              <div>
                <strong><button type="button" onClick={() => openProject(project.id)}>{project.name}</button></strong>
                {/* the same pick as pressing one of its items, here too where the calendar shows no items (phones) */}
                <button type="button" className="calendar-pick" aria-pressed={project.id === picked} onClick={() => togglePick(project.id)}>
                  {project.id === picked ? '선택 해제' : '일정 보기'}</button>
                <span>
                  <em className="calendar-stage" data-stage={stage}>{stages[stage]}</em>
                  {(project.interview_round ?? 1) > 1 && <> {project.interview_round}차 ·</>}
                  {project.due_date
                    ? <span className="calendar-due" data-urgent={stage !== 'completed' && left !== undefined && left <= 3}>
                      {' '}마감 {Number(project.due_date.slice(5, 7))}/{Number(project.due_date.slice(8))}
                      {stage !== 'completed' && left !== undefined && (left < 0 ? ` · ${-left}일 지남` : left === 0 ? ' · 오늘' : ` · D-${left}`)}
                    </span>
                    : ' 마감일 없음'}
                </span>
                {project.next_action && <span>다음 할 일 · {project.next_action}</span>}
              </div>
            </li>;
          })}</ul>}
      </div>
      </div>
    </div>
    {/* The picked project, in a bar over the bottom of the screen: it pushes nothing, so the calendar stays put. */}
    {picked && <div className="calendar-picked" role="status">
      <span className="calendar-picked-label">고른 프로젝트</span>
      <p><strong title={pickedName}>{pickedName}</strong>{pickedTeam && <span>{pickedTeam}</span>}</p>
      <small>{month.getMonth() + 1}월 일정 <b>{pickedItems.length}</b>건 · 날짜 순서대로 번호</small>
      <div className="calendar-picked-actions">
        <button type="button" onClick={() => setPicked('')}>선택 해제</button>
        <button type="button" className="primary" onClick={() => openProject(picked)}>프로젝트 열기</button>
      </div>
    </div>}
  </section>;
}

const decisionTime = (at: number) => new Date(at * 1000).toLocaleString('ko-KR', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'});
const decisionChoices = [['go', '진행', '다음 단계가 실행됩니다.'], ['hold', '보류', '지금은 멈추고, 확인한 뒤 다시 정합니다.'],
  ['drop', '제외', '이 과제는 하지 않습니다.']] as const;

// A value such as "1시간", "12분" or "30건" as a number that two values of one indicator can be compared by.
// Times become minutes; anything else compares only when both carry the same unit.
function measured(text: string): {amount: number; unit: string} | undefined {
  const found = text.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([^\d\s]*)/);
  if (!found) return;
  const amount = Number(found[1]), unit = found[2];
  const minutes: Record<string, number> = {일: 480, 시간: 60, 분: 1, 초: 1 / 60};
  return unit in minutes ? {amount: amount * minutes[unit], unit: '시간'} : {amount, unit};
}
// How far "적용 후" moved from "적용 전", in words, when both are numbers of the same kind.
function indicatorChange(item: Indicator) {
  const before = measured(item.before), after = measured(item.after);
  if (!before || !after || before.unit !== after.unit || !before.amount) return '';
  const change = Math.round((after.amount - before.amount) / before.amount * 100);
  return change === 0 ? '변화 없음' : `${Math.abs(change)}% ${change < 0 ? '줄어듦' : '늘어남'}`;
}

// The effect of a project, read first and edited second: each indicator is a line of text with its three values side by
// side, and the one thing a person fills here, "적용 후", is the only box. The plan's own values open for editing on request.
function ProjectEffectFields({draft, setDraft}: {draft: Draft; setDraft: (draft: Draft) => void}) {
  const items = draft.indicators ?? [];
  const done = items.filter(item => item.after.trim()).length;
  const [editingRow, setEditingRow] = useState(-1);
  return <section className="project-editor-part project-effect-part" aria-labelledby="project-editor-effect">
    <h3 id="project-editor-effect">적용 효과{items.length > 0 && <small data-done={done === items.length}>측정 {done} / {items.length}</small>}</h3>
    <p className="project-effect-help">기획서의 '효과 지표'가 여기로 넘어옵니다. 결과를 쓰기 시작한 뒤 실제 값을 '적용 후'에 적으면 전후를 비교할 수 있습니다.</p>
    {items.length === 0 && <p className="project-effect-empty">아직 지표가 없습니다. 기획서를 실행하면 자동으로 채워집니다.</p>}
    {items.length > 0 && <ul className="indicator-list">
      {items.map((item, index) => {
        const change = (field: keyof Indicator, value: string) => setDraft({...draft,
          indicators: items.map((other, at) => at === index ? {...other, [field]: value} : other)});
        const moved = indicatorChange(item);
        const open = editingRow === index;
        return <li key={index}>
          <div className="indicator-title">
            {open ? <label>지표<input autoFocus required maxLength={80} placeholder="예: 건당 처리 시간" value={item.name} onChange={e => change('name', e.target.value)} /></label>
              : <strong>{item.name || '이름 없는 지표'}</strong>}
            <span className="indicator-state" data-measured={Boolean(item.after.trim())}>{item.after.trim() ? (moved || '측정됨') : '측정 전'}</span>
            <div className="indicator-tools">
              <button type="button" aria-expanded={open} onClick={() => setEditingRow(open ? -1 : index)}>{open ? '완료' : '수정'}</button>
              <button type="button" aria-label={(item.name || '지표') + ' 삭제'} onClick={() => {
              setEditingRow(-1);
              setDraft({...draft, indicators: items.filter((_, at) => at !== index)});
              }}>삭제</button>
            </div>
          </div>
          <div className="indicator-strip">
            {open ? <label>적용 전<input maxLength={160} placeholder="예: 1시간" value={item.before} onChange={e => change('before', e.target.value)} /></label>
              : <div><small>적용 전</small><span data-empty={!item.before}>{item.before || '–'}</span></div>}
            {open ? <label>목표<input maxLength={160} placeholder="예: 10분" value={item.target} onChange={e => change('target', e.target.value)} /></label>
              : <div><small>목표</small><span data-empty={!item.target}>{item.target || '–'}</span></div>}
            <label className="indicator-after">적용 후<input maxLength={160} placeholder="실제 값" value={item.after} onChange={e => change('after', e.target.value)} /></label>
          </div>
          {open ? <div className="indicator-how">
            <label>재는 방법<input maxLength={160} placeholder="예: 대장의 기록 시각으로 계산" value={item.method} onChange={e => change('method', e.target.value)} /></label>
            <label>재는 시점<input maxLength={160} placeholder="예: 도입 4주 뒤" value={item.when} onChange={e => change('when', e.target.value)} /></label>
          </div> : (item.method || item.when) && <p className="indicator-note">
            {item.method && <span><b>재는 방법</b>{item.method}</span>}{item.when && <span><b>재는 시점</b>{item.when}</span>}</p>}
        </li>;
      })}
    </ul>}
    <button type="button" className="indicator-add" disabled={items.length >= 12}
      onClick={() => {
        setEditingRow(items.length);
        setDraft({...draft, indicators: [...items, {name: '', before: '', target: '', method: '', when: '', after: ''}]});
      }}>＋ 지표 추가</button>
    <label>메모<input maxLength={1000} placeholder="예: 11월부터 운영관리팀 3명이 사용" value={draft.effect_note ?? ''}
      onChange={e => setDraft({...draft, effect_note: e.target.value})} /></label>
  </section>;
}

// The "현장 적용" screen, read left to right like the decision screen: the result in use and the link people write to,
// what they found with what was changed, then the indicators and the closing. A person closes it; nothing closes itself.
function RolloutSheet({name, view, busy, problem, act, close}: {name: string; view: RolloutView; busy: boolean; problem: string;
  act: (path: string, method: string, body?: unknown) => Promise<boolean>; close: () => void}) {
  const [started, setStarted] = useState(view.started);
  const [users, setUsers] = useState(view.users);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState({kind: 'note' as Feedback['kind'], body: ''});
  const [fixing, setFixing] = useState<{id: number; text: string}>();
  const [marks, setMarks] = useState(view.indicators);
  // What the server saved is what is compared against, so a saved list is never shown as still unsaved.
  useEffect(() => {setMarks(view.indicators);}, [view.indicators]);
  const [choice, setChoice] = useState<'solved' | 'more' | 'stopped' | ''>('');
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const link = view.token ? shareOrigin + location.pathname + '?feedback=' + view.token : '';
  const marksChanged = JSON.stringify(marks) !== JSON.stringify(view.indicators);
  const mark = (index: number, change: Partial<Indicator>) => setMarks(marks.map((item, at) => at === index ? {...item, ...change} : item));
  const met = marks.filter(item => item.met).length;
  return <>
    <div className="prototype-dialog-heading">
      <h2 id="rollout-title">현장 적용</h2>
      <button type="button" onClick={close}>닫기</button>
    </div>
    <p className="selection-name">{name}</p>
    {problem && <p className="error" role="alert">{problem}</p>}
    <div className="selection-columns rollout-columns">
      <section aria-labelledby="rollout-use">
        <h3 id="rollout-use"><i aria-hidden="true">1</i>사용<small>언제부터 누가 쓰는지</small></h3>
        <div className="rollout-fields">
          <label>쓰기 시작한 날짜<input type="date" value={started} disabled={busy} onChange={event => setStarted(event.target.value)} /></label>
          <label>쓰는 사람<input maxLength={240} placeholder="예: 운영관리팀 3명" value={users} disabled={busy} onChange={event => setUsers(event.target.value)} /></label>
          <div className="selection-save"><button type="button" disabled={busy || (started === view.started && users === view.users)}
            onClick={() => void act('', 'PUT', {started, users})}>저장</button></div>
        </div>
        <h4>의견 받는 링크</h4>
        <p className="rollout-help">써 본 사람에게 이 링크를 보내면 로그인 없이 의견을 적을 수 있습니다. 링크로는 프로젝트 이름만 보입니다.</p>
        {link ? <div className="rollout-link"><input readOnly aria-label="의견 받는 링크" value={link} onFocus={event => event.currentTarget.select()} />
          <button type="button" onClick={() => {
            void navigator.clipboard?.writeText(link).then(() => setCopied(true), () => setCopied(false));
          }}>{copied ? '복사됨' : '복사'}</button></div>
          : <button type="button" disabled={busy} onClick={() => void act('/link', 'POST')}>의견 링크 만들기</button>}
      </section>
      <section aria-labelledby="rollout-found">
        <h3 id="rollout-found"><i aria-hidden="true">2</i>의견과 고친 내용<small>{view.feedback.length}건 · 고친 것 {view.feedback.filter(item => item.fix).length}건</small></h3>
        {view.feedback.length ? <ul className="rollout-feedback">{view.feedback.map(item => <li key={item.id} data-fixed={Boolean(item.fix)}>
          <p className="rollout-who"><b data-kind={item.kind}>{feedbackKinds[item.kind]}</b><span>{item.author || '담당자'} · {decisionTime(item.at)}</span></p>
          <p className="rollout-body">{item.body}</p>
          {fixing?.id === item.id ? <div className="rollout-fix-edit">
            <textarea rows={2} maxLength={2000} autoFocus aria-label="고친 내용" value={fixing.text} disabled={busy}
              placeholder="예: 버튼을 한 번만 눌리게 고침" onChange={event => setFixing({id: item.id, text: event.target.value})} />
            <div className="selection-save"><button type="button" disabled={busy} onClick={() => setFixing(undefined)}>취소</button>
              <button type="button" className="primary" disabled={busy}
                onClick={() => void act('/feedback/' + item.id, 'PUT', {fix: fixing.text.trim()}).then(done => {if (done) setFixing(undefined);})}>저장</button></div>
          </div> : item.fix ? <p className="rollout-fix"><b>고친 내용</b>{item.fix}
            <button type="button" onClick={() => setFixing({id: item.id, text: item.fix})}>수정</button></p>
            : <button type="button" className="rollout-fix-add" onClick={() => setFixing({id: item.id, text: ''})}>고친 내용 적기</button>}
        </li>)}</ul> : <p className="selection-empty">아직 들어온 의견이 없습니다. 왼쪽의 링크를 써 본 사람에게 보내 주세요.</p>}
        <h4>직접 적기</h4>
        <div className="rollout-note">
          <select aria-label="의견 종류" value={note.kind} disabled={busy} onChange={event => setNote({...note, kind: event.target.value as Feedback['kind']})}>
            {Object.entries(feedbackKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          <input aria-label="의견 내용" maxLength={2000} placeholder="전화나 회의에서 들은 의견" value={note.body} disabled={busy}
            onChange={event => setNote({...note, body: event.target.value})} />
          <button type="button" disabled={busy || !note.body.trim()}
            onClick={() => void act('/feedback', 'POST', {kind: note.kind, body: note.body.trim()}).then(done => {if (done) setNote({kind: 'note', body: ''});})}>추가</button>
        </div>
      </section>
      <section aria-labelledby="rollout-end">
        <h3 id="rollout-end"><i aria-hidden="true">3</i>효과와 닫기<small>사람이 닫습니다</small></h3>
        {marks.length ? <>
          <ul className="rollout-marks">{marks.map((item, index) => <li key={index} data-met={Boolean(item.met)}>
            <strong>{item.name}</strong>
            <p><span><small>적용 전</small>{item.before || '–'}</span><span><small>목표</small>{item.target || '–'}</span></p>
            <div><label>적용 후<input maxLength={160} placeholder="실제 값" value={item.after} disabled={busy} onChange={event => mark(index, {after: event.target.value})} /></label>
              <label className="rollout-met"><input type="checkbox" checked={Boolean(item.met)} disabled={busy} onChange={event => mark(index, {met: event.target.checked})} />목표 달성</label></div>
          </li>)}</ul>
          <div className="selection-save"><span className="rollout-count">달성 {met} / {marks.length}</span>
            <button type="button" disabled={busy || !marksChanged} onClick={() => void act('/indicators', 'PUT', marks)}>지표 저장</button></div>
        </> : <p className="selection-empty">지표가 없습니다. 기획서를 실행하면 '효과 지표'가 여기로 넘어옵니다.</p>}
        <h4>닫기</h4>
        {view.closure && <div className="selection-standing" data-choice={view.closure.choice === 'solved' ? 'go' : ''}>
          <p><small>지금 상태</small><b>{closureWords[view.closure.choice]}</b></p>
          <button type="button" disabled={busy} onClick={() => void act('/close', 'DELETE')}>다시 열기</button>
        </div>}
        <div className="selection-choices" role="group" aria-label="어떻게 닫을지">
          {([['solved', '해결됨', '문제가 해결되어 프로젝트를 끝냅니다.'], ['more', '더 고쳐야 함', '쓰고 있지만 아직 고칠 것이 남았습니다.'],
            ['stopped', '중단', '더 진행하지 않습니다.']] as const).map(([id, label, hint]) => <button key={id} type="button" data-choice={id === 'solved' ? 'go' : id === 'more' ? 'hold' : 'drop'}
            aria-pressed={choice === id} disabled={busy} onClick={() => {setChoice(id); setMissing(false);}}><b>{label}</b><span>{hint}</span></button>)}
        </div>
        <label className="selection-reason"><span>이유<small>{choice && choice !== 'solved' ? '꼭 적어 주세요' : '적지 않아도 됩니다'}</small></span>
          <textarea rows={2} maxLength={300} value={reason} disabled={busy} aria-invalid={missing}
            onChange={event => {setReason(event.target.value); setMissing(false);}} /></label>
        {missing && <p className="error" role="alert">해결됨이 아닌 경우에는 이유를 적어 주세요.</p>}
        <div className="selection-save"><button type="button" className="primary" disabled={busy || !choice || marksChanged}
          title={marksChanged ? '지표를 먼저 저장하세요.' : undefined} onClick={() => {
            if (choice !== 'solved' && !reason.trim()) return setMissing(true);
            void act('/close', 'POST', {choice, reason: reason.trim()}).then(done => {if (done) {setChoice(''); setReason('');}});
          }}>{busy ? '저장 중…' : '닫기 저장'}</button></div>
        {view.history.length > 0 && <><h4>기록</h4>
          <ol className="selection-history">{view.history.map((entry, index) => <li key={index} data-choice={entry.choice === 'solved' ? 'go' : entry.choice === 'more' ? 'hold' : ''}>
            <p><b>{closureWords[entry.choice]}</b><span>{decisionTime(entry.at)}{entry.by && ' · ' + entry.by}</span></p>
            {entry.reason && <p>{entry.reason}</p>}</li>)}</ol></>}
      </section>
    </div>
  </>;
}

// The page behind the link sent to people who use a result: the project's name and one short form. No login.
function FeedbackPage({token}: {token: string}) {
  const [page, setPage] = useState<{project: string; started: string; closed: boolean}>();
  const [state, setState] = useState<'loading' | 'missing' | 'ready' | 'sending' | 'sent'>('loading');
  const [draft, setDraft] = useState({author: '', kind: 'problem' as Feedback['kind'], body: ''});
  const [failure, setFailure] = useState('');
  useEffect(() => {
    api<{project: string; started: string; closed: boolean}>('/rollout-feedback/' + token)
      .then(loaded => {setPage(loaded); setState('ready');}).catch(() => setState('missing'));
  }, [token]);
  if (state === 'loading') return <main className="feedback-page"><p role="status">불러오는 중…</p></main>;
  if (state === 'missing' || !page) return <main className="feedback-page"><h1>링크를 찾을 수 없습니다</h1><p>주소를 다시 확인하거나 링크를 보낸 담당자에게 문의해 주세요.</p></main>;
  if (state === 'sent') return <main className="feedback-page"><h1>의견이 전달됐습니다</h1><p>적어 주신 내용은 담당자가 확인합니다. 고맙습니다.</p>
    <button type="button" onClick={() => {setDraft({...draft, body: ''}); setState('ready');}}>의견 하나 더 적기</button></main>;
  return <main className="feedback-page">
    <p className="feedback-eyebrow">써 보신 의견을 들려주세요</p>
    <h1>{page.project}</h1>
    {page.started && <p>{page.started}부터 사용 중입니다.</p>}
    <form onSubmit={event => {
      event.preventDefault();
      setState('sending');
      setFailure('');
      api('/rollout-feedback/' + token, 'POST', {author: draft.author.trim(), kind: draft.kind, body: draft.body.trim()})
        .then(() => setState('sent'), error => {setFailure(error instanceof Error ? error.message : '보내지 못했습니다. 잠시 뒤 다시 시도해 주세요.'); setState('ready');});
    }}>
      <fieldset><legend>어떤 내용인가요?</legend>
        <div className="feedback-kinds">{Object.entries(feedbackKinds).map(([value, label]) => <label key={value}>
          <input type="radio" name="kind" value={value} checked={draft.kind === value} onChange={() => setDraft({...draft, kind: value as Feedback['kind']})} />{label}</label>)}</div>
      </fieldset>
      <label>내용<textarea required rows={5} maxLength={2000} value={draft.body} placeholder="예: 저장 버튼을 누르면 같은 내용이 두 번 들어갑니다."
        onChange={event => setDraft({...draft, body: event.target.value})} /></label>
      <label>이름 또는 소속 <small>적지 않아도 됩니다</small><input maxLength={60} value={draft.author} onChange={event => setDraft({...draft, author: event.target.value})} /></label>
      {failure && <p className="error" role="alert">{failure}</p>}
      <button className="primary" disabled={state === 'sending' || !draft.body.trim()}>{state === 'sending' ? '보내는 중…' : '의견 보내기'}</button>
    </form>
  </main>;
}

// "판단 기준" beside every 설문 뒤 · 인터뷰 뒤 score. Resting the pointer or the keyboard on it shows the criteria in short;
// pressing it opens the 과제 menu's whole "판단 기준" page in a window. `stage` marks the judgment the place is about;
// `scores`, where the place is about one project, puts that project's two scores and their total at the top.
function CriteriaHint({stage, scores}: {stage?: 'survey' | 'interview'; scores?: {survey?: Judgment | null; interview?: Judgment | null}}) {
  const before = scores?.survey, after = scores?.interview;
  const button = useRef<HTMLButtonElement>(null), card = useRef<HTMLDivElement>(null), dialog = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(false), [full, setFull] = useState(false);
  const id = useId(), timer = useRef(0);
  const show = (wait: number) => {window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setShown(true), wait);};
  const hide = () => {window.clearTimeout(timer.current); setShown(false);};
  // The card is a popover so it comes up over any window it is in. It opens under the button, over it when there is
  // no room below, and beside it when there is room for neither, so it never covers the button itself.
  useLayoutEffect(() => {
    const node = card.current, from = button.current;
    if (!node || !from) return;
    if (!shown) {if (node.matches(':popover-open')) node.hidePopover(); return;}
    node.showPopover();
    const at = from.getBoundingClientRect(), wide = node.offsetWidth, tall = node.offsetHeight, gap = 8;
    const width = document.documentElement.clientWidth, height = document.documentElement.clientHeight;
    const clampX = (x: number) => Math.max(gap, Math.min(width - wide - gap, x)), clampY = (y: number) => Math.max(gap, Math.min(height - tall - gap, y));
    let left = clampX(at.left), top = at.bottom + gap;
    if (top + tall > height - gap) {
      if (at.top - gap - tall >= gap) top = at.top - gap - tall;
      else {left = at.left - gap - wide >= gap ? at.left - gap - wide : clampX(at.right + gap); top = clampY(at.top + at.height / 2 - tall / 2);}
    }
    node.style.left = left + 'px';
    node.style.top = top + 'px';
  }, [shown]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return <>
    <button ref={button} type="button" className="criteria-hint" aria-haspopup="dialog" aria-describedby={id}
      onMouseEnter={() => show(200)} onMouseLeave={hide} onBlur={hide}
      onFocus={event => {if (event.currentTarget.matches(':focus-visible')) show(0);}}
      onKeyDown={event => {if (event.key === 'Escape' && shown) {event.preventDefault(); event.stopPropagation(); hide();}}}
      onClick={() => {hide(); setFull(true); dialog.current?.showModal();}}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.4" /><path d="M8 7.3v3.9M8 4.8v.2" /></svg>판단 기준</button>
    <div ref={card} id={id} role="tooltip" popover="manual" className="criteria-hint-card">
      <strong>설문 뒤 · 인터뷰 뒤에 무엇으로 판단하나</strong>
      {scores && <div className="criteria-hint-scores"><small>이 과제의 점수</small>
        <div>{([['survey', '1차', '설문 뒤', before, 15, '설문 응답 대기'], ['interview', '2차', '인터뷰 뒤', after, 20, '인터뷰 분석 대기']] as const).map(([id, step, name, rating, full, waiting]) =>
          <span key={id} data-stage={id}><i>{step}</i>{name}{rating ? <b>{judgmentSum(rating)}<small> / {full}점</small></b> : <b><small>{waiting}</small></b>}</span>)}
          <span data-stage="sum"><i>합산</i>1차 + 2차<b>{(before ? judgmentSum(before) : 0) + (after ? judgmentSum(after) : 0)}<small> / 35점{after ? '' : ' · 1차만'}</small></b></span></div>
      </div>}
      <ul className="criteria-hint-stages">
        <li data-stage="survey" data-on={stage === 'survey'}><b><i>1차</i>설문 뒤 · 15점 만점</b><span>사전 설문 응답만 보고, 어느 요청부터 인터뷰할지 정합니다.</span></li>
        <li data-stage="interview" data-on={stage === 'interview'}><b><i>2차</i>인터뷰 뒤 · 20점 만점</b><span>설문과 인터뷰 분석을 함께 보고, 진행할지와 순서를 정합니다.</span></li>
      </ul>
      <ul className="criteria-hint-axes">{judgmentAxes.map(axis => {
        const word = (rating: Judgment | null | undefined, step: string) => rating ? `${step} ${rating[axis.name] ? rating[axis.name] + '점' : '확인 필요'}` : '';
        const said = [axis.name === 'feasible' ? '' : word(before, '1차'), word(after, '2차')].filter(Boolean).join(' · ');
        return <li key={axis.name}><b>{axis.title}<small>{axis.name === 'feasible' ? '2차만' : '1차·2차'}</small>{said && <em>{said}</em>}</b><span>{axis.meaning}</span></li>;
      })}</ul>
      <p>기준마다 5점이고, 판단할 내용이 없으면 '확인 필요'로 두어 합계에 넣지 않습니다. 누르면 판단 기준 전체를 봅니다.</p>
    </div>
    <dialog ref={dialog} className="prototype-dialog criteria-dialog" aria-label="판단 기준" onClose={() => setFull(false)}>
      <div className="prototype-dialog-heading"><h2>판단 기준</h2><button type="button" onClick={() => dialog.current?.close()}>닫기</button></div>
      {full && <JudgmentCriteria />}
    </dialog>
  </>;
}

// How a project was judged, for the decision: the two judgments side by side, each out of its own total (설문 뒤 15,
// 인터뷰 뒤 20), and under the one picked its criteria with the reason for each on a click. Then what the plain rules noticed.
// The latest judgment is picked first. The two are never added up here, as they are made from different material.
function JudgmentBasis({survey, interview, rules}: {survey?: Judgment | null; interview?: Judgment | null; rules?: SelectionView['rules']}) {
  const stages = [
    {id: 'survey', label: '1차 판단 · 설문 뒤', rating: survey, full: 15, waiting: '설문 응답 대기', axes: judgmentAxes.filter(axis => axis.name !== 'feasible'),
      none: '아직 설문 응답이 없어 1차 판단 점수가 없습니다.'},
    {id: 'interview', label: '2차 판단 · 인터뷰 뒤', rating: interview, full: 20, waiting: '인터뷰 분석 대기', axes: judgmentAxes,
      none: '아직 인터뷰 분석 결과가 없어 2차 판단 점수가 없습니다.'}] as const;
  // The two together: 1차 + 2차, out of 35, as the board's '합산' adds them. Picked, it shows each criterion's two scores side by side.
  const total = (survey ? judgmentSum(survey) : 0) + (interview ? judgmentSum(interview) : 0);
  const [picked, setPicked] = useState<'survey' | 'interview' | 'sum'>(survey && interview ? 'sum' : interview ? 'interview' : 'survey');
  const stage = stages.find(item => item.id === picked), rating = stage?.rating;
  const part = (value: number | undefined) => value === undefined ? '–' : value ? String(value) : '?';
  return <div className="rating-basis judgment-basis" data-picked={picked}>
    <div className="judgment-stages" role="group" aria-label="볼 판단 고르기">
      {stages.map(item => <button key={item.id} type="button" data-stage={item.id} aria-pressed={picked === item.id} onClick={() => setPicked(item.id)}>
        <span>{item.label}</span>
        {item.rating ? <b>{judgmentSum(item.rating)}<small>/ {item.full}점</small></b> : <em>{item.waiting}</em>}
      </button>)}
      <button type="button" data-stage="sum" aria-pressed={picked === 'sum'} disabled={!survey && !interview} onClick={() => setPicked('sum')}>
        <span>합산 · 1차 + 2차</span>
        {survey || interview ? <b>{total}<small>/ 35점{interview ? '' : ' · 1차만'}</small></b> : <em>평가 전</em>}
      </button>
    </div>
    {picked === 'sum' ? <ul className="selection-scores">{judgmentAxes.map(axis => {
      const first = axis.name === 'feasible' || !survey ? undefined : survey[axis.name] ?? 0, second = interview ? interview[axis.name] ?? 0 : undefined;
      const full = (first === undefined ? 0 : 5) + (second === undefined ? 0 : 5);
      return <li key={axis.name}><details>
        <summary><span>{axis.title}</span>
          <span className="judgment-parts">1차 {part(first)} + 2차 {part(second)}</span>
          <em>{(first ?? 0) + (second ?? 0)}<small>/{full || 5}</small></em></summary>
        <p>{[survey && axis.name !== 'feasible' ? '1차 · ' + (survey.reasons?.[axis.name] || '이유가 따로 기록되지 않았습니다.') : '',
          interview ? '2차 · ' + (interview.reasons?.[axis.name] || '이유가 따로 기록되지 않았습니다.') : ''].filter(Boolean).join('\n')}</p>
      </details></li>;
    })}</ul>
    : rating ? <ul className="selection-scores">{stage!.axes.map(axis => {
      const score = rating[axis.name] ?? 0;
      return <li key={axis.name}><details>
        <summary><span>{axis.title}<HandSet rating={rating} axis={axis.name} /></span>
          <span className="rating-dots" aria-hidden="true">{[1, 2, 3, 4, 5].map(step => <i key={step} data-on={step <= score} />)}</span>
          <em data-unknown={!score}>{score ? score + '점' : '확인 필요'}</em></summary>
        <p>{rating.reasons?.[axis.name] || (score ? '이유가 따로 기록되지 않았습니다.' : '이 점수를 매길 내용을 찾지 못했습니다.')}</p>
      </details></li>;
    })}</ul> : <p className="selection-empty">{stage!.none}</p>}
    <div className="judgment-criteria-row">
      {picked === 'survey' && rating ? <p className="judgment-note">할 수 있는가는 인터뷰 뒤 2차 판단에서 봅니다.</p>
        : picked === 'sum' ? <p className="judgment-note">기준마다 1차 + 2차입니다. ?는 확인 필요(0점), –는 매기지 않은 것입니다.</p> : <span />}
      <CriteriaHint stage={picked === 'sum' ? undefined : picked} scores={{survey, interview}} /></div>
    {rules && rules.length > 0 && <>
      <h4>규칙이 알려주는 것</h4>
      <ul className="selection-rules">{rules.map((rule, index) => <li key={index} data-tone={rule.tone}>
        <b>{rule.tag}</b><p>{rule.text}<small>규칙: {rule.rule}</small></p></li>)}</ul>
    </>}
  </div>;
}

// The one screen a decision is made on, read left to right: what the analysis found, how it was scored and what plain
// rules noticed, then the decision itself with its record. A person decides; nothing here decides for them.
function SelectionSheet({name, view, survey, interview, busy, problem, canRun, decide, close}: {
  name: string; view: SelectionView; survey?: Judgment | null; interview?: Judgment | null; busy: boolean; problem: string; canRun: boolean;
  decide: (choice: 'go' | 'hold' | 'drop' | '', reason: string, thenRun?: boolean) => Promise<void>; close: () => void}) {
  const rating = view.assessment;
  const [choice, setChoice] = useState<'go' | 'hold' | 'drop' | ''>('');
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const save = (thenRun: boolean) => {
    if (!choice) return;
    if (choice !== 'go' && !reason.trim()) {
      setMissing(true);
      return;
    }
    void decide(choice, reason.trim(), thenRun).then(() => {setChoice(''); setReason(''); setMissing(false);});
  };
  return <>
    <div className="prototype-dialog-heading">
      <h2 id="selection-title">과제 선정</h2>
      <button type="button" onClick={close}>닫기</button>
    </div>
    <p className="selection-name">{name}</p>
    <div className="selection-columns">
      <section aria-labelledby="selection-data">
        <h3 id="selection-data"><i aria-hidden="true">1</i>자료<small>인터뷰 분석이 읽은 내용</small></h3>
        {view.excerpt.length ? <ul className="selection-excerpt">{view.excerpt.map((part, index) => <li key={index}>{part}</li>)}</ul>
          : <p className="selection-empty">분석에서 보여줄 내용을 찾지 못했습니다.</p>}
        {rating && <dl className="selection-facts">
          <div><dt>요청 유형</dt><dd>{rating.themes.length ? rating.themes.map(theme => <span key={theme}>{theme}</span>) : '없음'}</dd></div>
        </dl>}
      </section>
      <section aria-labelledby="selection-logic">
        <h3 id="selection-logic"><i aria-hidden="true">2</i>판단 근거<small>점수와 규칙</small></h3>
        <JudgmentBasis key={interview ? 'interview' : 'survey'} survey={survey} interview={interview} rules={view.rules} />
      </section>
      <section aria-labelledby="selection-action">
        <h3 id="selection-action"><i aria-hidden="true">3</i>결정<small>사람이 정합니다</small></h3>
        {view.current && <div className="selection-standing" data-choice={view.current.choice}>
          <p><small>지금 결정</small><b>{decisionWords[view.current.choice]}</b></p>
          <button type="button" disabled={busy} onClick={() => void decide('', '')}>결정 되돌리기</button>
        </div>}
        <div className="selection-choices" role="group" aria-label={view.current ? '결정 바꾸기' : '결정 고르기'}>
          {decisionChoices.map(([id, label, hint]) => <button key={id} type="button" data-choice={id} aria-pressed={choice === id}
            disabled={busy} onClick={() => {setChoice(id); setMissing(false);}}><b>{label}</b><span>{hint}</span></button>)}
        </div>
        <label className="selection-reason"><span>이유<small>{choice && choice !== 'go' ? '보류·제외는 꼭 적어 주세요' : '적지 않아도 됩니다'}</small></span>
          <textarea rows={3} maxLength={300} value={reason} disabled={busy} aria-invalid={missing}
            placeholder="예: 대기 구간을 담당자에게 확인한 뒤 다시 결정" onChange={event => {setReason(event.target.value); setMissing(false);}} /></label>
        {missing && <p className="error" role="alert">보류나 제외로 정할 때는 이유를 적어 주세요.</p>}
        {problem && <p className="error" role="alert">{problem}</p>}
        <div className="selection-save">
          <button type="button" className={choice === 'go' && canRun ? undefined : 'primary'} disabled={busy || !choice} onClick={() => save(false)}>
            {busy ? '저장 중…' : '결정 저장'}</button>
          {choice === 'go' && canRun && <button type="button" className="primary" disabled={busy} onClick={() => save(true)}>결정하고 계속 실행</button>}
        </div>
        <h4>결정 기록</h4>
        {view.history.length ? <ol className="selection-history">{view.history.map((entry, index) => <li key={index} data-choice={entry.choice}>
          <p><b>{decisionWords[entry.choice]}</b><span>{decisionTime(entry.at)}{entry.by && ' · ' + entry.by}</span></p>
          {entry.reason && <p>{entry.reason}</p>}</li>)}</ol>
          : <p className="selection-empty">아직 결정한 적이 없습니다.</p>}
      </section>
    </div>
  </>;
}

function ResultDialog({title, children, fixedViewport = false, quiet = false}: {
  title: string; children: React.ReactNode; fixedViewport?: boolean;
  // Next to a panel's main button, the "크게 보기" button steps back to an ordinary one.
  quiet?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return <>
    <button type="button" className={quiet ? undefined : 'primary'} onClick={() => dialog.current?.showModal()}>
      {title} 크게 보기
    </button>
    <dialog ref={dialog} className="prototype-dialog" data-fixed-viewport={fixedViewport} aria-label={title}>
      <div className="prototype-dialog-heading">
        <h2>{title}</h2>
        <button type="button" onClick={() => dialog.current?.close()}>닫기</button>
      </div>
      {children}
    </dialog>
  </>;
}

// What a screen is made of, by kind, so two rounds of it can be compared part by part.
function screenParts(screen: Screen) {
  return [
    ['요약 수치', (screen.metrics ?? []).map(item => item.label)],
    ['카드', (screen.panels ?? []).map(item => item.title).concat(screen.chart ? [screen.chart.title] : [])],
    ['표의 열', screen.columns ?? []],
    ['입력 항목', (screen.fields ?? []).map(item => item.label)],
    ['버튼', (screen.actions ?? []).map(item => item.label)],
    ['보기 탭', screen.tabs ?? []],
    ['조건', screen.filters ?? []],
  ].filter(([, names]) => (names as string[]).length) as [string, string[]][];
}

// Two rounds of one screen draft: one pair of screens at a time, large, with what changed written beside them.
function PrototypeCompare({before, after, beforeLabel, afterLabel}: {before: string; after: string; beforeLabel: string; afterLabel: string}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'both' | 'before' | 'after'>('both');
  const [left, setLeft] = useState(0);
  const [right, setRight] = useState(0);
  const read = (output: string) => { try { return (JSON.parse(output) as {screens: Screen[]}).screens; } catch { return []; } };
  const old = read(before), now = read(after);
  if (!old.length || !now.length) return null;
  const oldTitles = old.map(screen => screen.title), nowTitles = now.map(screen => screen.title);
  const added = nowTitles.filter(title => !oldTitles.includes(title)), gone = oldTitles.filter(title => !nowTitles.includes(title));
  const a = old[Math.min(left, old.length - 1)], b = now[Math.min(right, now.length - 1)];
  const partsA = new Map(screenParts(a)), partsB = new Map(screenParts(b));
  const kinds = [...new Set([...partsB.keys(), ...partsA.keys()])];
  const changes = kinds.map(kind => {
    const was = partsA.get(kind) ?? [], is = partsB.get(kind) ?? [];
    return {kind, added: is.filter(name => !was.includes(name)), gone: was.filter(name => !is.includes(name)), kept: is.filter(name => was.includes(name))};
  });
  // Picking a screen on one side moves the other side to the screen in the same place, which is what is usually compared.
  const pick = (side: 'left' | 'right', position: number) => {
    if (side === 'left') { setLeft(position); if (position < now.length) setRight(position); }
    else { setRight(position); if (position < old.length) setLeft(position); }
  };
  const layoutName: Record<string, string> = {list: '목록', detail: '상세', form: '입력', dashboard: '대시보드'};
  return <>
    <button type="button" onClick={() => {setOpen(true); dialog.current?.showModal();}}>{beforeLabel}와 비교</button>
    <dialog ref={dialog} className="prototype-dialog prototype-compare" aria-label={`화면 시안 ${beforeLabel}·${afterLabel} 비교`}
      onClose={() => setOpen(false)}>
      <div className="prototype-dialog-heading">
        <h2>화면 시안 {beforeLabel}·{afterLabel} 비교</h2>
        <nav className="execution-tabs" aria-label="비교 보기">
          {([['both', '나란히'], ['before', beforeLabel + '만 크게'], ['after', afterLabel + '만 크게']] as const).map(([id, label]) =>
            <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}
        </nav>
        <button type="button" onClick={() => dialog.current?.close()}>닫기</button>
      </div>
      {open && <div className="prototype-compare-body">
        <aside aria-label="달라진 점">
          <h3>달라진 점</h3>
          <section>
            <h4>화면 구성</h4>
            <p>{beforeLabel} {old.length}개 → {afterLabel} {now.length}개</p>
            {added.length > 0 && <><h5>{afterLabel}에서 새로 생김</h5><ul data-change="added">{added.map(title => <li key={title}>{title}</li>)}</ul></>}
            {gone.length > 0 && <><h5>{beforeLabel}에만 있음</h5><ul data-change="gone">{gone.map(title => <li key={title}>{title}</li>)}</ul></>}
            {!added.length && !gone.length && <p>화면 이름은 그대로입니다.</p>}
          </section>
          <section>
            <h4>지금 보는 두 화면</h4>
            <p>{a.title} <span>({layoutName[a.layout ?? 'detail']})</span><br />→ {b.title} <span>({layoutName[b.layout ?? 'detail']})</span></p>
            {changes.map(change => <div key={change.kind}>
              <h5>{change.kind}</h5>
              {change.added.length > 0 && <ul data-change="added" aria-label={`${afterLabel}에서 새로 생긴 ${change.kind}`}>{change.added.map(name => <li key={name}>{name}</li>)}</ul>}
              {change.gone.length > 0 && <ul data-change="gone" aria-label={`${beforeLabel}에만 있는 ${change.kind}`}>{change.gone.map(name => <li key={name}>{name}</li>)}</ul>}
              {change.kept.length > 0 && <ul data-change="kept" aria-label={`그대로인 ${change.kind}`}>{change.kept.map(name => <li key={name}>{name}</li>)}</ul>}
            </div>)}
            <p className="prototype-compare-key"><span data-change="added">새로 생김</span><span data-change="gone">{beforeLabel}에만 있음</span><span data-change="kept">그대로</span></p>
          </section>
        </aside>
        <div className="prototype-compare-panes" data-view={view}>
          {view !== 'after' && <section aria-label={beforeLabel + ' 시안'}>
            <header><strong>{beforeLabel}</strong>
              <select aria-label={beforeLabel + ' 화면 고르기'} value={Math.min(left, old.length - 1)} onChange={event => pick('left', Number(event.target.value))}>
                {old.map((screen, position) => <option key={position} value={position}>{position + 1}. {screen.title}</option>)}</select></header>
            <div className="prototype-compare-fit"><PrototypePreview key={'a' + left} output={before} startAt={Math.min(left, old.length - 1)} plain /></div>
          </section>}
          {view !== 'before' && <section aria-label={afterLabel + ' 시안'}>
            <header><strong>{afterLabel}</strong>
              <select aria-label={afterLabel + ' 화면 고르기'} value={Math.min(right, now.length - 1)} onChange={event => pick('right', Number(event.target.value))}>
                {now.map((screen, position) => <option key={position} value={position}>{position + 1}. {screen.title}</option>)}</select></header>
            <div className="prototype-compare-fit"><PrototypePreview key={'b' + right} output={after} startAt={Math.min(right, now.length - 1)} plain /></div>
          </section>}
        </div>
      </div>}
    </dialog>
  </>;
}

// The questions of an interview sheet. The sheets are written by AI and mark a question in one of two ways:
// a paragraph that opens with a bold label ("**3. [선택·조건부] 맡은 작업**", "**Q1. [필수]** “…”", "**질문 1 · [필수] · 8분**",
// "**Q1 ★필수 (5분)**", "**B1. [필수]**"), or, where there is none of those, a numbered heading under the
// sections ("### 1. 최근 한 건의 처리 흐름", "#### 1. ★ 필수 · 첫 라운드 — 최근 사례 설명"). Each is found
// by where it starts in the sheet, so the rendered sheet can put a memo button beside it.
type SheetQuestion = {label: string; shown: string; title: string; required: boolean; offset: number};
const boldQuestion = /^\*\*(?:질문\s*)?((?:Q|[A-Z])?\d+(?:-\d+)?)(?=[.)\s*])\.?\)?\s*([^*]*)\*\*\s*(.*)$/;
const headingQuestion = /^#{3,4}\s+((?:Q|[A-Z])?\d+(?:-\d+)?)[.)]?\s+(.+)$/;
const plainWords = (text: string) => text.replace(/^\s*(?:[-*>]\s+)+/, '').replace(/^\*\*[^*]{1,24}\*\*\s*[:：—-]?\s*/, '')
  .replace(/\*\*|__|`/g, '').replace(/^[\s"“”'‘’]+|[\s"“”'‘’]+$/g, '').trim();
const shortWords = (text: string) => text.length > 46 ? text.slice(0, 45).trimEnd() + '…' : text;
const questionMeta = (text: string) => text.replace(/진행 조건.*$/, ' ').replace(/(^|[\s·])R\d+(?=$|[\s·(])/g, ' ').replace(/\d+\s*분(?=$|[\s·])/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ').replace(/[★☆]/g, ' ')
  .replace(/(^|[\s·])(필수|선택|여유|조건부|첫 라운드|후속 라운드)(?=$|[\s·—-])/g, ' ').replace(/^[\s.·—-]+|[\s.·—-]+$/g, '').trim();
function sheetQuestions(guide: string): SheetQuestion[] {
  const lines: {text: string; offset: number}[] = [];
  let at = 0;
  for (const raw of guide.split('\n')) {
    const text = raw.replace(/\r$/, '');
    lines.push({text: text.trim(), offset: at + (text.length - text.trimStart().length)});
    at += raw.length + 1;
  }
  const next = (index: number) => lines.slice(index + 1).find(line => line.text && !/^#/.test(line.text))?.text ?? '';
  const take = (pattern: RegExp, title: (match: RegExpMatchArray, index: number) => string) => {
    const found: SheetQuestion[] = [];
    lines.forEach((line, index) => {
      const match = line.text.match(pattern);
      if (!match || found.some(item => item.label === match[1])) return;
      const meta = match[2] ?? '';
      found.push({label: match[1], shown: /^\d/.test(match[1]) ? match[1] + '번' : match[1], title: shortWords(title(match, index) || match[1]),
        // "필수", or a filled star where the sheet's legend says ★ is a must-ask question (☆ is a spare one)
        required: /필수|★/.test(meta) && !/조건부/.test(meta), offset: line.offset});
    });
    return found;
  };
  const bold = take(boldQuestion, (match, index) => questionMeta(match[2]) || plainWords(match[3]) || plainWords(next(index)));
  const headings = take(headingQuestion, match => plainWords(questionMeta(match[2].split(' — ').at(-1) ?? match[2])));
  if (!bold.length) return headings;
  // A sheet may write its must-ask questions as headings ("### Q1. … **[필수]**") and the spare ones as bold labels.
  const both = [...bold, ...headings.filter(item => /^Q/.test(item.label) && !bold.some(other => other.label === item.label))];
  return both.sort((a, b) => a.offset - b.offset);
}

// A request's memos, the same ones the board's 메모 tab shows. One written about a question starts with it on its
// first line, "3번 · AI 또는 자동화가 맡은 작업" or "Q1 · …", and is tied back to the question it names.
type Memo = {id: number; body: string; by: string; at: number; updated: number};
// Two more kinds start the same way: a question asked on the spot that the sheet does not have ("현장 질문 · …"),
// and a closing check the interviewer ticked or cleared by hand ("확인 항목 · …").
const memoKinds = {field: '현장 질문', check: '확인 항목'} as const;
const memoAbout = (body: string, questions: SheetQuestion[]) => {
  const [first, ...rest] = body.split('\n');
  const question = questions.find(item => first.startsWith(item.shown + ' · '));
  if (question) return {question, kind: '' as const, title: first.slice(question.shown.length + 3), text: rest.join('\n')};
  const kind = (Object.keys(memoKinds) as (keyof typeof memoKinds)[]).find(name => first.startsWith(memoKinds[name] + ' · '));
  return kind ? {question: undefined, kind, title: first.slice(memoKinds[kind].length + 3), text: rest.join('\n')}
    : {question: undefined, kind: '' as const, title: '', text: body};
};
// A closing check of the sheet, "- [ ] 확인할 내용 (Q3, Q5)": what it says, and the questions it names at its end.
// The names count only when every one of them is a question of this sheet.
function sheetCheck(source: string, questions: SheetQuestion[]) {
  const words = source.replace(/^\s*[-*+]\s+\[[ xX]\]\s*/, '').replace(/\*\*|__|`/g, '').replace(/\s+/g, ' ').trim();
  const named = words.match(/\s*\(([^()]*)\)[\s.]*$/);
  const linked = named ? named[1].split(/[\s,·/]+/).filter(Boolean).map(name => {
    const label = name.replace(/번$/, '');
    return questions.find(item => item.label === label || item.label === 'Q' + label || 'Q' + item.label === label)?.label ?? '';
  }) : [];
  const known = linked.length > 0 && linked.every(Boolean);
  return {key: (known && named ? words.slice(0, named.index) : words).trim().slice(0, 200), linked: known ? [...new Set(linked)] : []};
}
const stored = (key: string) => {try {return localStorage.getItem(key) ?? '';} catch {return '';}};
const keep = (key: string, value: string) => {try {if (value) localStorage.setItem(key, value); else localStorage.removeItem(key);} catch {/* the draft just is not kept */}};

// The web addresses written in a project's memos. The comparison and the screen draft look at these pages as pictures,
// so the list says beforehand which ones can be opened, and after a run which ones were actually seen.
type ReferenceLink = {url: string; state: 'ok' | 'seen' | 'internal' | 'login' | 'failed' | 'over'};
type ReferenceView = {limit: number; ready: boolean; links: ReferenceLink[]; runs: Record<string, {at: number; links: ReferenceLink[]}>};
const referenceWords: Record<ReferenceLink['state'], string> = {ok: '열림', seen: '화면을 봄', internal: '사내 주소라 못 엶', login: '로그인 필요해 보임', failed: '열지 못함', over: '개수 넘어 안 씀'};
function ReferenceLinks({projectId, stage, watch}: {projectId: string; stage?: string; watch?: unknown}) {
  const [view, setView] = useState<ReferenceView | null>(null);
  useEffect(() => {
    let active = true;
    api<ReferenceView>('/projects/' + projectId + '/reference-links').then(found => {if (active) setView(found);}).catch(() => {if (active) setView(null);});
    return () => {active = false;};
  }, [projectId, watch]);
  const title = useId();
  const run = stage ? view?.runs[stage] : undefined, links = run?.links ?? view?.links ?? [];
  if (!view || !links.length) return null;
  return <section className="reference-links" aria-labelledby={title}>
    <h4 id={title}>{run ? '지난 실행에서 참고한 주소' : stage ? '실행하면 참고할 주소' : '참고 주소'}
      <small>{run ? decisionTime(run.at) + ' 실행' : `메모에 적은 주소 · 앞에서부터 ${view.limit}개까지 화면을 봅니다`}</small></h4>
    {!view.ready && <p>이 서버에서는 페이지를 화면으로 볼 수 없습니다. 주소와 설명 글만 전달됩니다.</p>}
    <ul>{links.map(link => <li key={link.url}>
      <span data-state={link.state}>{referenceWords[link.state]}</span>
      <a href={link.url} target="_blank" rel="noreferrer" title={link.url}>{link.url.replace(/^https?:\/\//, '')}</a>
    </li>)}</ul>
  </section>;
}

// The interview sheet in a node's panel: which one it is and the ways in. How many questions it has differs from
// sheet to sheet, as the AI writes as many as the survey answers call for.
function SheetCard({title, guide, children}: {title: string; guide: string; children: React.ReactNode}) {
  const questions = sheetQuestions(guide), must = questions.filter(item => item.required).length;
  return <div className="sheet-card">
    <div className="sheet-card-head">
      <span className="sheet-card-icon" aria-hidden="true"><svg viewBox="0 0 20 20"><path d="M6 2.5h5.5L15.5 6.5V17a.5.5 0 0 1-.5.5H6a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5z" /><path d="M11 2.5V7h4.5M8 10.5h5M8 13.5h5" /></svg></span>
      <div><b>{title}</b><small>{questions.length ? `질문 ${questions.length}개${must ? ` · 필수 ${must}개` : ''}` : '질문지'}</small></div>
    </div>
    <div className="sheet-card-actions">{children}</div>
  </div>;
}

// The sheet and the memos side by side, for reading the questions while the interview goes on. The recording
// button is here too, so the window does not have to be closed to stop it. What is being written is kept in the
// browser until it is saved, so closing the window by mistake loses nothing.
function InterviewDesk({projectId, title, guide, round, recording}: {
  projectId: string; title: string; guide: string; round: number; recording?: React.ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const writing = useRef<HTMLTextAreaElement>(null);
  const anchor = useId().replace(/:/g, '') + '-q';
  const questions = sheetQuestions(guide);
  const draftKey = 'ax-interview-memo:' + projectId + ':' + round;
  const [memos, setMemos] = useState<Memo[] | null>(null);
  const [author, setAuthor] = useState(() => stored('ax-memo-author'));
  const [namingAuthor, setNamingAuthor] = useState(() => !stored('ax-memo-author'));
  const [text, setText] = useState(() => stored(draftKey));
  const [picked, setPicked] = useState(() => stored(draftKey + ':question'));
  // A question asked on the spot that the sheet does not have: null while none is being written.
  const [asked, setAsked] = useState<string | null>(() => stored(draftKey + ':asked') || null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState<{id: number; text: string} | null>(null);
  const memosPath = '/projects/' + projectId + '/memos';
  useEffect(() => {keep(draftKey, text); keep(draftKey + ':question', picked); keep(draftKey + ':asked', asked ?? '');}, [draftKey, text, picked, asked]);
  const noted = new Set((memos ?? []).map(memo => memoAbout(memo.body, questions).question?.label ?? '').filter(Boolean));
  // Closing checks the interviewer set by hand, by what the check says. Without one, a check follows its questions' memos.
  const manual = new Map<string, {id: number; on: boolean}>();
  for (const memo of memos ?? []) {
    const about = memoAbout(memo.body, questions);
    if (about.kind === 'check') manual.set(about.title, {id: memo.id, on: !about.text.includes('확인 안 됨')});
  }
  const question = questions.find(item => item.label === picked);
  const show = (label: string) => document.getElementById(anchor + label)?.scrollIntoView({behavior: 'smooth', block: 'start'});
  // The question numbers are laid out in even rows (10 and 10 rather than 19 and 1): as many as fit decide how
  // many rows there are, and the numbers are then shared out evenly between them.
  const index = useRef<HTMLElement>(null);
  const [columns, setColumns] = useState(0);
  useEffect(() => {
    const box = index.current;
    if (!box) return;
    const longest = Math.max(...questions.map(item => item.label.length));
    const fit = () => {
      if (!box.clientWidth) return;
      const each = Math.max(42, Math.ceil(longest * 7.5 + 18)), perRow = Math.max(1, Math.floor((box.clientWidth + 6) / (each + 6)));
      setColumns(Math.ceil(questions.length / Math.ceil(questions.length / perRow)));
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    return () => watch.disconnect();
  }, [questions]);
  function open() {
    setMessage('');
    dialog.current?.showModal();
    // The memo box, not the first button (the recording one), so a stray Enter does not start recording.
    writing.current?.focus({preventScroll: true});
    void api<Memo[]>(memosPath).then(setMemos).catch(error => setMessage(error instanceof Error ? error.message : '메모를 불러오지 못했습니다.'));
  }
  function pick(label: string) {
    setAsked(null);
    setPicked(current => current === label ? '' : label);
    requestAnimationFrame(() => writing.current?.focus({preventScroll: true}));
  }
  async function send(method: 'POST' | 'PUT' | 'DELETE', id: number | null, body?: {body: string; author: string}) {
    setBusy(true);
    setMessage('');
    try {
      setMemos(await api<Memo[]>(memosPath + (id ? '/' + id : ''), method, body));
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '메모를 저장하지 못했습니다.');
      return false;
    } finally {
      setBusy(false);
    }
  }
  // Ticking or clearing a check by hand is kept as a memo, so it is the same on every screen and reaches the analysis.
  // Set back to what the memos already say, the hand-made memo goes away.
  async function toggleCheck(key: string, auto: boolean, on: boolean) {
    const saved = manual.get(key);
    if (busy) return;
    if (!on === auto) {
      if (saved) await send('DELETE', saved.id);
      return;
    }
    await send(saved ? 'PUT' : 'POST', saved?.id ?? null, {body: `${memoKinds.check} · ${key}\n${on ? '확인 안 됨' : '확인함'}`, author: author.trim()});
  }
  async function save() {
    const body = text.trim(), extra = asked?.replace(/\s+/g, ' ').trim() ?? '';
    if (!body || busy || (asked !== null && !extra)) return;
    const name = author.trim();
    if (await send('POST', null, {body: (question ? `${question.shown} · ${question.title}\n` : extra ? `${memoKinds.field} · ${extra}\n` : '') + body, author: name})) {
      keep('ax-memo-author', name);
      setNamingAuthor(!name);
      setText('');
      setPicked('');
      setAsked(null);
      setMessage('메모를 저장했습니다.');
      writing.current?.focus();
    }
  }
  return <>
    <button type="button" className="primary" onClick={open}>질문지 보며 메모하기</button>
    <dialog ref={dialog} className="prototype-dialog interview-desk" aria-label={title}>
      <div className="prototype-dialog-heading">
        <h2>{title}</h2>
        <div className="interview-desk-tools">
          {recording}
          <button type="button" className="interview-desk-close" onClick={() => dialog.current?.close()}>닫기</button>
        </div>
      </div>
      <div className="interview-desk-body">
        <section className="desk-sheet" aria-labelledby={anchor + '-sheet'}>
          <h3 id={anchor + '-sheet'}><i aria-hidden="true">1</i>질문지<small>번호나 질문 옆 '메모'를 누르면 그 질문에 대한 메모가 됩니다 · 다시 누르면 해제</small></h3>
          {/* A number picks its question and brings it into view; the picked one, pressed again, lets it go. */}
          {questions.length > 0 && <nav ref={index} className="desk-index" aria-label="질문 고르기" data-rows={columns > 0 && columns < questions.length}
            style={columns ? {'--cols': columns} as React.CSSProperties : undefined}>
            {questions.map(item => <button key={item.label} type="button" title={item.title} data-noted={noted.has(item.label)}
              data-picked={picked === item.label} aria-pressed={picked === item.label}
              aria-label={`${item.shown} 질문${picked === item.label ? ' 선택 해제' : ' 고르기'}${noted.has(item.label) ? ' · 메모 있음' : ''}`}
              onClick={() => {if (picked !== item.label) show(item.label); pick(item.label);}}>{item.label}</button>)}
          </nav>}
          <div className="desk-sheet-scroll" tabIndex={0} aria-label="질문지 내용">
            <DocumentView content={guide} questions={{anchor, list: questions, picked, noted, pick, manual, toggle: toggleCheck, busy}} />
          </div>
        </section>
        <section className="desk-memo" aria-labelledby={anchor + '-memo'}>
          <h3 id={anchor + '-memo'}><i aria-hidden="true">2</i>메모<small>현황판 메모 탭에도 함께 보입니다</small></h3>
          <div className="desk-compose">
            {namingAuthor ? <label className="desk-field">작성자
              <input type="text" maxLength={60} value={author} placeholder="이름" onChange={event => setAuthor(event.target.value)} /></label>
              : <p className="desk-author"><span>작성자</span><b>{author}</b><button type="button" onClick={() => setNamingAuthor(true)}>바꾸기</button></p>}
            {question && <p className="desk-picked"><span><b>{question.shown}</b> {question.title}</span>
              <button type="button" onClick={() => {setPicked(''); writing.current?.focus();}}>질문 빼기</button></p>}
            {!question && (asked === null
              ? <p className="desk-ask"><button type="button" onClick={() => setAsked('')}>현장 질문 추가</button><small>질문지에 없는 질문을 물었을 때</small></p>
              : <div className="desk-asked"><label className="desk-field">현장에서 물은 질문
                <input type="text" maxLength={200} value={asked} autoFocus placeholder="예: 지금 쓰는 엑셀 양식은 누가 만들었나요?"
                  onChange={event => setAsked(event.target.value)} /></label>
                <button type="button" onClick={() => {setAsked(null); writing.current?.focus();}}>질문 빼기</button></div>)}
            <label className="desk-field">{question ? '이 질문에 대한 메모' : asked !== null ? '들은 답' : '메모'}
              <textarea ref={writing} rows={5} maxLength={3800} value={text} placeholder="들은 내용, 확인할 것, 다음에 물을 것을 적어 두세요"
                onChange={event => setText(event.target.value)}
                onKeyDown={event => {if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {event.preventDefault(); void save();}}} /></label>
            <div className="desk-save">
              <small>Ctrl+Enter로 저장 · 적는 중인 글은 창을 닫아도 남습니다</small>
              <button type="button" className="primary" disabled={busy || !text.trim() || (asked !== null && !asked.trim())} onClick={() => void save()}>{busy ? '저장 중…' : '메모 저장'}</button>
            </div>
            {message && <p className="desk-message" role="status">{message}</p>}
          </div>
          <ReferenceLinks projectId={projectId} watch={(memos ?? []).map(memo => memo.body).join('\n')} />
          <div className="desk-memos" tabIndex={0} aria-label="저장한 메모">
            {memos === null ? <p className="selection-empty">메모를 불러오는 중…</p>
              : memos.length === 0 ? <p className="selection-empty">아직 메모가 없습니다.</p>
              : <ol>{memos.map(memo => {
                const about = memoAbout(memo.body, questions);
                return <li key={memo.id}>
                  <div className="desk-memo-top">
                    <b>{memo.by || '작성자 미상'}</b><time dateTime={new Date(memo.at * 1000).toISOString()}>{decisionTime(memo.at)}</time>
                    {editing?.id !== memo.id && <span>
                      {about.kind !== 'check' && <button type="button" disabled={busy} onClick={() => setEditing({id: memo.id, text: about.text})}>고치기</button>}
                      <button type="button" disabled={busy} onClick={() => {if (confirm('이 메모를 지울까요? 지운 메모는 되돌릴 수 없습니다.')) void send('DELETE', memo.id);}}>지우기</button>
                    </span>}
                  </div>
                  {about.question && <button type="button" className="desk-memo-question" onClick={() => about.question && show(about.question.label)}>
                    {about.question.shown} · {about.title}</button>}
                  {about.kind && <span className="desk-memo-kind" data-kind={about.kind}><b>{memoKinds[about.kind]}</b>{about.title}</span>}
                  {editing?.id === memo.id ? <div className="desk-edit">
                    <textarea rows={4} maxLength={3800} value={editing.text} aria-label="메모 고치기" autoFocus
                      onChange={event => setEditing({id: memo.id, text: event.target.value})} />
                    <div><button type="button" onClick={() => setEditing(null)}>취소</button>
                      <button type="button" className="primary" disabled={busy || !editing.text.trim()} onClick={() => void send('PUT', memo.id, {
                        body: (about.question ? `${about.question.shown} · ${about.title}\n` : about.kind ? `${memoKinds[about.kind]} · ${about.title}\n` : '') + editing.text.trim(), author: memo.by}).then(done => {if (done) setEditing(null);})}>저장</button></div>
                  </div> : <p>{about.text}</p>}
                </li>;
              })}</ol>}
          </div>
        </section>
      </div>
    </dialog>
  </>;
}

type ReviewComment = {id: string; anchor: string; author: string; body: string; parent: string | null; resolved: boolean};
type ReviewData = {output: string; canResolve: boolean; comments: ReviewComment[]};

function PrototypeShare({projectId}: {projectId: string}) {
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(true);
  async function share() {
    setBusy(true);
    setMessage('');
    try {
      const {token} = await api<{token: string}>('/projects/' + projectId + '/prototype-review', 'POST');
      const link = new URL(location.pathname, shareOrigin);
      link.searchParams.set('review', token);
      setUrl(link.href);
      // On a plain http address the browser refuses the clipboard API, so the old copy command is tried before giving up.
      const copied = await navigator.clipboard?.writeText(link.href).then(() => true, () => false) || (() => {
        const field = document.createElement('textarea');
        field.value = link.href;
        field.setAttribute('readonly', '');
        field.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
        document.body.append(field);
        field.select();
        try { return document.execCommand('copy'); } catch { return false; } finally { field.remove(); }
      })();
      setCopied(copied);
      setMessage(copied ? '리뷰 링크를 복사했습니다.' : '이 링크를 복사해 공유하세요.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '리뷰 링크를 만들지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }
  // One row: copy, open, and the address only when it could not be copied for the person.
  return <div className="review-share">
    <button type="button" disabled={busy} onClick={() => void share()}>{busy ? '링크 준비 중…' : '리뷰 링크 복사'}</button>
    {url && <a className="review-share-open" href={url} target="_blank" rel="noreferrer">리뷰 열기</a>}
    {message && <span className="review-share-message" role="status">{message}</span>}
    {url && !copied && <input aria-label="리뷰 주소" readOnly value={url} autoFocus onFocus={event => event.currentTarget.select()} />}
  </div>;
}

// The page the server photographs for the ClickUp doc: every screen of the draft, or one chosen screen, with nothing around it.
function PrototypeCapture({projectId, only, round}: {projectId: string; only: number | null; round: number}) {
  const [output, setOutput] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // An earlier round's draft is read from that round's saved results.
    const draft = round > 0
      ? api<{results: Record<string, string>}>('/projects/' + projectId + '/interview-rounds/' + round + '/results').then(record => record.results.p)
      : api<Record<string, AgentResult>>('/projects/' + projectId + '/agents').then(agents => agents.p?.output);
    draft.then(text => text ? setOutput(text) : setFailed(true)).catch(() => setFailed(true));
  }, [projectId, round]);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    // The server reads each screen's height from the page before it takes the pictures.
    const measure = () => element.querySelectorAll<HTMLElement>('[data-capture-screen]')
      .forEach(screen => screen.setAttribute('data-capture-height', String(Math.ceil(screen.getBoundingClientRect().height) + 48)));
    measure();
    const observer = new ResizeObserver(measure);
    element.querySelectorAll('[data-capture-screen]').forEach(screen => observer.observe(screen));
    return () => observer.disconnect();
  }, [output]);
  if (failed) return <main className="prototype-capture"><p role="alert">화면 시안을 불러오지 못했습니다.</p></main>;
  if (!output) return <main className="prototype-capture" aria-busy="true" />;
  const count = (JSON.parse(output) as {screens: unknown[]}).screens.length;
  const shown = only === null ? Array.from({length: count}, (_, position) => position) : [Math.min(Math.max(only, 0), count - 1)];
  return <main className="prototype-capture" ref={root}>
    {shown.map(position => <section key={position} data-capture-screen={position}>
      <PrototypePreview output={output} startAt={position} plain />
    </section>)}
  </main>;
}

// Where the latest plan or screen draft went in ClickUp, with a way to send it again.
type ClickUpExports = Record<'plan' | 'prototype' | 'tasks', {ready: boolean; status: string; url: string; error: string; updated: number}>;
function ClickUpExportStatus({projectId, kind, output}: {projectId: string; kind: 'plan' | 'prototype' | 'tasks'; output: string}) {
  const [exports, setExports] = useState<ClickUpExports>();
  const [error, setError] = useState('');
  const state = exports?.[kind];
  const sending = state?.status === 'sending';
  useEffect(() => {
    let active = true;
    const load = () => api<ClickUpExports>('/projects/' + projectId + '/clickup-exports')
      .then(value => {if (active) setExports(value);}).catch(() => undefined);
    void load();
    // A new result is sent in the background, so the status is followed until it settles.
    const timer = window.setInterval(load, 4000);
    return () => {active = false; window.clearInterval(timer);};
  }, [projectId, kind, output]);
  if (!state?.ready || !output) return null;
  async function send() {
    setError('');
    try {
      setExports(await api<ClickUpExports>('/projects/' + projectId + '/clickup-exports/' + kind, 'POST'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ClickUp으로 보내지 못했습니다.');
    }
  }
  const place = kind === 'tasks' ? 'ClickUp 할 일 목록' : 'ClickUp 문서';
  const label = sending ? place + '에 올리는 중…' : state.status === 'done' ? place + '에 올림'
    : state.status === 'failed' ? place + ' 올리기 실패' : place + '에 아직 올리지 않음';
  return <div className="clickup-export" data-status={state.status || 'none'}>
    <p role="status"><strong><i aria-hidden="true" />{label}</strong>
      {state.status === 'done' && state.updated > 0 && <small>{new Date(state.updated * 1000).toLocaleString('ko-KR', {dateStyle: 'short', timeStyle: 'short'})}</small>}
      {(error || state.error) && <small className="clickup-export-error">{error || state.error}</small>}</p>
    <div className="clickup-export-actions">
      {/* Opening the page is what people come here for; sending again is the rare case and stays quiet. */}
      <button type="button" className="clickup-export-send" disabled={sending} onClick={() => void send()}>{state.status === 'done' ? '다시 올리기' : '지금 올리기'}</button>
      {state.url && <a href={state.url} target="_blank" rel="noreferrer">ClickUp에서 보기 <span aria-hidden="true">↗</span></a>}
    </div>
  </div>;
}

function InlinePrototypeReview({projectId, output}: {projectId: string; output: string}) {
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  // The draft opens with its comments, so the screens and the flow show the same ones from the start.
  useEffect(() => {
    let active = true;
    setToken('');
    setError('');
    api<{token: string}>('/projects/' + projectId + '/prototype-review', 'POST')
      .then(response => {if (active) setToken(response.token);})
      .catch(e => {if (active) setError(e instanceof Error ? e.message : '댓글을 열지 못했습니다.');});
    return () => {active = false;};
  }, [projectId, output]);
  return <div className="inline-prototype-review">
    {error && <p role="alert">{error}</p>}
    {token ? <PrototypeReviewPage token={token} embedded share={<PrototypeShare projectId={projectId} />} />
      : <>
        {!error && <p role="status" className="review-mode-hint">댓글을 불러오는 중…</p>}
        <PrototypePreview output={output} />
      </>}
  </div>;
}

// The draft's own screens, small and side by side, with an arrow for every button that leads to another screen.
// Columns follow the fewest steps from the first screen, so the main path reads left to right.
// Comments on the flow are the draft's comments: a pin on a screen, or on an arrow (the button it stands for).
type FlowReview = {commentMode: boolean; anchor: string; pins: ReviewComment[];
  onSelect: (anchor: string) => void; onPin: (comment: ReviewComment) => void};
function PrototypeFlow({output, onOpen, review}: {output: string; onOpen: (index: number) => void; review?: FlowReview}) {
  const {screens} = JSON.parse(output) as {screens: Screen[]};
  const moves = screens.map((screen, from) => (screen.actions ?? [])
    .map((action, position) => ({...action, position}))
    .filter(action => action.target !== from && action.target >= 0 && action.target < screens.length)
    .reduce<{to: number; labels: string[]; action: number}[]>((found, action) => {
      const same = found.find(move => move.to === action.target);
      if (same) same.labels.push(action.label);
      else found.push({to: action.target, labels: [action.label], action: action.position});
      return found;
    }, []));
  const steps = screens.map(() => -1);
  steps[0] = 0;
  for (const queue = [0]; queue.length;) {
    const from = queue.shift()!;
    for (const move of moves[from]) if (steps[move.to] < 0) {
      steps[move.to] = steps[from] + 1;
      queue.push(move.to);
    }
  }
  // A screen no button leads to stands in a column of its own at the end.
  const last = Math.max(...steps) + 1;
  const column = steps.map(step => step < 0 ? last : step);
  const row = column.map((own, index) => column.slice(0, index).filter(other => other === own).length);
  const width = 300, picture = 200, head = 40, across = 110, over = 56;
  const height = head + picture;
  const left = (index: number) => column[index] * (width + across);
  const top = (index: number) => over + row[index] * (height + over);
  const spread = (position: number, count: number) => (position - (count - 1) / 2) * 20;
  const arriving = screens.map((_, to) => moves.flatMap((list, from) => list.some(move => move.to === to) ? [from] : []));
  const arrows = moves.flatMap((list, from) => list.map((move, position) => {
    const to = move.to;
    const forward = column[to] > column[from];
    const leave = spread(position, list.length), arrive = spread(arriving[to].indexOf(from), arriving[to].length);
    let x1: number, y1: number, x2: number, y2: number, path: string, labelY = 0;
    if (forward) {
      [x1, y1, x2, y2] = [left(from) + width, top(from) + height / 2 + leave, left(to), top(to) + height / 2 + arrive];
      // Each end runs straight for a short stretch, so the line meets the arrowhead head-on even on a steep climb.
      const stub = 18, bend = (x2 - x1) / 2 - stub;
      path = `M${x1},${y1} H${x1 + stub} C${x1 + stub + bend},${y1} ${x2 - stub - bend},${y2} ${x2 - stub},${y2} H${x2}`;
    } else if (column[to] === column[from]) {
      const below = row[to] > row[from];
      [x1, y1, x2, y2] = [left(from) + width / 2 + leave, top(from) + (below ? height : 0),
        left(to) + width / 2 + arrive, top(to) + (below ? 0 : height)];
      path = `M${x1},${y1} L${x2},${y2}`;
    } else {
      // A way back arches over the cards, in the space above their row, so it does not cross the way forward.
      [x1, y1, x2, y2] = [left(from) + width / 2 + leave, top(from), left(to) + width / 2 + arrive, top(to)];
      const arch = Math.min(y1, y2) - Math.min(over - 8, 30 + Math.abs(column[from] - column[to]) * 8);
      path = `M${x1},${y1} V${y1 - 16} C${x1},${arch} ${x2},${arch} ${x2},${y2 - 16} V${y2}`;
      labelY = Math.min(y1, y2) + (arch - Math.min(y1, y2)) * 0.75;
    }
    const label = move.labels.join(', ');
    return {key: from + '-' + to, from, action: move.action, path, forward, label: label.length > 16 ? label.slice(0, 15) + '…' : label, full: label,
      // Between two cards of one column the two directions run side by side, so each names itself on its own side.
      x: (x1 + x2) / 2 + (column[to] === column[from] ? (row[to] > row[from] ? -70 : 70) : 0),
      y: forward || column[to] === column[from] ? (y1 + y2) / 2 : labelY};
  }));
  // Names that would land on each other are moved apart sideways.
  const size = (text: string) => Math.min(150, text.length * 12 + 16);
  arrows.forEach((arrow, position) => {
    for (let tries = 0; tries < 8; tries++) {
      const hit = arrows.slice(0, position).find(other => Math.abs(other.y - arrow.y) < 20
        && Math.abs(other.x - arrow.x) < (size(other.label) + size(arrow.label)) / 2 + 4);
      if (!hit) break;
      arrow.x = hit.x + (size(hit.label) + size(arrow.label)) / 2 + 8;
    }
  });
  const noWayIn = screens.map((_, index) => index > 0 && steps[index] < 0);
  const noWayOut = screens.map((_, index) => !moves[index].length && screens.length > 1);
  const marked = noWayIn.filter(Boolean).length + noWayOut.filter(Boolean).length;
  const boardWidth = (Math.max(...column) + 1) * (width + across) - across;
  const boardHeight = (Math.max(...row) + 1) * (height + over);
  // Where each screen's own content sits inside its small picture, in board units, to put the screen's pins on it.
  const board = useRef<HTMLDivElement>(null);
  const [contents, setContents] = useState<Record<number, {x: number; y: number; width: number; height: number}>>({});
  // The picture can be made larger to read a screen, or smaller to see every screen at once.
  const sizes = [0.5, 0.75, 1, 1.5, 2, 3];
  const [zoom, setZoom] = useState(1);
  const scroll = useRef<HTMLDivElement>(null);
  const step = (direction: 1 | -1) => setZoom(now => direction > 0
    ? sizes.find(size => size > now + 0.01) ?? now : [...sizes].reverse().find(size => size < now - 0.01) ?? now);
  const fit = () => {
    const room = (scroll.current?.clientWidth ?? boardWidth) - 40;
    setZoom(Math.max(0.3, Math.min(1, Math.floor(room / boardWidth * 100) / 100)));
  };
  useLayoutEffect(() => {
    const element = board.current;
    if (!element) return;
    const frame = element.getBoundingClientRect();
    const found: typeof contents = {};
    element.querySelectorAll<HTMLElement>('.prototype-flow-card').forEach(card => {
      const content = card.querySelector('.prototype-review-content');
      if (!content) return;
      const rect = content.getBoundingClientRect();
      found[Number(card.dataset.screen)] = {x: (rect.left - frame.left) / zoom, y: (rect.top - frame.top) / zoom,
        width: rect.width / zoom, height: rect.height / zoom};
    });
    setContents(found);
  }, [output, zoom]);
  // Where a comment belongs on the board: a point on a screen, an arrow, or else the screen's title bar.
  function placeOf(anchor: string, offset = 0) {
    const [base, point] = anchor.split('@');
    const [index, part] = [Number(base.split(':')[0]), base.split(':')[1] ?? ''];
    if (!(index >= 0 && index < screens.length)) return undefined;
    const content = contents[index];
    if (part === 'screen' && point && content) {
      const [x, y] = point.split(',').map(Number);
      return {x: content.x + content.width * x / 100,
        y: Math.min(content.y + content.height * y / 100, top(index) + height - 10)};
    }
    const arrow = part.startsWith('action-') && arrows.find(item => item.from === index && item.action === Number(part.slice(7)));
    if (arrow) return {x: arrow.x + size(arrow.label) / 2 + 6 + offset * 22, y: arrow.y};
    return {x: left(index) + width - 18 - offset * 22, y: top(index) - 2};
  }
  const comment = review?.commentMode;
  // Dragging the empty board, or a screen's picture, moves the view the way scrolling sideways does.
  const drag = useRef<{x: number; y: number; left: number; top: number; moved: boolean; id: number} | null>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    // Ctrl or ⌘ with the wheel (and a pinch on a trackpad) sizes the picture instead of the whole page.
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      step(event.deltaY < 0 ? 1 : -1);
    };
    element.addEventListener('wheel', wheel, {passive: false});
    return () => element.removeEventListener('wheel', wheel);
  }, []);
  return <section className="prototype-flow" aria-label="화면 흐름">
    <div className="prototype-flow-bar">
      <p className="prototype-flow-summary">
        화면 {screens.length}개 · 이동 {arrows.length}개{marked ? ` · 확인할 곳 ${marked}곳` : ''}
        <span><i data-way="forward" />다음으로 <i data-way="back" />돌아가기</span>
      </p>
      <div className="prototype-flow-zoom" role="group" aria-label="그림 크기">
        <button type="button" onClick={fit}>전체 보기</button>
        <button type="button" aria-label="작게" disabled={zoom <= sizes[0]} onClick={() => step(-1)}>−</button>
        <button type="button" aria-label={`지금 ${Math.round(zoom * 100)}%. 누르면 100%로`} onClick={() => setZoom(1)}>
          <span role="status">{Math.round(zoom * 100)}%</span>
        </button>
        <button type="button" aria-label="크게" disabled={zoom >= sizes[sizes.length - 1]} onClick={() => step(1)}>+</button>
      </div>
    </div>
    <div className="prototype-flow-scroll" ref={scroll} tabIndex={0} role="group"
      data-comment-mode={comment ? 'true' : 'false'} data-dragging={dragging}
      aria-label="화면 흐름 그림. 끌거나 화살표 키로 움직이고 + − 키로 크기를 바꿉니다."
      onPointerDown={event => {
        if (event.button !== 0 || comment || !(event.target instanceof Element)
          || event.target.closest('button, .review-pin')) return;
        const element = event.currentTarget;
        drag.current = {x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop, moved: false, id: event.pointerId};
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (!start) return;
        const dx = event.clientX - start.x, dy = event.clientY - start.y;
        if (!start.moved && Math.hypot(dx, dy) < 4) return;
        if (!start.moved) {
          // Held only once it is really a drag, so a plain click still reaches the screen under it.
          start.moved = true;
          event.currentTarget.setPointerCapture(start.id);
          setDragging(true);
        }
        event.currentTarget.scrollLeft = start.left - dx;
        event.currentTarget.scrollTop = start.top - dy;
      }}
      onPointerUp={() => {
        if (drag.current && !drag.current.moved) drag.current = null;
        setDragging(false);
      }}
      onPointerCancel={() => {drag.current = null; setDragging(false);}}
      onClickCapture={event => {
        if (!drag.current?.moved) return;
        drag.current = null;
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) return;
        if (event.key === '+' || event.key === '=') step(1);
        else if (event.key === '-') step(-1);
        else if (event.key === '0') setZoom(1);
      }}>
      <div style={{width: boardWidth * zoom, height: boardHeight * zoom}}>
      <div className="prototype-flow-board" ref={board} style={{width: boardWidth, height: boardHeight, transform: `scale(${zoom})`}}>
        <svg width={boardWidth} height={boardHeight} aria-hidden="true">
          <defs>
            <marker id="prototype-flow-tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="context-stroke" />
            </marker>
          </defs>
          {arrows.map(arrow => <path key={arrow.key} d={arrow.path} data-way={arrow.forward ? 'forward' : 'back'}
            markerEnd="url(#prototype-flow-tip)" />)}
        </svg>
        {screens.map((screen, index) => <article key={index} className="prototype-flow-card" data-screen={index}
          data-selected={review?.anchor.split('@')[0].startsWith(index + ':') ? 'true' : undefined}
          style={{left: left(index), top: top(index), width, height}}>
          <button type="button" onClick={() => comment ? review?.onSelect(index + ':heading') : onOpen(index)}
            title={comment ? screen.title + '에 댓글 달기' : screen.title + ' 화면 열기'}>
            <b>{index + 1}</b><span>{screen.title}</span>
            {noWayIn[index] && <em>들어오는 길 없음</em>}
            {noWayOut[index] && <em>나가는 길 없음</em>}
          </button>
          <div className="prototype-flow-picture" style={{height: picture}} aria-hidden="true" onClick={event => {
            if (!comment) return onOpen(index);
            const content = event.currentTarget.querySelector('.prototype-review-content');
            if (!content) return;
            const rect = content.getBoundingClientRect();
            const percent = (offset: number, length: number) => Math.round(Math.max(0, Math.min(100, offset / Math.max(1, length) * 100)));
            review?.onSelect(`${index}:screen@${percent(event.clientX - rect.left, rect.width)},${percent(event.clientY - rect.top, rect.height)}`);
          }}>
            <div inert><PrototypePreview output={output} startAt={index} plain /></div>
          </div>
        </article>)}
        {/* Each is centred on its spot by a wrapper, so a button's own pressed look cannot move it off the spot. */}
        {arrows.map(arrow => <span key={arrow.key} className="prototype-flow-spot" style={{left: arrow.x, top: arrow.y}}>
          {comment
            ? <button type="button" className="prototype-flow-label" title={arrow.full + ' 이동에 댓글 달기'}
              onClick={() => review?.onSelect(`${arrow.from}:action-${arrow.action}`)}>{arrow.label}</button>
            : <span className="prototype-flow-label" title={arrow.full}>{arrow.label}</span>}
        </span>)}
        {review?.pins.map((item, number) => {
          const place = placeOf(item.anchor, item.anchor.includes('@') ? 0
            : review.pins.slice(0, number).filter(other => other.anchor === item.anchor).length);
          return place && <span key={item.id} className="prototype-flow-spot prototype-flow-pin"
            style={{left: place.x, top: place.y, '--flow-zoom': zoom} as React.CSSProperties}>
            <button type="button" className="review-pin" data-resolved={item.resolved}
              aria-label={`댓글 ${number + 1} 보기`} onClick={() => review.onPin(item)}>{number + 1}</button>
          </span>;
        })}
        {review?.anchor && !review.pins.some(item => item.anchor === review.anchor) && (() => {
          const place = placeOf(review.anchor);
          return place && <span className="prototype-flow-spot prototype-flow-pin" aria-hidden="true"
            style={{left: place.x, top: place.y, '--flow-zoom': zoom} as React.CSSProperties}><span className="review-pin-draft">+</span></span>;
        })()}
      </div>
      </div>
    </div>
    <ul className="prototype-flow-list">
      {screens.map((screen, index) => <li key={index}>
        <strong>{index + 1}. {screen.title}</strong>
        {moves[index].length ? moves[index].map(move => <span key={move.to}>
          {move.labels.join(', ')} → {move.to + 1}. {screens[move.to].title}</span>)
          : <span>다른 화면으로 가는 버튼이 없습니다.</span>}
      </li>)}
    </ul>
  </section>;
}

function PrototypeReviewPage({token, embedded = false, share}: {
  token: string; embedded?: boolean; share?: React.ReactNode;
}) {
  // The draft one screen at a time, or all its screens joined by the buttons that lead from one to the next. Both
  // views hold the same comments: one list, kept here, so a comment made in one shows in the other at once.
  // In the flow the comments of every screen are listed together, and new ones are written in the side panel.
  const [view, setView] = useState<'screen' | 'flow'>('screen');
  const [startAt, setStartAt] = useState(0);
  const flow = view === 'flow';
  const path = '/prototype-reviews/' + encodeURIComponent(token);
  const [review, setReview] = useState<ReviewData>();
  const [anchor, setAnchor] = useState('');
  const [reply, setReply] = useState<ReviewComment>();
  const [placing, setPlacing] = useState(false);
  const [author, setAuthor] = useState('');
  const [body, setBody] = useState('');
  const [screenIndex, setScreenIndex] = useState(0);
  // Comments are shown at once; pins are placed only after asking for them (on the flow a plain drag moves the view).
  const [commentMode, setCommentMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function update(action: () => Promise<void>) {
    setError('');
    setBusy(true);
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : '리뷰 요청을 처리하지 못했습니다.'); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (embedded && !document.querySelector('.inline-prototype-review')?.closest('dialog')?.open) return;
      if (event.key === 'Escape') {
        setCommentMode(false);
        setPlacing(false);
        setAnchor('');
        setReply(undefined);
      }
      if (event.key.toLowerCase() === 'c' && !event.metaKey && !event.ctrlKey && !event.altKey &&
          !(event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable]'))) {
        event.preventDefault();
        setCommentMode(true);
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [embedded]);

  async function refresh() { setReview(await api<ReviewData>(path)); }
  useEffect(() => { void update(refresh); }, [path]);
  // Others comment on the same draft through the review link, so the list is read again now and then.
  // Not while a comment is being written or sent, so nothing typed is disturbed.
  const quiet = useRef(true);
  quiet.current = !busy && !body.trim();
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!quiet.current || document.hidden) return;
      api<ReviewData>(path).then(next => setReview(previous =>
        previous && JSON.stringify(previous.comments) === JSON.stringify(next.comments) ? previous : next)).catch(() => undefined);
    }, 20000);
    return () => window.clearInterval(timer);
  }, [path]);
  function showView(next: 'screen' | 'flow', screen?: number) {
    // A pin is placed differently in each view, so a comment being placed is let go when the view changes.
    setCommentMode(false);
    setPlacing(false);
    setAnchor('');
    setReply(undefined);
    if (screen !== undefined) {
      setStartAt(screen);
      setScreenIndex(screen);
    }
    setView(next);
  }
  const views = <div className="prototype-views" role="group" aria-label="화면 시안 보는 방법">
    <button type="button" aria-pressed={!flow} onClick={() => showView('screen', screenIndex)}>화면</button>
    <button type="button" aria-pressed={flow} onClick={() => showView('flow')}>흐름</button>
  </div>;

  function selectAnchor(value: string, compose = false) {
    setPlacing(compose);
    setAnchor(value);
    setReply(undefined);
    setBody('');
  }

  function post(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const parent = reply?.id;
    void update(async () => {
      const comment = await api<ReviewComment>(path + '/comments', 'POST', {anchor, author, body, parent});
      setReview(previous => previous && {...previous, comments: [...previous.comments, comment]});
      setBody('');
      if (!parent) setReply(comment);
    });
  }

  function removeComment(comment: ReviewComment) {
    if (busy || !window.confirm(comment.parent ? '이 답글을 삭제할까요?' : '이 댓글과 모든 답글을 삭제할까요?')) return;
    void update(async () => {
      await api(path + '/comments/' + comment.id, 'DELETE');
      setReview(previous => previous && {...previous, comments: previous.comments.filter(item =>
        item.id !== comment.id && item.parent !== comment.id)});
      if (!comment.parent) selectAnchor('');
    });
  }

  function resolve(comment: ReviewComment) {
    void update(async () => {
      const changed = await api<ReviewComment>(path + '/comments/' + comment.id + '?resolved=' + !comment.resolved, 'PATCH');
      setReview(previous => previous && {...previous, comments: previous.comments.map(item =>
        item.id === changed.id ? changed : item)});
    });
  }

  const screens = review ? (JSON.parse(review.output) as {screens: Screen[]}).screens : [];
  function anchorLabel(value: string) {
    const [index, part] = value.split('@')[0].split(':');
    const screen = screens[Number(index)];
    if (!screen) return '시안 요소';
    const [type, position] = part.split('-');
    const label = type === 'action' ? screen.actions?.[Number(position)]?.label
      : type === 'section' ? screen.sections[Number(position)] : type === 'table' ? '표' : type === 'screen' ? '화면' : '화면 제목';
    return screen.title + ' · ' + label;
  }

  const thread = review?.comments.find(item => item.id === reply?.id && (flow || item.anchor.startsWith(screenIndex + ':')));
  const pageComments = review?.comments.filter(item => !item.parent && (flow || item.anchor.startsWith(screenIndex + ':'))) ?? [];
  const replies = thread ? review?.comments.filter(item => item.parent === thread.id) ?? [] : [];
  const composer = anchor && placing ? <form onSubmit={post} className="review-form review-pin-composer">
    <div className="review-conversation-heading">
      <div><strong>{thread ? '댓글 대화' : '새 댓글'}</strong><small>{anchorLabel(anchor)}</small></div>
      <button type="button" aria-label="댓글 창 닫기" disabled={busy}
        onClick={() => {setAnchor(''); setReply(undefined); setBody('');}}>×</button>
    </div>
    {thread && <div className="review-history" aria-label="댓글 이력" aria-live="polite">
      {[thread, ...replies].map((item, index) => <div className="review-message" data-reply={index > 0} key={item.id}>
        <span className="review-avatar" aria-hidden="true">{Array.from(item.author)[0]}</span>
        <div><strong>{item.author}</strong><small>{index ? '답글' : '원댓글'}</small><p>{item.body}</p></div>
        {review?.canResolve && <button type="button" className="review-delete" disabled={busy}
          aria-label={index ? '답글 삭제' : '원댓글 삭제'} onClick={() => removeComment(item)}>삭제</button>}
      </div>)}
    </div>}
    {thread?.resolved ? <p className="review-conversation-status">해결된 대화입니다.</p> :
      <div className="review-conversation-input">
        <input aria-label="이름" placeholder="이름" required maxLength={60} value={author}
          onChange={event => setAuthor(event.target.value)} />
        <textarea aria-label={thread ? '답글' : '댓글'} placeholder={thread ? '답글을 입력하세요…' : '댓글을 입력하세요…'}
          autoFocus required maxLength={2000} rows={3} value={body} onChange={event => setBody(event.target.value)} />
        <button className="primary" disabled={busy || !author.trim() || !body.trim()}>
          {thread ? '답글 등록' : '댓글 등록'}
        </button>
      </div>}
  </form> : null;

  return <section className={embedded ? "review-page review-embedded" : "review-page"}>
    <div className={embedded ? "inline-prototype-toolbar" : "review-heading"}>
      {!embedded && <h1>화면 시안 리뷰</h1>}
      {views}
      <button type="button" className="primary" aria-pressed={commentMode} disabled={!review}
        onClick={() => setCommentMode(value => !value)}>{commentMode ? '댓글 모드 종료' : (flow ? '흐름에 댓글 달기 (C)' : '화면에 댓글 달기 (C)')}</button>
      {share}
      {commentMode && <span className="review-mode-hint" role="status">{flow
        ? '화면을 눌러 핀 놓기 · 화살표 이름을 눌러 이동에 댓글 · Esc 종료' : '클릭해 핀 놓기 · 드래그해 영역 선택 · Esc 종료'}</span>}
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    {!review && !error && <p role="status">시안을 불러오는 중…</p>}
    {review && <div className="review-layout">
      {flow ? <PrototypeFlow output={review.output} onOpen={index => showView('screen', index)} review={{anchor,
        commentMode: commentMode && !busy, pins: review.comments.filter(item => !item.parent),
        onSelect: value => selectAnchor(value, true),
        onPin: comment => {
          if (busy) return;
          selectAnchor(comment.anchor, true);
          setReply(comment);
        }}} />
      : <PrototypePreview key={startAt} output={review.output} startAt={startAt} onScreenChange={setScreenIndex} review={{anchor, commentMode: commentMode && !busy, composer: reply ? null : composer,
        pins: review.comments.filter(item => !item.parent),
        onSelect: value => selectAnchor(value, true),
        onPin: comment => {
          if (busy) return;
          selectAnchor(comment.anchor, true);
          setReply(comment);
        }}} />}
      <aside className="review-sidebar" aria-label="리뷰 댓글">
        <div className="review-heading review-panel-heading">
          {thread ? <button type="button" disabled={busy} onClick={() => selectAnchor('')}>← 전체 댓글</button>
            : <h2>댓글 <small>{pageComments.length}</small></h2>}
          <button type="button" disabled={busy} onClick={() => void update(refresh)}>새로고침</button>
        </div>
        {flow && !thread && composer}
        {!pageComments.length && <p>{flow ? '시안에 댓글이 없습니다.' : '이 페이지에 댓글이 없습니다.'}</p>}
        <div className="review-thread-list" hidden={Boolean(thread)}>
          {pageComments.map(comment => {
            const index = review.comments.filter(item => !item.parent).indexOf(comment);
            const count = review.comments.filter(item => item.parent === comment.id).length;
            return <button type="button" className="review-thread-item" key={comment.id}
              aria-pressed={thread?.id === comment.id} disabled={busy}
              onClick={() => {selectAnchor(comment.anchor, true); setReply(comment);}}>
              <span className="review-avatar" aria-hidden="true">{index + 1}</span>
              <span><strong>{comment.author}</strong><small>{anchorLabel(comment.anchor)}</small>
                <span className="review-note-body">{comment.body}</span>
                {review.comments.filter(item => item.parent === comment.id).map(item =>
                  <span className="review-note-reply" key={item.id}><strong>{item.author}</strong> {item.body}</span>)}
                <small>{count ? `답글 ${count}개` : '답글 없음'}{comment.resolved ? ' · 해결됨' : ''}</small>
              </span>
            </button>;
          })}
        </div>
        {thread && <div className="review-active-thread">
          {composer}
          {review.canResolve && <button type="button" disabled={busy} onClick={() => resolve(thread)}>
            {thread.resolved ? '다시 열기' : '해결됨 표시'}
          </button>}
        </div>}
      </aside>
    </div>}
  </section>;
}

function PrototypeDesignResult({output}: {output: string}) {
  const {design_plan: plan} = JSON.parse(output) as {design_plan?: {screens: {
    title: string; purpose: string; evidence: string; primary_action: string; requirement_ids?: string[];
  }[]}};
  if (!plan) return null;
  return <>
    <details className="inspector-section prototype-design-result">
      <summary>설계 근거 보기</summary>
      <ol>{plan.screens.map((screen, index) => <li key={index}>
        <h4>{screen.title}</h4>
        <dl>
          <dt>사용 목적</dt><dd>{screen.purpose}</dd>
          <dt>근거</dt><dd>{screen.evidence}</dd>
          <dt>주요 행동</dt><dd>{screen.primary_action}</dd>
          {Boolean(screen.requirement_ids?.length) && <><dt>기획서 항목</dt><dd>{screen.requirement_ids?.join(', ')}</dd></>}
        </dl>
      </li>)}</ol>
    </details>
  </>;
}

function PrototypePreview({output, review, onScreenChange, startAt = 0, plain = false}: {
  onScreenChange?: (index: number) => void;
  // A capture shows one chosen screen without the plan-item marks.
  startAt?: number; plain?: boolean;
  output: string; review?: {
    anchor: string; commentMode: boolean; composer: React.ReactNode; pins: ReviewComment[];
    onSelect: (anchor: string) => void; onPin: (comment: ReviewComment) => void;
  };
}) {
  const [index, setIndex] = useState(startAt);
  useEffect(() => {onScreenChange?.(index);}, [index, onScreenChange]);
  const [searches, setSearches] = useState<Record<number, string>>({});
  const [tabs, setTabs] = useState<Record<number, number>>({});
  // Plan items are marked on the element that implements them. The marks can be hidden to see the plain draft.
  const [showItems, setShowItems] = useState(!plain);
  const [focusItem, setFocusItem] = useState('');
  useEffect(() => {
    if (!focusItem) return;
    const timeout = window.setTimeout(() => setFocusItem(''), 2600);
    return () => window.clearTimeout(timeout);
  }, [focusItem]);
  // The item whose card is open: what the plan asked for and how the screen answers it.
  const [itemCard, setItemCard] = useState<{id: string; request: string; where: string; x: number; y: number; target?: string}>();
  // While an item's card is open, the element that implements it is outlined on the screen.
  const lit = (anchor: string) => itemCard?.target === anchor ? {'data-item-lit': true} : {};
  const {screens, workspace_name: workspaceName, plan_ids: planIds = [], plan_items: planItems = {}} = JSON.parse(output) as {
    plan_ids?: string[]; plan_items?: Record<string, string>;
    screens: Screen[];
    workspace_name?: string;
  };
  const dragStart = useRef<{x: number; y: number} | undefined>(undefined);
  const suppressClick = useRef(false);
  const [dragRegion, setDragRegion] = useState('');
  useEffect(() => {
    if (!review?.commentMode) {
      dragStart.current = undefined;
      setDragRegion('');
    }
  }, [review?.commentMode]);

  function regionAnchor(event: React.PointerEvent<HTMLDivElement>) {
    const start = dragStart.current;
    const content = event.currentTarget.querySelector('.prototype-review-content');
    if (!start || !content || Math.hypot(event.clientX - start.x, event.clientY - start.y) < 6) return '';
    const bounds = content.getBoundingClientRect();
    const percent = (offset: number, size: number) =>
      Math.round(Math.max(0, Math.min(100, offset / Math.max(1, size) * 100)));
    const left = percent(Math.min(start.x, event.clientX) - bounds.left, bounds.width);
    const right = percent(Math.max(start.x, event.clientX) - bounds.left, bounds.width);
    const top = percent(Math.min(start.y, event.clientY) - bounds.top, bounds.height);
    const bottom = percent(Math.max(start.y, event.clientY) - bounds.top, bounds.height);
    return left < right && top < bottom ? `${index}:screen@${left},${top},${right},${bottom}` : '';
  }
  const surface = useRef<HTMLDivElement>(null);
  const [pinPositions, setPinPositions] = useState<Record<string, {x: number; y: number; width: number; height: number}>>({});
  useEffect(() => {
    const element = surface.current;
    if (!review || !element) return;
    function measure() {
      if (!element) return;
      const bounds = element.getBoundingClientRect();
      const positions: typeof pinPositions = {};
      element.querySelectorAll<HTMLElement>('[data-review-anchor]').forEach(target => {
        const rect = target.getBoundingClientRect();
        positions[target.dataset.reviewAnchor!] = {
          x: rect.left - bounds.left + element.scrollLeft,
          width: rect.width, height: rect.height,
          y: rect.top - bounds.top + element.scrollTop,
        };
      });
      setPinPositions(positions);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.querySelectorAll('[data-review-anchor]').forEach(target => observer.observe(target));
    return () => observer.disconnect();
  }, [index, output, searches, Boolean(review)]);
  const selectedAnchor = review?.anchor;
  function pinPosition(anchor: string) {
    const [base, point] = anchor.split('@');
    const box = pinPositions[base];
    if (!box) return;
    const [x, y, right, bottom] = point ? point.split(',').map(Number) : [100, 0];
    return {x: box.x + box.width * x / 100, y: box.y + box.height * y / 100,
      width: right === undefined ? 0 : box.width * (right - x) / 100,
      height: bottom === undefined ? 0 : box.height * (bottom - y) / 100};
  }
  const selectedPosition = selectedAnchor ? pinPosition(selectedAnchor) : undefined;
  const region = dragRegion ? pinPosition(dragRegion) : selectedPosition;
  useEffect(() => {
    if (selectedAnchor) setIndex(Number(selectedAnchor.split(':')[0]));
  }, [selectedAnchor]);
  const screen = screens[index];
  // Where each plan item sits on this screen. An element the screen does not have falls back to the whole screen.
  const hasTable = (screen.layout === 'list' || screen.layout === 'dashboard') && Boolean(screen.columns?.length);
  const fields = screen.layout === 'form' ? screen.fields ?? [] : [];
  const chart = screen.layout === 'dashboard' ? screen.chart : undefined;
  const panels = screen.layout === 'dashboard' ? screen.panels ?? [] : [];
  const steps = screen.steps && screen.steps.items.length > 1 ? screen.steps : undefined;
  const filters = hasTable ? screen.filters ?? [] : [];
  const screenTabs = (screen.tabs?.length ?? 0) > 1 ? screen.tabs! : [];
  const timeline = screen.timeline ?? [];
  // A form with typed fields shows those instead of its plain section list.
  const showSections = !fields.length;
  const elementExists = (anchor: string) => {
    const [kind, position] = anchor.split('-');
    const at = Number(position);
    if (kind === 'section') return showSections && at < screen.sections.length;
    return kind === 'heading' || (kind === 'table' && hasTable) ||
      (kind === 'tabs' && screenTabs.length > 0) || (kind === 'filters' && filters.length > 0) ||
      (kind === 'chart' && Boolean(chart)) || (kind === 'steps' && Boolean(steps)) ||
      (kind === 'notice' && Boolean(screen.notice)) || (kind === 'timeline' && timeline.length > 0) ||
      (kind === 'field' && at < fields.length) || (kind === 'panel' && at < panels.length) ||
      (kind === 'action' && at < (screen.actions?.length ?? 0)) ||
      (kind === 'column' && hasTable && at < (screen.columns?.length ?? 0)) ||
      (kind === 'metric' && screen.layout === 'dashboard' && at < (screen.metrics?.length ?? 0));
  };
  const placed = (screen.requirements ?? []).map(item => ({...item,
    target: item.target && elementExists(item.target) ? item.target : 'screen'}));
  const marks = (anchor: string) => {
    const here = placed.filter(item => item.target === anchor);
    const open = (item: typeof here[number], element: HTMLElement) => {
      const box = element.getBoundingClientRect();
      setItemCard({id: item.id, request: item.request || planItems[item.id] || '', where: item.where, target: item.target,
        x: Math.max(12, Math.min(box.left, window.innerWidth - 332)), y: box.bottom + 6});
    };
    return here.length ? <span className="prototype-item-marks">{here.map(item =>
      <span key={item.id} role="button" tabIndex={0} className="prototype-item-mark" data-focus={focusItem === item.id}
        aria-label={`${item.id} 기획서 항목 설명 보기`} aria-describedby={itemCard?.id === item.id ? 'prototype-item-card' : undefined}
        onMouseEnter={event => open(item, event.currentTarget)} onMouseLeave={() => setItemCard(undefined)}
        onFocus={event => open(item, event.currentTarget)} onBlur={() => setItemCard(undefined)}
        onClick={event => {event.preventDefault(); event.stopPropagation(); open(item, event.currentTarget);}}
        onKeyDown={event => {if (event.key === 'Escape') setItemCard(undefined);}}>{item.id}</span>)}</span> : null;
  };
  const reflected = new Map<string, string>();
  screens.forEach((item, position) => item.requirements?.forEach(entry => reflected.set(entry.id,
    (reflected.has(entry.id) ? reflected.get(entry.id) + ', ' : '') + (position + 1) + '. ' + item.title)));
  // The plan also numbers findings and hypotheses. Only the kinds of items the draft implements are compared.
  const kind = (id: string) => id.slice(0, id.lastIndexOf('-'));
  const kinds = new Set([...reflected.keys()].map(kind));
  const comparable = planIds.filter(id => kinds.has(kind(id)));
  // Items read in order: each kind together, numbered ascending.
  const allIds = [...new Set([...comparable, ...reflected.keys()])].sort((a, b) =>
    kind(a).localeCompare(kind(b)) || a.localeCompare(b, undefined, {numeric: true}));
  const missing = comparable.filter(id => !reflected.has(id));
  // A missing item is fine when the plan itself left it out or put it on hold.
  const excluded = missing.filter(id => /제외|보류|범위 밖|범위 외|차기|후순위|미포함/.test(planItems[id] ?? ''));
  const needed = missing.filter(id => !excluded.includes(id));
  const search = searches[index] ?? "";
  const rows = (screen.rows ?? []).filter(row =>
    row.some(cell => cell.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
  function target(part: string, interactive = false) {
    if (!review) return {};
    const anchor = index + ':' + part;
    return {
      'data-review-anchor': anchor,
      'data-review-selected': anchor === selectedAnchor?.split('@')[0],
      tabIndex: review.commentMode && !interactive ? 0 : undefined,
      onKeyDown: (event: React.KeyboardEvent) => {
        if (review.commentMode && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          review.onSelect(anchor);
        }
      },
    };
  }
  // The table reads ID → content → numbers → status, so the status column is always shown last.
  const statusColumn = screen.status_column ?? -1;
  const columnOrder = (screen.columns ?? []).map((_, position) => position)
    .sort((a, b) => Number(a === statusColumn) - Number(b === statusColumn));
  const numericColumns = new Set(columnOrder.filter(position => position !== statusColumn
    && rows.some(row => row[position]?.trim()) && rows.every(row => !row[position]?.trim() || numericCell.test(row[position].trim()))));
  return <div className="prototype-preview" data-aie-theme="antd">
    {itemCard && <div id="prototype-item-card" role="tooltip" className="prototype-item-card" style={{left: itemCard.x, top: itemCard.y}}>
      <strong>{itemCard.id}</strong>
      <dl>
        <dt>기획서 요구</dt><dd>{itemCard.request || '기획서에서 이 항목의 설명을 찾지 못했습니다.'}</dd>
        <dt>시안 반영</dt><dd>{itemCard.where || '화면 전체에 반영했습니다.'}</dd>
      </dl>
    </div>}
    <aside>
      <div className="prototype-brand"><span aria-hidden="true">{Array.from(workspaceName || '업무')[0]}</span><div><strong>{workspaceName || '업무 워크스페이스'}</strong><small>시안 · 예시 데이터</small></div></div>
      <nav aria-label="시안 화면 이동">
        {screens.map((item, position) => <button key={position} aria-pressed={position === index}
          onClick={() => setIndex(position)}>{item.title}</button>)}
      </nav>
    </aside>
    <div className="prototype-screen" ref={surface} key={index} data-comment-mode={review?.commentMode}
      onPointerDown={event => {
        suppressClick.current = false;
        if (!review?.commentMode || event.button !== 0 || !(event.target instanceof Element) ||
            event.target.closest('.review-pin, .review-pin-placement')) return;
        dragStart.current = {x: event.clientX, y: event.clientY};
      }}
      onPointerMove={event => {
        if (!dragStart.current || !review?.commentMode || !(event.buttons & 1)) return;
        const area = regionAnchor(event);
        if (area && !event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.setPointerCapture(event.pointerId);
        }
        setDragRegion(area);
      }}
      onPointerUp={event => {
        const area = regionAnchor(event);
        dragStart.current = undefined;
        setDragRegion('');
        if (area && review?.commentMode) {
          suppressClick.current = true;
          review.onSelect(area);
        }
      }}
      onPointerCancel={() => {dragStart.current = undefined; setDragRegion('');}}
      onClickCapture={event => {
        if (suppressClick.current) {
          suppressClick.current = false;
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (!review?.commentMode || !(event.target instanceof Element)) return;
        if (event.target.closest('.review-pin, .review-pin-placement')) return;
        const target = event.currentTarget.querySelector<HTMLElement>('.prototype-review-content');
        if (!target) return;
        const rect = target.getBoundingClientRect();
        const percent = (offset: number, size: number) => Math.round(Math.max(0, Math.min(100, offset / Math.max(1, size) * 100)));
        event.preventDefault();
        event.stopPropagation();
        review.onSelect(target.dataset.reviewAnchor + '@' +
          percent(event.clientX - rect.left, rect.width) + ',' + percent(event.clientY - rect.top, rect.height));
      }}>
      <div className="prototype-review-content" data-review-anchor={review ? index + ':screen' : undefined}>
      {(reflected.size > 0 || planIds.length > 0) && <div className="prototype-requirements" aria-label="기획서 항목 반영 현황">
        <div className="prototype-items-summary">
          <label className="prototype-items-toggle">
            <input type="checkbox" checked={showItems} onChange={event => setShowItems(event.target.checked)} />
            기획서 항목 표시
          </label>
          <span>{allIds.length}개 중 {reflected.size}개 반영</span>
          {excluded.length > 0 && <span>기획서에서 제외·보류 {excluded.length}개</span>}
          {needed.length > 0 && <span className="prototype-items-needed">반영 필요 {needed.length}개</span>}
        </div>
        {/* Every plan item at a glance: where it is in the draft, or why it is not there. */}
        {showItems && <ul className="prototype-item-list">
          {allIds.map(id => {
            const places = screens.flatMap((item, position) => item.requirements?.some(entry => entry.id === id) ? [position] : []);
            const entry = screens.flatMap(item => item.requirements ?? []).find(item => item.id === id);
            const state = places.includes(index) ? 'here' : places.length ? 'elsewhere' : excluded.includes(id) ? 'excluded' : 'needed';
            const explain = (element: HTMLElement) => {
              const box = element.getBoundingClientRect();
              setItemCard({id, request: entry?.request || planItems[id] || '',
                where: state === 'excluded' ? '기획서에서 제외하거나 보류한 항목이라 시안에 넣지 않았습니다.'
                  : state === 'needed' ? '기획서 범위에 있지만 시안에 없습니다. 화면 시안을 다시 생성해 확인하세요.'
                  : places.map(position => `${position + 1}. ${screens[position].title}`).join(', ') + ' · ' + (entry?.where || '화면 전체에 반영했습니다.'),
                target: state === 'here' ? placed.find(item => item.id === id)?.target : undefined,
                x: Math.max(12, Math.min(box.left, window.innerWidth - 332)), y: box.bottom + 6});
            };
            return <li key={id}>
              <button type="button" data-state={state} disabled={false} aria-disabled={!places.length}
                onMouseEnter={event => explain(event.currentTarget)} onMouseLeave={() => setItemCard(undefined)}
                onFocus={event => explain(event.currentTarget)} onBlur={() => setItemCard(undefined)}
                onClick={event => {
                  event.stopPropagation();
                  if (places.length) {setIndex(places.includes(index) ? index : places[0]); setFocusItem(id);}
                }}>
                {id}{state === 'elsewhere' && <small>{places.map(position => position + 1).join('·')}</small>}
                {state === 'excluded' && <small>제외</small>}{state === 'needed' && <small>없음</small>}
              </button>
            </li>;
          })}
        </ul>}
        {showItems && marks('screen')}
      </div>}
      <div className="prototype-breadcrumb">워크스페이스 <span aria-hidden="true">/</span> {screen.title}</div>
      <div className="prototype-heading"><div {...target('heading')} {...lit('heading')}><h3>{screen.title}{showItems && marks('heading')}</h3><p>{screen.description}</p></div>
        {screen.actions?.slice(0, 1).map(action => <span key={action.label} className="prototype-marked">
          <button {...target('action-0', true)} {...lit('action-0')} className="primary"
            onClick={() => setIndex(action.target)}>{action.label}</button>{showItems && marks('action-0')}</span>)}
      </div>
      {steps && <div className="prototype-steps-row" {...target('steps')} {...lit('steps')}>
        <ol className="prototype-steps" aria-label="진행 단계">
          {steps.items.map((name, position) => <li key={position} aria-current={position === steps.current ? 'step' : undefined}
            data-state={position < steps.current ? 'done' : position === steps.current ? 'current' : 'next'}>
            <i aria-hidden="true">{position < steps.current ? '✓' : position + 1}</i><span>{name}</span>
          </li>)}
        </ol>{showItems && marks('steps')}</div>}
      {screen.notice && <p className="prototype-notice" data-tone={screen.notice.tone} role="note" {...target('notice')} {...lit('notice')}>
        <i aria-hidden="true">{screen.notice.tone === 'warning' ? '!' : screen.notice.tone === 'success' ? '✓' : 'i'}</i>
        <span>{screen.notice.text}</span>{showItems && marks('notice')}</p>}
      {screenTabs.length > 0 && <div className="prototype-tabs-row" {...target('tabs')} {...lit('tabs')}>
        <div className="prototype-tabs" role="tablist" aria-label="보기 전환">
          {screenTabs.map((name, position) => <button type="button" role="tab" key={position}
            aria-selected={position === (tabs[index] ?? 0)} tabIndex={position === (tabs[index] ?? 0) ? 0 : -1}
            disabled={review?.commentMode}
            onClick={() => setTabs({...tabs, [index]: position})}
            onKeyDown={event => {
              const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
              if (!step) return;
              event.preventDefault();
              const next = (position + step + screenTabs.length) % screenTabs.length;
              setTabs({...tabs, [index]: next});
              (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
            }}>{name}</button>)}
        </div>{showItems && marks('tabs')}</div>}
      {screen.layout === 'dashboard' && Boolean(screen.metrics?.length) &&
        <dl className="prototype-metrics" aria-label="주요 지표">
          {screen.metrics?.map((metric, position) => <div key={position} {...lit('metric-' + position)}>
            <dt>{metric.label}{showItems && marks('metric-' + position)}</dt>
            <dd><strong>{metric.value}</strong>{metric.delta && <em>{metric.delta}</em>}{metric.context && <small>{metric.context}</small>}</dd>
          </div>)}
        </dl>}
      {chart && <section className="prototype-chart" {...target('chart')} {...lit('chart')}>
        <PrototypeChart chart={chart} />{showItems && marks('chart')}</section>}
      {panels.length > 0 && <div className="prototype-panels" data-count={panels.length}>{panels.map((panel, position) =>
        <section key={position} data-type={panel.type} {...target('panel-' + position)} {...lit('panel-' + position)}>
          <h4>{panel.title}{showItems && marks('panel-' + position)}</h4>
          <PrototypePanel panel={panel} />
        </section>)}</div>}
      {(screen.layout === 'list' || screen.layout === 'dashboard') && Boolean(screen.columns?.length) &&
        <section className="prototype-data">
          <div className="prototype-data-toolbar"><strong>{rows.length}개 항목{showItems && marks('table')}</strong>
            {filters.length > 0 && <span className="prototype-filters" {...target('filters')} {...lit('filters')}>
              {filters.map((name, position) => <button type="button" key={position} disabled={review?.commentMode}
                aria-label={`${name} 조건 (시안에서는 동작하지 않음)`}>{name}<i aria-hidden="true">▾</i></button>)}
              {showItems && marks('filters')}</span>}
            <input type="search" aria-label="목록 검색" placeholder="목록 검색…" value={search}
              disabled={review?.commentMode}
              onChange={event => setSearches({...searches, [index]: event.target.value})} />
          </div>
          <div className="prototype-table" {...target('table')} {...lit('table')}><table><thead><tr>
          {columnOrder.map(position => <th scope="col" key={position} className={numericColumns.has(position) ? 'is-num' : undefined}
            {...lit('column-' + position)}>{screen.columns?.[position]}{showItems && marks('column-' + position)}</th>)}
        </tr></thead><tbody>{rows.map((row, position) => <tr key={position}>
          {columnOrder.map(cellIndex => {
            const cell = row[cellIndex] ?? '';
            return <td key={cellIndex} className={numericColumns.has(cellIndex) ? 'is-num' : undefined} {...lit('column-' + cellIndex)}>
              {cellIndex === statusColumn && cell
                ? <span className="prototype-status" data-tone={statusTone(cell)} data-level={aieStatus(cell)}>{cell}</span> : cell}</td>;
          })}
        </tr>)}{!rows.length && <tr><td colSpan={screen.columns?.length}>표시할 항목이 없습니다.</td></tr>}
        </tbody></table></div></section>}
      {fields.length > 0 ? <div className="prototype-form prototype-fields">{fields.map((field, position) => {
        const name = <>{field.label}{field.required && <em aria-label="필수">*</em>}{showItems && marks('field-' + position)}</>;
        const common = {disabled: review?.commentMode, required: field.required};
        return field.type === 'checkbox'
          ? <label key={position} className="prototype-field-check" {...target('field-' + position)} {...lit('field-' + position)}>
            <input type="checkbox" {...common} defaultChecked={/^(true|예|선택|동의|y|yes|on)$/i.test(field.value)} /><span>{name}</span></label>
          : <label key={position} data-wide={field.type === 'textarea'} {...target('field-' + position)} {...lit('field-' + position)}>
            <span>{name}</span>
            {field.type === 'select'
              ? <select {...common} defaultValue={field.value}>
                {[...new Set([field.value, ...field.options].filter(Boolean))].map(option => <option key={option}>{option}</option>)}
                {!field.value && !field.options.length && <option>선택하세요</option>}</select>
              : field.type === 'textarea'
                ? <textarea {...common} rows={3} defaultValue={field.value} placeholder="내용을 입력하세요" />
                : <input {...common} defaultValue={field.value} placeholder="예시 값을 입력하세요"
                  type={field.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(field.value) ? 'date' : 'text'}
                  inputMode={field.type === 'number' ? 'decimal' : undefined} />}
          </label>;
      })}</div> : screen.layout === 'form'
        ? <div className="prototype-form">{screen.sections.map((field, position) =>
          <label key={position} {...target('section-' + position)} {...lit('section-' + position)}><span>{field}{showItems && marks('section-' + position)}</span><input disabled={review?.commentMode} placeholder="예시 값을 입력하세요" /></label>)}</div>
        : <ul className="prototype-sections" data-detail={screen.layout === 'detail'}>{screen.sections.map((section, position) => {
          const separator = screen.layout === 'detail' ? section.indexOf(' · ') : -1;
          return <li key={position} {...target('section-' + position)} {...lit('section-' + position)} className={section.length > 75 ? 'prototype-section-long' : undefined}>
            {separator > 0 ? <><strong>{section.slice(0, separator)}</strong><span>{section.slice(separator + 3)}</span></> : section}
            {showItems && marks('section-' + position)}
          </li>;
        })}</ul>}
      {timeline.length > 0 && <section className="prototype-timeline" {...target('timeline')} {...lit('timeline')}>
        <h4>처리 이력{showItems && marks('timeline')}</h4>
        <ol>{timeline.map((entry, position) => <li key={position}>
          <strong>{entry.label}</strong>{entry.detail && <span>{entry.detail}</span>}</li>)}</ol>
      </section>}
      {Boolean(screen.actions && screen.actions.length > 1) && <div className="prototype-actions">
        {screen.actions?.slice(1).map((action, position) => <span key={position} className="prototype-marked">
          <button {...target('action-' + (position + 1), true)} {...lit('action-' + (position + 1))}
            onClick={() => setIndex(action.target)}>{action.label}</button>{showItems && marks('action-' + (position + 1))}</span>)}
      </div>}
      </div>
      {region && region.width > 0 && (dragRegion || selectedAnchor?.startsWith(index + ':')) &&
        <div className="review-selected-region" aria-hidden="true"
          style={{left: region.x, top: region.y, width: region.width, height: region.height}} />}
      {review?.pins.map((comment, number) => {
        const position = pinPosition(comment.anchor);
        if (!position || !comment.anchor.startsWith(index + ':')) return null;
        const offset = review.pins.slice(0, number).filter(item => item.anchor === comment.anchor).length;
        return <button type="button" key={comment.id} className="review-pin"
          style={{left: position.x - (comment.anchor.includes('@') ? 0 : offset * 27), top: position.y}}
          aria-label={`댓글 ${number + 1} 보기`} onClick={() => review.onPin(comment)}>{number + 1}</button>;
      })}
      {review?.composer && selectedAnchor?.startsWith(index + ':') && selectedPosition &&
        <div className="review-pin-placement"
          style={{left: 0, right: 0, top: selectedPosition.y,
            "--pin-x": selectedPosition.x + "px"} as React.CSSProperties}>
          <span className="review-pin-draft" aria-hidden="true">+</span>
          {review.composer}
        </div>}
    </div>
  </div>;
}

function parseDocumentVisualization(source: string) {
  try {
    const chart = JSON.parse(source);
    if (!chart || !['flow', 'mindmap', 'bar'].includes(chart.type) ||
      typeof chart.title !== 'string' || !chart.title.trim() ||
      !Array.isArray(chart.items) || !chart.items.length || chart.items.length > 20) return null;
    const items: {label: string; detail?: string; value?: number}[] = [];
    for (const item of chart.items) {
      if (!item || typeof item.label !== 'string' || !item.label.trim() ||
        (chart.type === 'bar' && (!Number.isFinite(item.value) || item.value < 0))) return null;
      items.push({label: item.label, detail: typeof item.detail === 'string' ? item.detail : undefined,
        value: chart.type === 'bar' ? item.value : undefined});
    }
    return {type: chart.type as 'flow' | 'mindmap' | 'bar', title: chart.title as string, items};
  } catch {
    return null;
  }
}

function DocumentVisualization({source}: {source: string}) {
  const chart = parseDocumentVisualization(source);
  if (!chart) return <details className="document-visualization">
    <summary>시각 자료 형식을 읽지 못했습니다</summary><pre>{source}</pre>
  </details>;
  const maxValue = Math.max(0, ...chart.items.map(item => item.value ?? 0));
  return <figure className="document-visualization" data-chart={chart.type}>
    <figcaption>{chart.title}</figcaption>
    <ol>
      {chart.items.map((item, index) => <li key={index}>
        {chart.type === 'flow' && <span className="visual-step" aria-hidden="true">{index + 1}</span>}
        <div className="visual-item">
          <strong>{item.label}</strong>
          {chart.type === 'bar' && <div className="visual-bar-row">
            <span className="visual-bar-track" aria-hidden="true">
              <span style={{width: (maxValue ? item.value! / maxValue * 100 : 0) + '%'}} />
            </span>
            <span>{item.value}</span>
          </div>}
          {item.detail && <small>{item.detail}</small>}
        </div>
      </li>)}
    </ol>
  </figure>;
}

function DocumentView({content, showAnalysisFlows = false, questions}: {content: string; showAnalysisFlows?: boolean;
  // On an interview sheet, each question gets a place to jump to and a button that writes a memo about it.
  // With toggle, the sheet's closing checks can be ticked: by themselves once their questions have a memo, or by hand.
  questions?: {anchor: string; list: SheetQuestion[]; picked: string; noted: Set<string>; pick: (label: string) => void;
    manual?: Map<string, {id: number; on: boolean}>; toggle?: (key: string, auto: boolean, on: boolean) => void; busy?: boolean};
}) {
  // A paragraph or heading that starts where one of the sheet's questions starts is that question.
  const questionAt = (offset: number | undefined) => questions && offset !== undefined ? questions.list.find(item => item.offset === offset) : undefined;
  const asQuestion = (question: SheetQuestion, element: React.ReactNode) => questions && <div className="sheet-question" id={questions.anchor + question.label}
    data-picked={questions.picked === question.label} data-noted={questions.noted.has(question.label)}>
    {element}
    {/* Pressed again, it lets the question go, so the next memo is about nothing in particular. */}
    <button type="button" aria-label={question.shown + (questions.picked === question.label ? ' 질문 선택 해제' : ' 질문에 메모')}
      aria-pressed={questions.picked === question.label} onClick={() => questions.pick(question.label)}>
      {questions.picked === question.label ? <>선택 해제<span aria-hidden="true">✕</span></>
        : <>{questions.noted.has(question.label) && <span className="sheet-question-dot" aria-hidden="true" />}메모</>}</button>
  </div>;
  return <article className="document-view">
    <Markdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={['img']} components={{
      h3({node, children}) {
        const question = questionAt(node?.position?.start.offset);
        return question ? asQuestion(question, <h3>{children}</h3>) : <h3>{children}</h3>;
      },
      h4({node, children}) {
        const question = questionAt(node?.position?.start.offset);
        return question ? asQuestion(question, <h4>{children}</h4>) : <h4>{children}</h4>;
      },
      li({node, children, className}) {
        const start = node?.position?.start.offset, end = node?.position?.end.offset, toggle = questions?.toggle;
        if (!questions || !toggle || !String(className ?? '').includes('task-list-item') || start === undefined || end === undefined) return <li className={className}>{children}</li>;
        const check = sheetCheck(content.slice(start, end).split('\n')[0], questions.list);
        const done = check.linked.filter(label => questions.noted.has(label)).length;
        const auto = check.linked.length > 0 && done === check.linked.length, saved = questions.manual?.get(check.key);
        const on = saved ? saved.on : auto;
        const names = check.linked.map(label => questions.list.find(item => item.label === label)?.shown ?? label).join(', ');
        return <li className="task-list-item sheet-check" data-on={on}>
          <label><input type="checkbox" checked={on} disabled={questions.busy} onChange={() => toggle(check.key, auto, on)} />
            <span>{Children.toArray(children).filter(child => !(isValidElement(child) && (child.props as {type?: string}).type === 'checkbox'))}</span></label>
          {(saved || names) && <small>{saved ? (saved.on ? '직접 확인함' : '직접 해제함') + (names ? ` · ${names} 메모 ${done}/${check.linked.length}` : '')
            : `${names} 메모 ${done}/${check.linked.length}${auto ? ' · 자동 확인' : ''}`}</small>}
        </li>;
      },
      pre({node, children}) {
        const code = node?.children[0];
        if (code?.type === 'element' && code.tagName === 'code' &&
          Array.isArray(code.properties.className) && code.properties.className.includes('language-visualization')) {
          return <DocumentVisualization source={code.children.map(child => child.type === 'text' ? child.value : '').join('')} />;
        }
        return <pre>{children}</pre>;
      },
      p({node, children}) {
        const start = node?.position?.start.offset;
        const end = node?.position?.end.offset;
        const question = questionAt(start);
        if (question) return asQuestion(question, <p>{children}</p>);
        if (!showAnalysisFlows) return <p>{children}</p>;
        if (start === undefined || end === undefined) return <p>{children}</p>;
        const lines = content.slice(start, end).trim().split(/\r?\n/);
        const previousLine = content.slice(0, start).trimEnd().split(/\r?\n/).at(-1) ?? '';
        const heading = lines.length === 2 ? lines[0] : previousLine;
        const title = heading.replace(/^#{1,6}\s+/, '').replace(/\*\*|__/g, '').trim();
        if (lines.length > 2 || !/(정상 경로|업무 흐름|예외 경로)$/.test(title)) return <p>{children}</p>;
        const steps = (lines.at(-1) ?? '').split(/\s+→\s+/).map(step => step.replace(/\*\*|__/g, '').trim());
        if (steps.length < 2 || steps.some(step => !step)) return <p>{children}</p>;
        return <div className="analysis-flow">
          {lines.length === 2 && <p><strong>{title}</strong></p>}
          <ol aria-label={title}>
            {steps.map((step, index) => <li key={index}>
              <span aria-hidden="true">{index + 1}</span>
              <div>{step}</div>
            </li>)}
          </ol>
        </div>;
      },
    }}>{content}</Markdown>
  </article>;
}

// The underlined tabs of a divided result: the arrow keys move between them.
function ViewTabs({label, anchor, list, shown, pick}: {label: string; anchor: string; list: {id: string; label: string; count?: number}[]; shown: string; pick: (id: string) => void}) {
  const tabs = useRef<HTMLDivElement>(null);
  return <div className="analysis-tabs" role="tablist" aria-label={label} ref={tabs}>
    {list.map((tab, index) => <button type="button" role="tab" key={tab.id} id={anchor + 'tab' + tab.id} aria-selected={shown === tab.id}
      aria-controls={anchor + 'panel'} tabIndex={shown === tab.id ? 0 : -1} onClick={() => pick(tab.id)}
      onKeyDown={event => {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        const next = list[(index + step + list.length) % list.length];
        pick(next.id);
        tabs.current?.querySelector<HTMLButtonElement>('#' + CSS.escape(anchor + 'tab' + next.id))?.focus();
      }}>{tab.label}{tab.count !== undefined && <small>{tab.count}</small>}</button>)}
  </div>;
}

// What a node wrote for the team itself: what to do, what can be done, whom to bring together, what to be careful
// about. Divided like the analysis, with the text as written one tab away. Anything in another shape is shown as written.
const insightKinds: [string, RegExp, string][] = [['verdict', /한 줄 결론/, '요약'], ['todo', /해야 할 일/, '해야 할 일'], ['can', /할 수 있는 일/, '할 수 있는 일'],
  ['link', /이어 줄 곳/, '이어 줄 곳'], ['care', /조심할 것/, '조심할 것'], ['ask', /확인할 것/, '다음에 확인할 것']];
const isInsight = (content: string) => splitHeadings(content, 2).parts.filter(part => insightKinds.some(([, test]) => test.test(part.title))).length >= 4;

// Groups under a "### 제목" or a line that is only "**제목**", such as the three kinds of what can be done.
function labelledGroups(body: string) {
  const lead: string[] = [], groups: {title: string; note: string; lines: string[]}[] = [];
  for (const line of body.split(/\r?\n/)) {
    const match = line.match(/^###\s+(.+)$/) ?? line.match(/^\*\*([^*]+)\*\*\s*(\(.*\))?\s*$/);
    if (match) groups.push({title: match[1].replace(/\*\*/g, '').trim(), note: (match[2] ?? '').replace(/^\(|\)$/g, ''), lines: []});
    else (groups.at(-1)?.lines ?? lead).push(line);
  }
  return {lead: lead.join('\n').trim(), groups: groups.map(group => ({title: group.title, note: group.note, body: group.lines.join('\n').trim()}))};
}

// The items of a list written with "- ", each with the lines under it.
function topBullets(body: string) {
  const lead: string[] = [], items: string[][] = [];
  for (const line of body.split(/\r?\n/)) {
    if (/^[-*]\s+/.test(line)) items.push([line.replace(/^[-*]\s+/, '')]);
    else if (items.length && (/^\s+\S/.test(line) || !line.trim())) items.at(-1)!.push(line.replace(/^ {2}/, ''));
    else (items.length ? items.at(-1)! : lead).push(line);
  }
  return {lead: lead.join('\n').trim(), items: items.map(lines => lines.join('\n').trim())};
}

function InsightView({content}: {content: string}) {
  const anchor = useId(), [picked, setPicked] = useState('');
  const top = splitHeadings(content, 2);
  const sections = top.parts.map((part, index) => {
    const kind = insightKinds.find(([, test]) => test.test(part.title));
    return {...part, id: 's' + index, kind: kind?.[0] ?? '', label: kind?.[2] ?? part.title.replace(/^\d+[.)]\s*/, '')};
  });
  const of = (kind: string) => sections.find(section => section.kind === kind);
  const title = top.lead.match(/^#\s+(.+)$/m)?.[1] ?? '', note = top.lead.replace(/^#\s+.+$/m, '').trim();
  // What to do comes as headings with a text under each, or as one table.
  const todoBody = of('todo')?.body ?? '', todoParts = splitHeadings(todoBody, 3), todoTable = todoParts.parts.length ? null : firstTable(todoBody);
  const numbered = todoTable ? /순서|번호|#/.test(todoTable.head[0] ?? '') : false;
  const todos = todoParts.parts.length
    ? todoParts.parts.map(part => ({title: part.title.replace(/^(?:[①-⑳]|\d+[.)])\s*/, ''), body: part.body, fields: [] as [string, string][]}))
    : (todoTable?.rows ?? []).map(row => ({title: row[numbered ? 1 : 0] ?? '', body: '',
      fields: todoTable!.head.map((name, at) => [name, row[at] ?? ''] as [string, string]).slice(numbered ? 2 : 1).filter(([, text]) => text)}));
  const can = of('can') ? labelledGroups(of('can')!.body) : null, care = of('care') ? topBullets(of('care')!.body) : null;
  const tables = {link: of('link') ? firstTable(of('link')!.body) : null, ask: of('ask') ? firstTable(of('ask')!.body) : null};
  const counts: Record<string, number | undefined> = {todo: todos.length || undefined, link: tables.link?.rows.length, care: care?.items.length || undefined, ask: tables.ask?.rows.length};
  const list = [...sections.map(section => ({id: section.id, label: section.label, count: counts[section.kind]})), {id: 'whole', label: '글 전체', count: undefined}];
  const shown = list.some(tab => tab.id === picked) ? picked : list[0].id, current = sections.find(section => section.id === shown);
  const verdict = of('verdict')?.body ?? '', headline = verdict.match(/^\*\*(.+?)\*\*\s*$/m);
  const tone = (name: string) => /없|안 되/.test(name) ? 'no' : /도와|협조|함께/.test(name) ? 'help' : 'now';
  const cards = (table: NonNullable<ReturnType<typeof firstTable>>) => {
    // "누구와 | 누구를 | …" names the two sides in two columns.
    const pair = table.head.length > 2 && /누구/.test(table.head[0] ?? '') && /누구/.test(table.head[1] ?? '');
    return <ul className="analysis-needs insight-rows">{table.rows.map((row, index) => <li key={index}>
      <p><strong><InlineText text={pair ? `${row[0]} ↔ ${row[1]}` : row[0] ?? ''} /></strong></p>
      <dl>{table.head.map((name, at) => at > (pair ? 1 : 0) && row[at] ? <div key={at}><dt>{name}</dt><dd><InlineText text={row[at]} /></dd></div> : null)}</dl>
    </li>)}</ul>;
  };
  return <div className="analysis-view">
    {title && <div className="analysis-head"><h3>{title}</h3></div>}
    <ViewTabs label="우리가 할 일 나눠 보기" anchor={anchor} list={list} shown={shown} pick={setPicked} />
    <div className="analysis-panel" role="tabpanel" id={anchor + 'panel'} aria-labelledby={anchor + 'tab' + shown} tabIndex={0}>
      {shown === 'whole' && <DocumentView content={content} />}
      {current?.kind === 'verdict' && <>
        <section className="insight-verdict" aria-label="한 줄 결론">
          <small>한 줄 결론</small>
          {headline && <p><InlineText text={headline[1]} /></p>}
          <DocumentView content={headline ? verdict.replace(headline[0], '').trim() : verdict} />
        </section>
        {todos.length > 0 && <section className="insight-next" aria-label="우리가 해야 할 일">
          <h4>우리가 해야 할 일 <small>중요한 순서</small></h4>
          <ol>{todos.map((item, index) => <li key={index}>
            <button type="button" onClick={() => setPicked(of('todo')!.id)} aria-label={`${index + 1}번 할 일 자세히 보기`}>
              <span className="analysis-id">{index + 1}</span><span><InlineText text={item.title} /></span></button>
          </li>)}</ol>
        </section>}
        {note && <section className="insight-note" aria-label="읽기 전에"><h4>읽기 전에</h4><DocumentView content={note.replace(/^>\s?/gm, '')} /></section>}
      </>}
      {current?.kind === 'todo' && (todos.length ? <>
        {(todoParts.parts.length ? todoParts.lead : todoTable?.before) && <DocumentView content={(todoParts.parts.length ? todoParts.lead : todoTable!.before)} />}
        <ol className="analysis-needs insight-todos">{todos.map((item, index) => <li key={index}>
          <p><span className="analysis-id">{index + 1}</span><strong><InlineText text={item.title} /></strong></p>
          {item.body ? <DocumentView content={item.body} />
            : <dl>{item.fields.map(([name, text], at) => <div key={at}><dt>{name}</dt><dd><InlineText text={text} /></dd></div>)}</dl>}
        </li>)}</ol>
        {todoTable?.after && <DocumentView content={todoTable.after} />}
      </> : <DocumentView content={current.body} />)}
      {current?.kind === 'can' && (can?.groups.length ? <>
        {can.lead && <DocumentView content={can.lead} />}
        <div className="insight-can">{can.groups.map((group, index) => <section key={index} data-tone={tone(group.title)} aria-label={group.title}>
          <h4>{group.title}</h4>
          {group.note && <small>{group.note}</small>}
          <DocumentView content={group.body} />
        </section>)}</div>
      </> : <DocumentView content={current.body} />)}
      {(current?.kind === 'link' || current?.kind === 'ask') && (tables[current.kind]?.rows.length && tables[current.kind]!.head.length > 1 ? <>
        {tables[current.kind]!.before && <DocumentView content={tables[current.kind]!.before} />}
        {cards(tables[current.kind]!)}
        {tables[current.kind]!.after && <DocumentView content={tables[current.kind]!.after} />}
      </> : <DocumentView content={current.body} />)}
      {current?.kind === 'care' && (care?.items.length ? <>
        {care.lead && <DocumentView content={care.lead} />}
        <ul className="insight-care">{care.items.map((item, index) => <li key={index}><DocumentView content={item} /></li>)}</ul>
      </> : <DocumentView content={current.body} />)}
      {current && !current.kind && <DocumentView content={current.body} />}
    </div>
  </div>;
}

// How the work moves between departments and systems, as a node wrote it: one table per flow ("지금 흐름", "이은 뒤 흐름"),
// a row per step with who does it. Drawn as lanes, one per department or system, with the steps joined in order.
type LaneStep = {who: string; what: string; pass: string; mark: string};
function laneFlows(content: string) {
  const top = splitHeadings(content, 2), flows: {id: string; title: string; markName: string; lead: string; after: string; steps: LaneStep[]}[] = [], rest: (AnalysisPart & {id: string})[] = [];
  top.parts.forEach((part, index) => {
    const table = /흐름/.test(part.title) ? firstTable(part.body) : null;
    const at = (test: RegExp) => table ? table.head.findIndex(name => test.test(name)) : -1;
    const who = at(/누가|담당|주체/), what = at(/하는 일|할 일|내용/), pass = at(/넘기|전달/), mark = at(/막힌|달라지|바뀌/);
    if (!table || who < 0 || what < 0 || table.rows.length < 2) {rest.push({...part, id: 's' + index}); return;}
    const clean = (text = '') => /^[-–—]?$/.test(text.trim()) ? '' : text.trim();
    flows.push({id: 's' + index, title: part.title.replace(/^\d+[.)]\s*/, ''), markName: mark < 0 ? '' : table.head[mark], lead: table.before, after: table.after,
      steps: table.rows.map(row => ({who: clean(row[who]) || '확인 필요', what: clean(row[what]), pass: pass < 0 ? '' : clean(row[pass]), mark: mark < 0 ? '' : clean(row[mark])}))});
  });
  return {top, flows, rest};
}
const isLaneFlow = (content: string) => laneFlows(content).flows.length > 0;

function LaneDiagram({steps, markName}: {steps: LaneStep[]; markName: string}) {
  const box = useRef<HTMLDivElement>(null), [lines, setLines] = useState<string[]>([]), [size, setSize] = useState({width: 0, height: 0});
  const lanes = [...new Set(steps.map(step => step.who))], warn = /막힌/.test(markName);
  // The lines are measured from where the cards ended up, so they follow cards of any height.
  useLayoutEffect(() => {
    const area = box.current;
    if (!area) return;
    const draw = () => {
      const frame = area.getBoundingClientRect(), cards = [...area.querySelectorAll<HTMLElement>('[data-step]')].map(card => card.getBoundingClientRect());
      setSize({width: area.scrollWidth, height: area.scrollHeight});
      setLines(cards.slice(1).map((to, index) => {
        const from = cards[index], x1 = from.right - frame.left, y1 = from.top + from.height / 2 - frame.top, x2 = to.left - frame.left - 7, y2 = to.top + to.height / 2 - frame.top;
        const bend = Math.max(18, (x2 - x1) / 2);
        return `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
      }));
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(area);
    return () => watch.disconnect();
  }, [steps]);
  const arrow = useId();
  return <div className="lane-scroll" role="group" tabIndex={0} aria-label="본부와 시스템 사이의 흐름 그림. 좌우로 넘겨 볼 수 있습니다.">
    <div className="lane-flow" ref={box} style={{'--steps': steps.length, '--lanes': lanes.length} as React.CSSProperties}>
      {lanes.map((lane, row) => <div className="lane-band" key={'band' + row} style={{gridRow: row + 1}} aria-hidden="true" />)}
      {lanes.map((lane, row) => <strong className="lane-name" key={'name' + row} style={{gridRow: row + 1}}>{lane}</strong>)}
      <svg width={size.width} height={size.height} aria-hidden="true">
        <defs><marker id={arrow} viewBox="0 0 8 8" refX="1" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" /></marker></defs>
        {lines.map((path, index) => <path key={index} d={path} markerEnd={`url(#${CSS.escape(arrow)})`} />)}
      </svg>
      <ol>{steps.map((step, index) => <li key={index} data-step data-marked={Boolean(step.mark)} data-warn={warn}
        style={{gridRow: lanes.indexOf(step.who) + 1, gridColumn: index + 2}}>
        <p><span className="analysis-id">{index + 1}</span><small className="lane-tag">{step.who}</small></p>
        <strong><InlineText text={step.what} /></strong>
        {step.pass && <span className="lane-pass">넘기는 것 · <InlineText text={step.pass} /></span>}
        {step.mark && <span className="lane-mark"><b>{markName}</b> <InlineText text={step.mark} /></span>}
      </li>)}</ol>
    </div>
  </div>;
}

function LaneFlowView({content}: {content: string}) {
  const anchor = useId(), [picked, setPicked] = useState('');
  const {top, flows, rest} = laneFlows(content);
  const title = top.lead.match(/^#\s+(.+)$/m)?.[1] ?? '', note = top.lead.replace(/^#\s+.+$/m, '').replace(/^>\s?/gm, '').trim();
  const list = [...flows.map(flow => ({id: flow.id, label: flow.title, count: flow.steps.length})),
    ...rest.map(part => ({id: part.id, label: part.title.replace(/^\d+[.)]\s*/, ''), count: undefined})), {id: 'whole', label: '글 전체', count: undefined}];
  const shown = list.some(tab => tab.id === picked) ? picked : list[0].id;
  const flow = flows.find(item => item.id === shown), part = rest.find(item => item.id === shown), table = part ? firstTable(part.body) : null;
  return <div className="analysis-view">
    {title && <div className="analysis-head"><h3>{title}</h3></div>}
    <ViewTabs label="흐름 나눠 보기" anchor={anchor} list={list} shown={shown} pick={setPicked} />
    <div className="analysis-panel" role="tabpanel" id={anchor + 'panel'} aria-labelledby={anchor + 'tab' + shown} tabIndex={0}>
      {shown === 'whole' && <DocumentView content={content} />}
      {flow && <>
        {flow.lead && <DocumentView content={flow.lead} />}
        <p className="lane-legend">{[...new Set(flow.steps.map(step => step.who))].length}곳 · {flow.steps.length}단계
          {flow.markName && flow.steps.some(step => step.mark) && <> · <span data-warn={/막힌/.test(flow.markName)}>{flow.markName}</span> {flow.steps.filter(step => step.mark).length}곳</>}</p>
        <LaneDiagram key={flow.id} steps={flow.steps} markName={flow.markName} />
        {flow.after && <DocumentView content={flow.after} />}
        {flow.id === flows[0].id && note && <section className="insight-note" aria-label="읽기 전에"><h4>읽기 전에</h4><DocumentView content={note} /></section>}
      </>}
      {part && (table && table.head.length > 1 && table.rows.length ? <>
        {table.before && <DocumentView content={table.before} />}
        <ul className="analysis-needs insight-rows">{table.rows.map((row, index) => <li key={index}>
          <p><strong><InlineText text={row[0] ?? ''} /></strong></p>
          <dl>{table.head.map((name, at) => at > 0 && row[at] ? <div key={at}><dt>{name}</dt><dd><InlineText text={row[at]} /></dd></div> : null)}</dl>
        </li>)}</ul>
        {table.after && <DocumentView content={table.after} />}
      </> : <DocumentView content={part.body} />)}
    </div>
  </div>;
}

// The systems of a request and what passes between them, as a node wrote it: a "시스템" table and a "연결" table.
// Drawn as boxes and lines by public/system-map.js, the same drawing the 현황판 uses to join several projects.
type SystemMapProject = {id: string; name: string; stages?: {name: string; note: string}[];
  systems: {name: string; owner: string; state: string; does: string; stage?: string; progress?: string; ai?: string}[];
  links: {from: string; to: string; what: string; now: string; then: string}[]};
declare global { interface Window { drawSystemMap?: (container: HTMLElement, projects: SystemMapProject[], options?: {single?: boolean; openProject?: (id: string) => void}) => unknown } }
function systemTables(content: string) {
  const top = splitHeadings(content, 2), rest: (AnalysisPart & {id: string})[] = [];
  let systems: SystemMapProject['systems'] = [], links: SystemMapProject['links'] = [], stages: NonNullable<SystemMapProject['stages']> = [];
  top.parts.forEach((part, index) => {
    const table = firstTable(part.body), at = (test: RegExp) => table ? table.head.findIndex(name => test.test(name)) : -1;
    const from = at(/어디서/), to = at(/어디로/), name = at(/이름|시스템/);
    if (table && from >= 0 && to >= 0 && !links.length) links = table.rows.map(row => ({from: row[from] ?? '', to: row[to] ?? '', what: row[at(/오가는/)] ?? '', now: row[at(/^지금/)] ?? '', then: row[at(/이으면/)] ?? ''}));
    else if (table && name >= 0 && at(/맡은|담당/) >= 0 && !systems.length) systems = table.rows.map(row => ({name: row[name] ?? '', owner: row[at(/맡은|담당/)] ?? '', state: row[at(/상태/)] ?? '', does: row[at(/하는 일/)] ?? '',
      stage: row[at(/단계/)] ?? '', progress: row[at(/진행/)] ?? '', ai: row[at(/^AI/i)] ?? ''}));
    // The steps of the work the systems are grouped by, each with one line on what happens in it.
    else if (table && at(/단계/) >= 0 && at(/설명|흐름|하는 일/) >= 0 && !stages.length) stages = table.rows.map(row => ({name: row[at(/단계/)] ?? '', note: row[at(/설명|흐름|하는 일/)] ?? ''}));
    else rest.push({...part, id: 's' + index});
  });
  return {top, systems, links, stages, rest};
}
// A team's own work can be one thing joined to nothing yet: that is still a map.
const isSystemMap = (content: string) => { const found = systemTables(content); return found.systems.length > 0 && /^##\s+연결/m.test(content); };

function SystemMapCanvas({projects, single, openProject}: {projects: SystemMapProject[]; single?: boolean; openProject?: (id: string) => void}) {
  const box = useRef<HTMLDivElement>(null), [ready, setReady] = useState(Boolean(window.drawSystemMap)), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (window.drawSystemMap) return;
    const found = document.querySelector<HTMLScriptElement>('script[data-system-map]'), script = found ?? document.createElement('script');
    const done = () => setReady(true), broke = () => setFailed(true);
    script.addEventListener('load', done); script.addEventListener('error', broke);
    if (!found) { script.src = '/system-map.js'; script.dataset.systemMap = 'true'; document.head.append(script); }
    return () => { script.removeEventListener('load', done); script.removeEventListener('error', broke); };
  }, []);
  useEffect(() => { if (ready && box.current) window.drawSystemMap?.(box.current, projects, {single, openProject}); }, [ready, projects, single, openProject]);
  return failed ? <p>그림을 불러오지 못했습니다. 새로고침해 주세요.</p> : <div ref={box} className="system-map-box" />;
}

function SystemMapView({content}: {content: string}) {
  const anchor = useId(), [picked, setPicked] = useState('');
  const found = systemTables(content), {top, systems, links, stages, rest} = found;
  const title = top.lead.match(/^#\s+(.+)$/m)?.[1] ?? '', note = top.lead.replace(/^#\s+.+$/m, '').replace(/^>\s?/gm, '').trim();
  // Kept the same between redraws, so the picture is not drawn again (and a picked box let go) on every render.
  const [projects] = useState(() => [{id: 'this', name: title || '이 과제', systems, links, stages}]);
  const list = [{id: 'map', label: '연결 그림', count: undefined as number | undefined}, {id: 'systems', label: '팀이 만든 것', count: systems.length}, {id: 'links', label: '연결', count: links.length},
    ...rest.map(part => ({id: part.id, label: part.title.replace(/^\d+[.)]\s*/, ''), count: undefined})), {id: 'whole', label: '글 전체', count: undefined}];
  const shown = list.some(tab => tab.id === picked) ? picked : 'map', part = rest.find(item => item.id === shown);
  const rows = (items: [string, [string, string][]][]) => <ul className="analysis-needs insight-rows">{items.map(([name, fields], index) => <li key={index}>
    <p><strong><InlineText text={name} /></strong></p>
    <dl>{fields.filter(([, text]) => text && !/^[-–—]$/.test(text.trim())).map(([label, text], at) => <div key={at}><dt>{label}</dt><dd><InlineText text={text} /></dd></div>)}</dl>
  </li>)}</ul>;
  return <div className="analysis-view system-map-view">
    {title && <div className="analysis-head"><h3>{title}</h3></div>}
    <ViewTabs label="시스템 연결 나눠 보기" anchor={anchor} list={list} shown={shown} pick={setPicked} />
    <div className="analysis-panel" role="tabpanel" id={anchor + 'panel'} aria-labelledby={anchor + 'tab' + shown} tabIndex={0}>
      {shown === 'whole' && <DocumentView content={content} />}
      {shown === 'map' && <>
        <p className="lane-legend">우리 회사 팀이 만든 것 {systems.length}개 · 연결 {links.length}개 · 상자를 누르면 이어진 곳만 또렷해집니다.</p>
        <SystemMapCanvas projects={projects} single />
        {note && <section className="insight-note" aria-label="읽기 전에"><h4>읽기 전에</h4><DocumentView content={note} /></section>}
      </>}
      {shown === 'systems' && rows(systems.map(item => [`${item.owner} · ${item.name}`, [['지금 상태', item.state], ['진행', item.progress ?? ''], ['하는 일', item.does]]]))}
      {shown === 'links' && rows(links.map(item => [`${item.from} → ${item.to}`, [['오가는 것', item.what], ['지금', item.now], ['이으면', item.then]]]))}
      {part && <DocumentView content={part.body} />}
    </div>
  </div>;
}

// The interview analysis is one long text. Its sections become tabs, its problems a list that opens one at a time and
// its flows rows of steps. Whatever does not have the expected shape is shown as written, so nothing is left out.
type AnalysisPart = {title: string; body: string};
function splitHeadings(text: string, level: number) {
  const mark = '#'.repeat(level) + ' ', lead: string[] = [], parts: {title: string; lines: string[]}[] = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    if (!fenced && line.startsWith(mark)) parts.push({title: line.slice(mark.length).replace(/\*\*|__/g, '').trim(), lines: []});
    else (parts.at(-1)?.lines ?? lead).push(line);
  }
  // The rule the model draws between sections is not part of either.
  const tidy = (lines: string[]) => lines.join('\n').replace(/\n\s*-{3,}\s*$/, '\n').trim();
  return {lead: tidy(lead), parts: parts.map(part => ({title: part.title, body: tidy(part.lines)})) as AnalysisPart[]};
}

// The first table of a text, with what is written before and after it.
function firstTable(text: string) {
  const lines = text.split(/\r?\n/), start = lines.findIndex((line, index) => /^\s*\|/.test(line) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[index + 1] ?? ''));
  if (start < 0) return null;
  let end = start + 2;
  while (end < lines.length && /^\s*\|/.test(lines[end])) end += 1;
  const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.replace(/\\\|/g, '|').trim());
  return {head: cells(lines[start]), rows: lines.slice(start + 2, end).map(cells),
    before: lines.slice(0, start).join('\n').trim(), after: lines.slice(end).join('\n').trim()};
}

const analysisKinds: [string, RegExp][] = [['summary', /업무 요약/], ['flow', /흐름/], ['findings', /문제|발견/], ['needs', /요구사항/],
  ['next', /다음 회차|확인 질문|후속 질문/]];
const evidenceKinds = ['반복', '상충', '단일'] as const;

function analysisFindings(body: string) {
  const {lead, parts} = splitHeadings(body, 3), found: {id: string; name: string; kind: string; note: string; gist: string; body: string}[] = [], rest: AnalysisPart[] = [];
  for (const part of parts) {
    const match = part.title.match(/^([A-Za-z]{1,3}-?\d+)[.:)]?\s+(.+)$/);
    if (!match) {rest.push(part); continue;}
    const cut = match[2].search(/\s[—–]\s(?!.*\s[—–]\s)/), note = cut < 0 ? '' : match[2].slice(cut + 3).trim();
    found.push({id: match[1], name: cut < 0 ? match[2] : match[2].slice(0, cut).trim(), note,
      // 상충 first: "상충 포함" on a finding matters more than how often it was said.
      kind: ['상충', '반복', '단일'].find(kind => note.includes(kind)) ?? '',
      gist: part.body.match(/^\s*[-*]\s+\*\*상황\*\*\s*[:：]\s*(.+)$/m)?.[1] ?? '', body: part.body});
  }
  return {lead, found, rest};
}

function analysisFlows(body: string) {
  const {lead, parts} = splitHeadings(body, 3), groups: {name: string; rows: {kind: string; steps: string[]}[]}[] = [], rest: AnalysisPart[] = [];
  for (const part of parts) {
    const named = part.title.match(/^(.*?)\s*(정상 경로|예외 경로|업무 흐름)$/);
    const paths = part.body.split(/\n\s*\n/).map(text => text.trim()).filter(Boolean)
      .map(text => text.includes('\n') ? [] : text.split(/\s+→\s+/).map(step => step.replace(/\*\*|__/g, '').trim()));
    if (!paths.length || paths.some(steps => steps.length < 2 || steps.some(step => !step))) {rest.push(part); continue;}
    const name = named?.[1] || part.title, kind = named?.[2] === '예외 경로' ? '예외' : named ? '정상' : '';
    const group = groups.at(-1)?.name === name ? groups.at(-1)! : groups[groups.push({name, rows: []}) - 1];
    group.rows.push(...paths.map(steps => ({kind, steps})));
  }
  return {lead, groups, rest};
}

// A table cell or a short line: marks like **굵게** are drawn, without the paragraph gap around them.
function InlineText({text}: {text: string}) {
  return <Markdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={['img']} components={{p: ({children}) => <>{children}</>}}>{text}</Markdown>;
}

function AnalysisView({content}: {content: string}) {
  const anchor = useId(), [picked, setPicked] = useState('');
  const [opened, setOpened] = useState<Set<string>>(new Set()), [only, setOnly] = useState(''), [jump, setJump] = useState('');
  const top = splitHeadings(content, 2);
  const sections = top.parts.map((part, index) => ({...part, id: 's' + index, label: part.title.replace(/^\d+[.)]\s*/, ''),
    kind: analysisKinds.find(([, test]) => test.test(part.title))?.[0] ?? ''}));
  const of = (kind: string) => sections.find(section => section.kind === kind);
  const findings = of('findings') ? analysisFindings(of('findings')!.body) : null, flows = of('flow') ? analysisFlows(of('flow')!.body) : null;
  const needs = of('needs') ? firstTable(of('needs')!.body) : null, summary = of('summary') ? firstTable(of('summary')!.body) : null;
  const needCards = needs && needs.head.length > 2 && needs.rows.length && needs.rows.every(row => /^[A-Za-z]{1,3}-?\d+$/.test(row[0] ?? '')) ? needs : null;
  const asked = (of('next')?.body.match(/^\s*\d+[.)]\s/gm) ?? []).length;
  const title = top.lead.match(/^#\s+(.+)$/m)?.[1] ?? '', sources = top.lead.replace(/^#\s+.+$/m, '').trim();
  useEffect(() => {
    if (!jump) return;
    document.getElementById(anchor + jump)?.scrollIntoView({block: 'center'});
    setJump('');
  }, [jump, anchor]);
  // An older or differently written result has too little of the expected shape to divide.
  if (sections.filter(section => section.kind).length < 3) return <DocumentView content={content} showAnalysisFlows />;
  const counts: Record<string, number | undefined> = {flow: flows?.groups.length || undefined, findings: findings?.found.length || undefined,
    needs: needCards?.rows.length, next: asked || undefined};
  const list = [...sections.map(section => ({id: section.id, label: section.kind === 'summary' ? '요약' : section.kind === 'findings' ? '문제'
    : section.kind === 'flow' ? '업무 흐름' : section.kind === 'next' ? '다음 질문' : section.label, count: counts[section.kind]})),
    ...(sources ? [{id: 'sources', label: '근거 자료', count: undefined}] : []),
    // The analysis as the node wrote it, in one piece, stays a tab away.
    {id: 'whole', label: '분석 글 전체', count: undefined}];
  const shown = list.some(tab => tab.id === picked) ? picked : list[0].id, current = sections.find(section => section.id === shown);
  const show = (kind: string) => {const section = of(kind); if (section) setPicked(section.id);};
  const openFinding = (id: string) => {show('findings'); setOnly(''); setOpened(new Set(opened).add(id)); setJump(id);};
  const known = new Set(findings?.found.map(item => item.id));
  const stats = [['findings', '문제', findings?.found.length, findings ? evidenceKinds.map(kind => [kind, findings.found.filter(item => item.kind === kind).length] as const)
    .filter(([, count]) => count).map(([kind, count]) => `${kind} ${count}`).join(' · ') : ''], ['needs', '요구사항', needCards?.rows.length, ''],
    ['next', '다음에 물을 질문', asked, ''], ['flow', '업무 흐름', flows?.groups.length, '']] as const;
  const loose = (parts: AnalysisPart[]) => parts.map((part, index) => <DocumentView key={index} content={'### ' + part.title + '\n\n' + part.body} />);
  return <div className="analysis-view">
    {title && <div className="analysis-head"><h3>{title}</h3></div>}
    <ViewTabs label="분석 결과 나눠 보기" anchor={anchor} list={list} shown={shown} pick={setPicked} />
    <div className="analysis-panel" role="tabpanel" id={anchor + 'panel'} aria-labelledby={anchor + 'tab' + shown} tabIndex={0}>
      {shown === 'sources' && <DocumentView content={sources} />}
      {shown === 'whole' && <DocumentView content={content} showAnalysisFlows />}
      {current?.kind === 'summary' && <>
        <ul className="analysis-stats">
          {stats.filter(([, , count]) => count).map(([kind, label, count, note]) => <li key={kind}>
            <button type="button" onClick={() => show(kind)} aria-label={`${label} ${count}건 보기`}>
              <span>{label}</span><b>{count}</b>{note && <small>{note}</small>}
            </button>
          </li>)}
        </ul>
        {summary && summary.head.length > 1 ? <>
          {summary.before && <DocumentView content={summary.before} />}
          <dl className="analysis-summary">
            {summary.rows.map((row, index) => <div key={index}>
              <dt><InlineText text={row[0] ?? ''} /></dt>
              <dd><InlineText text={row[1] ?? ''} />{row.slice(2).filter(Boolean).map((more, at) => <small key={at}><InlineText text={more} /></small>)}</dd>
            </div>)}
          </dl>
          {summary.after && <DocumentView content={summary.after} />}
        </> : <DocumentView content={current.body} />}
      </>}
      {current?.kind === 'flow' && (flows?.groups.length ? <>
        {flows.lead && <DocumentView content={flows.lead} />}
        {flows.groups.map((group, index) => <section className="analysis-route" key={index} aria-label={group.name}>
          <h4>{group.name}</h4>
          {group.rows.map((row, at) => <div key={at} data-kind={row.kind}>
            {row.kind && <b>{row.kind}</b>}
            <ol>{row.steps.map((step, order) => <li key={order}>{step}</li>)}</ol>
          </div>)}
        </section>)}
        {loose(flows.rest)}
      </> : <DocumentView content={current.body} showAnalysisFlows />)}
      {current?.kind === 'findings' && (findings?.found.length ? <>
        {findings.lead && <DocumentView content={findings.lead} />}
        <div className="analysis-filter" role="group" aria-label="근거 종류로 골라 보기">
          {[['', '전체', findings.found.length] as const, ...evidenceKinds.map(kind => [kind, kind, findings.found.filter(item => item.kind === kind).length] as const)]
            .filter(([kind, , count]) => !kind || count).map(([kind, label, count]) =>
              <button type="button" key={kind} aria-pressed={only === kind} onClick={() => setOnly(kind)}>{label} <small>{count}</small></button>)}
          <button type="button" className="analysis-all" onClick={() => setOpened(opened.size ? new Set() : new Set(findings.found.map(item => item.id)))}>
            {opened.size ? '모두 접기' : '모두 펼치기'}</button>
        </div>
        <ul className="analysis-findings">
          {findings.found.filter(item => !only || item.kind === only).map(item => {
            const open = opened.has(item.id);
            return <li key={item.id} id={anchor + item.id} data-open={open}>
              <button type="button" aria-expanded={open} aria-controls={anchor + item.id + 'body'} onClick={() => {
                const next = new Set(opened);
                if (open) next.delete(item.id); else next.add(item.id);
                setOpened(next);
              }}>
                <span className="analysis-id">{item.id}</span>
                <span className="analysis-name"><strong>{item.name}</strong>{!open && item.gist && <small><InlineText text={item.gist} /></small>}</span>
                {item.note && <span className="analysis-kind" data-kind={item.kind}>{item.note}</span>}
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
              </button>
              {open && <div id={anchor + item.id + 'body'}><DocumentView content={item.body} /></div>}
            </li>;
          })}
        </ul>
        {loose(findings.rest)}
      </> : <DocumentView content={current.body} />)}
      {current?.kind === 'needs' && (needCards ? <>
        {needCards.before && <DocumentView content={needCards.before} />}
        <ul className="analysis-needs">
          {needCards.rows.map((row, index) => {
            const rank = needCards.head.findIndex(name => name.includes('우선'));
            return <li key={index}>
              <p><span className="analysis-id">{row[0]}</span>{rank > 0 && row[rank] && <span className="analysis-kind"><InlineText text={row[rank]} /></span>}</p>
              <dl>{needCards.head.map((name, at) => at && at !== rank && row[at] ? <div key={at}>
                <dt>{name}</dt>
                <dd>{/연결|발견/.test(name) && known.size ? row[at].split(/([A-Za-z]{1,3}-?\d+)/).map((piece, order) => known.has(piece)
                  ? <button type="button" key={order} onClick={() => openFinding(piece)} aria-label={piece + ' 문제 보기'}>{piece}</button>
                  : piece.replace(/[,\s]+/g, '') && <span key={order}>{piece}</span>) : <InlineText text={row[at]} />}</dd>
              </div> : null)}</dl>
            </li>;
          })}
        </ul>
        {needCards.after && <DocumentView content={needCards.after} />}
      </> : <DocumentView content={current.body} />)}
      {current && !['summary', 'flow', 'findings', 'needs'].includes(current.kind) && <DocumentView content={current.body} />}
    </div>
  </div>;
}

function DevelopmentTasks({project, onSave}: {project: Project; onSave: (project: Project) => void}) {
  const [view, setView] = useState<'all' | 'high' | 'blocked'>('all');
  const [draft, setDraft] = useState<TaskDraft & {id?: string}>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const priorityOrder = {high: 0, normal: 1, low: 2, '': 3};
  const tasks = [...(project.development_tasks ?? [])].sort((a, b) =>
    priorityOrder[a.priority ?? ''] - priorityOrder[b.priority ?? '']);
  const done = tasks.filter(task => task.status === 'done').length;
  const high = tasks.filter(task => task.priority === 'high' && task.status !== 'done');
  const blocked = tasks.filter(task => task.status === 'blocked');
  const visibleTasks = view === 'blocked' ? blocked : view === 'high' ? high : tasks;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving) return;
    const {id, ...body} = draft;
    setSaving(true);
    setError('');
    try {
      onSave(await api<Project>('/projects/' + project.id + '/development-tasks' + (id ? '/' + id : ''),
        id ? 'PUT' : 'POST', body));
      setDraft(undefined);
      setView('all');
    } catch (error) {
      setError(error instanceof Error ? error.message : '개발 작업을 저장하지 못했습니다.');
    } finally {
      setSaving(false);
    }
  }
  return <div className="dashboard-development">
    <div className="dashboard-task-summary">
      <h4>개발 단위 <small>검수 통과 {done}/{tasks.length}</small></h4>
      {!draft && <div className="dashboard-task-actions">
        {project.steps?.some(step => step.id === '4' && step.status === 'done') &&
          <button type="button" disabled={saving} title="개발 작업 추출 결과의 작업 목록에서 아직 없는 작업만 가져옵니다."
            onClick={() => {
              setSaving(true);
              setError('');
              api<Project>('/projects/' + project.id + '/development-tasks/import', 'POST').then(onSave)
                .catch(error => setError(error instanceof Error ? error.message : '개발 작업을 가져오지 못했습니다.'))
                .finally(() => setSaving(false));
            }}>추출 결과에서 가져오기</button>}
        <button type="button" onClick={() => {setError(''); setDraft({title: '', status: 'todo', owner: '', next_action: ''});}}>개발 작업 추가</button>
      </div>}
    </div>
    {error && !draft && <p className="error" role="alert">{error}</p>}
    <div className="dashboard-task-details">
      {tasks.length > 0 && <div className="dashboard-filters" role="group" aria-label="개발 작업 필터">
        {([['all', '전체', tasks.length], ['high', '우선순위 높음 · 미완료', high.length], ['blocked', '막힘', blocked.length]] as const)
          .map(([id, label, count]) => <button key={id} type="button" aria-pressed={view === id}
            onClick={() => setView(id)}>{label} {count}건</button>)}
      </div>}
      {visibleTasks.length ? <div className="dashboard-task-table-wrap" role="region" aria-label="개발 단위 목록" tabIndex={0}>
        <table className="dashboard-task-table" aria-label="개발 단위별 현황">
          <thead><tr><th scope="col">개발 단위</th><th scope="col">우선순위</th><th scope="col">상태</th>
            <th scope="col">담당자</th><th scope="col">다음 할 일 / 막힌 이유</th><th scope="col">관리</th></tr></thead>
          <tbody>{visibleTasks.map(task => <tr key={task.id}>
            <th scope="row">{task.title}</th>
            <td><span className="dashboard-priority" data-priority={task.priority ?? ''}>{priorities[task.priority ?? '']}</span></td>
            <td><span className="dashboard-task-status" data-status={task.status}>{taskStatuses[task.status]}</span></td>
            <td>{task.owner || '미정'}</td><td>{task.next_action || '—'}</td>
            <td><button type="button" disabled={saving} aria-label={task.title + ' 작업 편집'}
              onClick={() => {setDraft(task); setError('');}}>편집</button></td>
          </tr>)}</tbody>
        </table>
      </div> : <p>{tasks.length ? '해당하는 개발 작업이 없습니다.' : '등록된 개발 작업이 없습니다.'}</p>}
      {draft && <form className="dashboard-task-form" onSubmit={event => void save(event)}>
        <label>작업 이름<input autoFocus required maxLength={120} value={draft.title}
          onChange={event => setDraft({...draft, title: event.target.value})} /></label>
        <label>상태<select aria-label="개발 작업 상태" value={draft.status} onChange={event => setDraft({...draft, status: event.target.value as TaskDraft['status']})}>
          {Object.entries(taskStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>개발 우선순위<select aria-label="개발 우선순위" value={draft.priority ?? ''}
          onChange={event => setDraft({...draft, priority: event.target.value as keyof typeof priorities})}>
          {Object.entries(priorities).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>담당<input maxLength={80} value={draft.owner} onChange={event => setDraft({...draft, owner: event.target.value})} /></label>
        <label>다음 할 일 또는 막힌 이유<input maxLength={240} value={draft.next_action}
          onChange={event => setDraft({...draft, next_action: event.target.value})} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div><button className="primary" disabled={saving}>작업 저장</button>{' '}
          <button type="button" disabled={saving} onClick={() => {setDraft(undefined); setError('');}}>취소</button></div>
      </form>}
    </div>
  </div>;
}

const stepStatusLabels = {done: '완료', next: '다음 차례', waiting: '대기'};

// The canvas flow of a project in one slim row. With onOpen, each step opens its node on the canvas.
function ProjectFlow({steps, compact = false, onOpen}: {
  steps: ProjectStep[]; compact?: boolean; onOpen?: (node: string) => void;
}) {
  const done = steps.filter(step => step.status === 'done').length;
  if (compact) {
    return <span className="project-flow-mini" role="img" aria-label={`${steps.length}단계 중 ${done}단계 완료`}>
      {steps.map(step => <i key={step.id} data-status={step.status} title={step.title + ' · ' + stepStatusLabels[step.status]} />)}
      <span>{done}/{steps.length}단계</span>
    </span>;
  }
  return <ol className="project-flow" aria-label="진행 흐름">
    {steps.map((step, index) => <li key={step.id} data-status={step.status} aria-current={step.status === 'next' ? 'step' : undefined}>
      <button type="button" disabled={!onOpen} onClick={() => onOpen?.(step.id)}
        aria-label={`${step.title}, ${stepStatusLabels[step.status]}`} title={step.title + ' · ' + stepStatusLabels[step.status]}>
        <span className="project-flow-mark" aria-hidden="true">{step.status === 'done' ? '✓' : index + 1}</span>
        <strong>{step.title}</strong>
      </button>
    </li>)}
  </ol>;
}

function dueLabel(project: Project) {
  if (!project.due_date) return undefined;
  const today = new Date();
  const left = Math.round((Date.parse(project.due_date) -
    Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
  const date = `${Number(project.due_date.slice(5, 7))}/${Number(project.due_date.slice(8))}`;
  return {urgent: left <= 3, text: `마감 ${date} · ${left < 0 ? -left + '일 지남' : left === 0 ? '오늘' : 'D-' + left}`};
}

// What the project needs next: the user's own note, else the next step of the flow.
function nextStepText(project: Project) {
  if (project.next_action) return project.next_action;
  if (!project.steps?.length) return '캔버스에 노드 추가';
  const next = project.steps.find(step => step.status === 'next');
  return next ? next.title + (next.id === 'approve' ? ' 필요' : ' 진행') : '모든 단계 완료';
}

function ProjectOverview({project, openNode}: {project: Project; openNode: (node: string, round?: number) => void}) {
  // This project's own record. It starts with the latest five and grows in place.
  const [activityShown, setActivityShown] = useState(5);
  const [activity, setActivity] = useState<CalendarEvent[] | null>(null);
  const currentRound = project.interview_round ?? 1;
  // Interview rounds repeat, so each round has its own flow. The current round shows first.
  const rounds = project.rounds?.length ? project.rounds : [{number: currentRound, steps: project.steps ?? []}];
  const history = rounds.filter(item => item.number !== currentRound);
  // The flow can show a past round in place. Its canvas opens only from the separate button.
  const [shownRound, setShownRound] = useState(currentRound);
  const shown = rounds.find(item => item.number === shownRound) ?? rounds[rounds.length - 1];
  const pastShown = shown.number !== currentRound;
  useEffect(() => {
    let active = true;
    setActivity(null);
    api<CalendarEvent[]>('/projects/' + project.id + '/activity').then(items => {
      if (active) setActivity(items);
    }).catch(() => {if (active) setActivity([]);});
    return () => {active = false;};
  }, [project.id]);
  const stage = project.progress_stage ?? project.stage;
  const steps = project.steps ?? [];
  const status = (id: string) => steps.find(step => step.id === id)?.status;
  const due = stage === 'completed' ? undefined : dueLabel(project);
  const tasks = project.development_tasks ?? [];
  // Only things a person has to act on.
  const attention = [
    ...(status('approve') === 'next' || (status('3') === 'done' && status('approve') && status('approve') !== 'done')
      ? [{text: 'AX 기획서 승인이 필요합니다.', node: 'approve'}] : []),
    ...(project.recordings_to_transcribe
      ? [{text: `텍스트로 변경하지 않은 녹음이 ${project.recordings_to_transcribe}개 있습니다.`, node: 'interview'}] : []),
    ...(due?.urgent ? [{text: due.text.replace('마감', '마감일') + '.', node: undefined}] : []),
    ...(tasks.some(task => task.status === 'blocked')
      ? [{text: `막힌 개발 작업이 ${tasks.filter(task => task.status === 'blocked').length}건 있습니다.`, node: '4'}] : []),
    ...(tasks.some(task => task.status === 'review')
      ? [{text: `검수를 기다리는 개발 작업이 ${tasks.filter(task => task.status === 'review').length}건 있습니다.`, node: '4'}] : []),
  ];
  return <section className="project-overview" aria-label="프로젝트 진행 상황">
    <div className="project-overview-summary">
      <span className="badge" data-stage={stage}>{stages[stage]}</span>
      <span>{project.interview_round ?? 1}차 인터뷰</span>
      {due ? <span data-urgent={due.urgent}>{due.text}</span> : <span>마감일 없음</span>}
      <strong>다음 · {nextStepText(project)}</strong>
    </div>
    <div className="project-flow-heading">
      <h3>진행 흐름</h3>
      <span>{shown.number}차 {pastShown ? '기록' : '진행 중'}</span>
      {pastShown && <button type="button" onClick={() => openNode('', shown.number)}>
        {shown.number}차 캔버스 열기 <span aria-hidden="true">→</span>
      </button>}
      {history.length > 0 && <select aria-label="흐름을 볼 회차" value={shown.number}
        onChange={event => setShownRound(Number(event.target.value))}>
        {[...rounds].reverse().map(item => <option key={item.number} value={item.number}>
          {item.number}차 {item.number === currentRound ? '진행 중' : '기록'}
        </option>)}
      </select>}
    </div>
    {shown.steps.length > 0 && <ProjectFlow steps={shown.steps}
      onOpen={node => openNode(node, pastShown ? shown.number : undefined)} />}
    {tasks.length > 0 && <p className="project-overview-tasks">
      <strong>개발 작업 {tasks.length}건</strong>
      {(Object.keys(taskStatuses) as (keyof typeof taskStatuses)[]).filter(status => tasks.some(task => task.status === status))
        .map(status => <span key={status} data-status={status}>
          <i aria-hidden="true" style={{background: taskColors[status]}} />{taskStatuses[status]} {tasks.filter(task => task.status === status).length}건
        </span>)}
    </p>}
    <div className="project-overview-panels">
      <div>
        <h3>확인이 필요한 것</h3>
        {attention.length === 0 ? <p>지금 확인할 일이 없습니다.</p>
          : <ul className="project-attention">{attention.map(item => <li key={item.text}>
            <span>{item.text}</span>
            {item.node && <button type="button" aria-label={item.text + ' 보기'} onClick={() => openNode(item.node)}>
              보기 <span aria-hidden="true">→</span>
            </button>}
          </li>)}</ul>}
      </div>
      <div>
        <h3>이 프로젝트의 기록</h3>
        {activity === null ? <p>불러오는 중…</p> : activity.length === 0 ? <p>기록된 활동이 없습니다.</p>
          : <>
            <ul className="project-activity">{activity.slice(0, activityShown).map((event, index) => <li key={index}>
              <time>{Number(event.day.slice(5, 7))}/{Number(event.day.slice(8))} {event.time}</time>
              <span title={event.label}>{event.label}</span>
            </li>)}</ul>
            {activity.length > 5 && <button type="button" className="project-activity-more"
              aria-expanded={activityShown > 5}
              onClick={() => setActivityShown(activityShown >= activity.length ? 5 : activityShown + 10)}>
              {activityShown >= activity.length ? '접기' : `이전 기록 ${activity.length - activityShown}건 더 보기`}
            </button>}
          </>}
      </div>
    </div>
  </section>;
}

function ProjectProgress({stage: currentStage}: {stage: Draft['stage']}) {
  const currentIndex = projectStages.indexOf(currentStage);
  return <span className="dashboard-project-progress">
    <span>진척도 <strong>{stages[currentStage]}</strong></span>
    <span className="dashboard-project-steps">
      {projectStages.map((stage, index) => <span key={stage} aria-current={stage === currentStage ? 'step' : undefined}
        data-step={stage === currentStage ? 'current' : index < currentIndex ? 'past' : 'upcoming'}>{stages[stage]}</span>)}
    </span>
  </span>;
}

function ProjectProgressDetail({project, close, openProject, onSave}: {
  project: Project; close: () => void; openProject: () => void; onSave: (project: Project) => void;
}) {
  return <section className="dashboard-progress-detail" id="dashboard-project-detail" aria-labelledby="dashboard-project-detail-title">
    <div className="prototype-dialog-heading">
      <h3 id="dashboard-project-detail-title">{project.name} · 프로젝트 상세</h3>
      <button type="button" onClick={close}>접기</button>
    </div>
    <p className="dashboard-project-description">{project.description || '등록된 프로젝트 설명이 없습니다.'}</p>
    <div className="dashboard-project-meta">
      <span className="dashboard-priority" data-priority={project.priority ?? ''}>프로젝트 우선순위 <strong>{priorities[project.priority ?? '']}</strong></span>
      <span>목표일 {project.due_date ?? '미정'}</span>
      {(project.interview_round ?? 1) > 1 && <span>↻ {project.interview_round}차 후속 인터뷰</span>}
    </div>
    {project.next_action && <p className="dashboard-next-action"><strong>다음 할 일</strong> {project.next_action}</p>}
    <DevelopmentTasks project={project} onSave={onSave} />
    <button type="button" onClick={openProject}>캔버스 열기 <span aria-hidden="true">→</span></button>
  </section>;
}

function App() {
  const [account, setAccount] = useState<Account | null>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const importTarget = useRef<Project | undefined>(undefined);
  const importDialog = useRef<HTMLDialogElement>(null);
  const [importDraft, setImportDraft] = useState<{bundle: Record<string, unknown>; name: string; target?: Project; saveToLibrary?: boolean}>();
  const [savedWorkflows, setSavedWorkflows] = useState<{id: string; name: string}[]>([]);
  const [libraryMessage, setLibraryMessage] = useState('');
  useEffect(() => {
    if (!libraryMessage) return;
    const timer = window.setTimeout(() => setLibraryMessage(''), 3500);
    return () => window.clearTimeout(timer);
  }, [libraryMessage]);
  const [importRevision, setImportRevision] = useState(0);
  useEffect(() => {
    if (importDraft && !importDialog.current?.open) importDialog.current?.showModal();
  }, [importDraft]);
  const questionnaireDialog = useRef<HTMLDialogElement>(null);
  const [summaryView, setSummaryView] = useState<'projects' | 'stats' | 'form'>('projects');
  const surveyFormDirty = useRef(false);
  // Leaving the survey editor with changes that were not saved asks first.
  const keepSurveyEdits = () => surveyFormDirty.current && !confirm('저장하지 않은 변경이 있습니다. 나갈까요?');
  const [createMenu, setCreateMenu] = useState(false);
  const createMenuBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!createMenu) return;
    const outside = (event: PointerEvent) => {if (!createMenuBox.current?.contains(event.target as Node)) setCreateMenu(false);};
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [createMenu]);
  const [questionnaireProject, setQuestionnaireProject] = useState('');
  const [items, setItems] = useState<Project[]>([]);
  const [progressProjectId, setProgressProjectId] = useState<string>();
  const [homeView, setHomeView] = useState<'dashboard' | 'calendar' | 'board' | 'survey' | 'meeting' | 'tasks' | 'prototype'>('dashboard');
  const [boardHeight, setBoardHeight] = useState(900);
  const boardSheet = useRef<number | null>(null);
  // Project list filters: text, stage, and what needs a look.
  const [listQuery, setListQuery] = useState('');
  const [listStage, setListStage] = useState<'' | Draft['stage']>('');
  const [listState, setListState] = useState<'' | 'attention' | 'due' | 'active'>('');
  const [listSort, setListSort] = useState<'name' | 'name-desc' | 'recent' | 'progress' | 'due'>('recent');
  // The list shows a first batch and grows on request, so the home screen stays short however many projects there are.
  const listBatch = 12;
  const [listShown, setListShown] = useState(listBatch);
  const projectList = useRef<HTMLUListElement>(null);
  const listFocus = useRef(-1);
  useEffect(() => {setListShown(listBatch);}, [listQuery, listStage, listState, listSort]);
  useEffect(() => {
    // After "더 보기", the keyboard continues from the first project that was just added.
    if (listFocus.current < 0) return;
    projectList.current?.querySelectorAll<HTMLButtonElement>('.project-open')[listFocus.current]?.focus();
    listFocus.current = -1;
  }, [listShown]);
  const progressProject = items.find(item => item.id === progressProjectId);
  function updateDashboardProject(saved: Project) {
    setItems(previous => previous.map(project => project.id === saved.id ? saved : project));
  }
  const [comparisonView, setComparisonView] = useState<'progress' | 'rating' | 'themes'>('progress');
  const [dashboardFilter, setDashboardFilter] = useState<Draft['stage'] | 'all' | 'attention' | 'due'>('all');
  const comparisonDialog = useRef<HTMLDialogElement>(null);
  function showComparison(filter: typeof dashboardFilter) {
    setDashboardFilter(filter);
    comparisonDialog.current?.showModal();
  }
  function filterDashboard(filter: typeof dashboardFilter) {
    setDashboardFilter(filter);
  }
  function toggleProjectDetails(id: string) {
    setProgressProjectId(current => current === id ? undefined : id);
    comparisonDialog.current?.close();
    if (!window.matchMedia('(min-width: 1100px)').matches) {
      document.getElementById('dashboard-heading')?.scrollIntoView({block: 'start'});
    }
  }
  const [draft, setDraft] = useState<Draft>(blank);
  const [attachmentProject, setAttachmentProject] = useState<string | null>(() =>
    new URLSearchParams(location.search).get('surveyProject') ?? history.state?.axProject ?? null);
  const selectedProject = items.find(item => item.id === attachmentProject);
  const [editorOpen, setEditorOpen] = useState(false);
  const projectEditor = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = projectEditor.current;
    if (editorOpen && dialog && !dialog.open) dialog.showModal();
  }, [editorOpen]);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  function reset() {setEditorOpen(false); setEditing(null); setDraft(blank);}
  // A dashboard step opens its project with that node selected.
  const [openingNode, setOpeningNode] = useState<string>();
  const [openingRound, setOpeningRound] = useState<number>();
  function openProject(id: string, node?: string, round?: number) {
    if (id === attachmentProject) return;
    setOpeningNode(node);
    setOpeningRound(round);
    history.pushState({...history.state, axProject: id}, '');
    setAttachmentProject(id);
  }
  // 현황판 is its own page (public/board-prototype.html) shown in a frame as tall as the board, so the page scrolls
  // as one. The board tells this page how tall it is, asks it to open a project's canvas, to bring a
  // part of it into view, and, while one of its sheets is open, to let the frame fill the window. Only its own frame is heard.
  const boardFrame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    function fromBoard(event: MessageEvent) {
      const frame = boardFrame.current;
      if (event.origin !== location.origin || !frame || event.source !== frame.contentWindow) return;
      const asked = event.data as {type?: unknown; id?: unknown; height?: unknown; top?: unknown; open?: unknown} | null;
      if (!asked) return;
      const above = document.querySelector('.workspace-header')?.getBoundingClientRect().bottom ?? 0;
      const frameTop = frame.getBoundingClientRect().top + window.scrollY;
      if (asked.type === 'ax-open-project' && typeof asked.id === 'string' && items.some(item => item.id === asked.id)) {
        reset(); openProject(asked.id);
      } else if (asked.type === 'ax-board-height' && typeof asked.height === 'number' && Number.isFinite(asked.height)) {
        setBoardHeight(Math.max(480, Math.ceil(asked.height)));
      } else if (asked.type === 'ax-board-scroll' && typeof asked.top === 'number') {
        window.scrollTo({top: frameTop + asked.top - above - 12, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
      } else if (asked.type === 'ax-board-sheet') {
        if (asked.open) {
          // A sheet is drawn inside the frame, so the frame is made to fill the window under the header while it is open.
          const rect = frame.getBoundingClientRect(), room = window.innerHeight - above;
          if (boardSheet.current === null) boardSheet.current = window.scrollY;
          frame.style.minHeight = room + 'px';
          if (Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, above) < room - 1) window.scrollTo({top: frameTop - above});
        } else if (boardSheet.current !== null) {
          frame.style.minHeight = '';
          window.scrollTo({top: boardSheet.current});
          boardSheet.current = null;
        }
        frame.contentWindow?.postMessage({type: 'ax-board-placed'}, location.origin);
      }
    }
    window.addEventListener('message', fromBoard);
    return () => window.removeEventListener('message', fromBoard);
  });
  function goHome() {
    reset();
    if (attachmentProject && history.state?.axProject === attachmentProject) {
      history.back();
    } else {
      setAttachmentProject(null);
      if (account) void load().catch(report);
    }
  }
  useEffect(() => {
    function onHistoryChange(event: PopStateEvent) {
      const project = event.state?.axProject ?? null;
      reset();
      setAttachmentProject(project);
      if (!project && account) void load().catch(report);
    }
    window.addEventListener('popstate', onHistoryChange);
    return () => window.removeEventListener('popstate', onHistoryChange);
  }, [account]);
  function signOut() {
    history.replaceState({...history.state, axProject: null}, '');
    setAccount(null); setItems([]); setSavedWorkflows([]); setLibraryMessage(''); setAttachmentProject(null); reset();
  }
  function report(e: unknown) {
    if (e instanceof ApiError && e.status === 401 && account) signOut();
    setError(e instanceof Error ? e.message : '오류가 발생했습니다.');
  }
  async function load() {setItems(await api<Project[]>('/projects'));}
  useEffect(() => {
    api<Account>('/auth/me').then(async user => {await load(); setAccount(user);})
      .catch(e => {if (!(e instanceof ApiError && e.status === 401)) report(e);})
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    if (!account || selectedProject) return;
    const controller = new AbortController();
    api<typeof savedWorkflows>('/workflow-library', 'GET', undefined, controller.signal)
      .then(entries => {if (!controller.signal.aborted) setSavedWorkflows(entries);})
      .catch(e => {if (!controller.signal.aborted) report(e);});
    return () => controller.abort();
  }, [account, selectedProject?.id]);
  async function action(fn: () => Promise<void>) {
    setError(''); setBusy(true);
    try {await fn();} catch (e) {report(e);} finally {setBusy(false);}
  }
  function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const {email, password} = Object.fromEntries(new FormData(e.currentTarget));
    void action(async () => {const user = await api<Account>('/auth/login', 'POST', {email, password}); await load(); setAccount(user);});
  }
  function chooseWorkflowImport(target?: Project) {
    importTarget.current = target;
    importInput.current?.click();
  }

  function readWorkflowImport(file: File, target?: Project) {
    void action(async () => {
      if (file.size > 4 * 1024 * 1024) throw new Error('워크플로우 파일은 4MB 이하로 올려 주세요.');
      let bundle: unknown;
      try {bundle = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));}
      catch {throw new Error('올바른 JSON 파일을 선택하세요.');}
      if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle) ||
          !('format' in bundle) || bundle.format !== 'ax-consulting-hub/workflow') {
        throw new Error('AXFJ Consulting Hub에서 다운로드한 워크플로우 JSON을 선택하세요.');
      }
      const name = ('name' in bundle && typeof bundle.name === 'string' ? bundle.name.trim() : '')
        || file.name.replace(/(?:\.workflow)?\.json$/i, '');
      setImportDraft({bundle: bundle as Record<string, unknown>, name: target?.name ?? name.slice(0, 120), target});
    });
  }

  function submitWorkflowImport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!importDraft || busy) return;
    const {target, bundle, name} = importDraft;
    if (!name.trim()) return;
    void action(async () => {
      if (importDraft.saveToLibrary) {
        const entry = await api<(typeof savedWorkflows)[number]>('/workflow-library', 'POST', {...bundle, name: name.trim()});
        setSavedWorkflows(previous => [...previous, entry].sort((a, b) => a.name.localeCompare(b.name)));
        setLibraryMessage(name.trim());
        setImportDraft(undefined);
        return;
      }
      const saved = await api<Project>(target ? '/projects/' + target.id + '/workflow/import' : '/workflows/import',
        'POST', {...bundle, name: name.trim()});
      setItems(previous => [...previous.filter(item => item.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
      openProject(saved.id);
      setImportRevision(previous => previous + 1);
      setImportDraft(undefined);
    });
  }

  function editProject(project: Project) {
    setEditing(project.id);
    setDraft({name: project.name, description: project.description, stage: project.stage,
      priority: project.priority ?? '', due_date: project.due_date ?? null, next_action: project.next_action ?? '',
      effect_before: project.effect_before ?? '', effect_after: project.effect_after ?? '', effect_note: project.effect_note ?? '',
      indicators: project.indicators ?? []});
    setEditorOpen(true);
    setError('');
  }
  function removeProject(project: Project) {
    if (!window.confirm(`‘${project.name}’ 프로젝트를 삭제할까요? 워크플로우, 녹음, 첨부 파일과 실행 결과가 삭제되며 복구할 수 없습니다.`)) return;
    void action(async () => {
      await api('/projects/' + project.id, 'DELETE');
      setItems(previous => previous.filter(item => item.id !== project.id));
      setQuestionnaireProject(previous => previous === project.id ? '' : previous);
      if (attachmentProject === project.id) goHome();
      else reset();
    });
  }
  const editingProject = items.find(item => item.id === editing);
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void action(async () => {
      const saved = await api<Project>(editing ? '/projects/' + editing : '/projects', editing ? 'PUT' : 'POST', editing ? draft : {...draft, empty_canvas: true});
      setItems(prev => [...prev.filter(item => item.id !== saved.id), saved].sort((a,b) => a.name.localeCompare(b.name)));
      reset();
      if (!editing) openProject(saved.id);
    });
  }
  const stageOf = (item: Project) => item.progress_stage ?? item.stage;
  const needsAttention = (item: Project) => stageOf(item) !== 'completed' &&
    (stageOf(item) === 'review' || item.development_tasks?.some(task => task.status === 'blocked' || task.status === 'review'));
  const dueSoon = (item: Project) => {
    if (!item.due_date || stageOf(item) === 'completed') return false;
    const today = new Date();
    const day = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    return Date.parse(item.due_date) - day <= 3 * 86400000;
  };
  const listFiltered = Boolean(listQuery.trim() || listStage || listState);
  const listWords = listQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const listItems = items.filter(item => {
    const text = (item.name + ' ' + (item.description ?? '') + ' ' + (item.next_action ?? '')).toLowerCase();
    return listWords.every(word => text.includes(word)) &&
      (!listStage || stageOf(item) === listStage) &&
      (!listState || (listState === 'attention' ? needsAttention(item)
        : listState === 'due' ? dueSoon(item) : stageOf(item) !== 'completed' && stageOf(item) !== 'intake'));
  }).sort((a, b) => {
    const byName = a.name.localeCompare(b.name, 'ko');
    const doneRatio = (item: Project) => item.steps?.length
      ? item.steps.filter(step => step.status === 'done').length / item.steps.length : 0;
    return listSort === 'name-desc' ? -byName
      // Newest first. Projects with no known date go last.
      : listSort === 'recent' ? (b.created ?? 0) - (a.created ?? 0) || byName
      : listSort === 'progress' ? doneRatio(b) - doneRatio(a) || byName
      // Projects without a due date go last.
      : listSort === 'due' ? (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || byName
      : byName;
  });
  const visibleItems = items.filter(item => dashboardFilter === 'all' ||
    (dashboardFilter === 'attention' ? needsAttention(item) :
      dashboardFilter === 'due' ? dueSoon(item) : stageOf(item) === dashboardFilter));
  const stageCounts = Object.entries(stages).map(([stage, label]) => ({stage: stage as Draft['stage'], label,
    count: items.filter(item => stageOf(item) === stage).length}));
  const completedProjects = stageCounts.find(stage => stage.stage === 'completed')!.count;
  const ongoingProjects = items.length - completedProjects - stageCounts[0].count;
  const developmentTasks = (progressProject ? [progressProject] : items).flatMap(item => item.development_tasks ?? []);
  const distribution = progressProject ? (Object.keys(taskColors) as TaskDraft['status'][]).map(status => ({
    label: taskStatuses[status], count: developmentTasks.filter(task => task.status === status).length, color: taskColors[status],
  })) : stageCounts.map(({stage, label, count}) => ({label, count, color: stageColors[stage]}));
  const distributionTotal = progressProject ? developmentTasks.length : items.length;
  const verifiedTasks = developmentTasks.filter(task => task.status === 'done').length;
  const ongoingPercent = items.length ? Math.round(ongoingProjects / items.length * 100) : 0;
  const verifiedPercent = developmentTasks.length ? Math.round(verifiedTasks / developmentTasks.length * 100) : 0;
  const stageSegments = distribution.reduce<{end: number; stops: string[]}>((chart, {color, count}) => {
    if (!count) return chart;
    const end = chart.end + count / distributionTotal * 100;
    return {end, stops: [...chart.stops, color + ' ' + chart.end + '% ' + end + '%']};
  }, {end: 0, stops: []}).stops;
  function showHome(view: typeof homeView) {
    if (homeView === 'survey' && view !== 'survey' && keepSurveyEdits()) return;
    if (view !== 'survey') surveyFormDirty.current = false;
    goHome(); setHomeView(view);
  }
  const questionnaire = <dialog ref={questionnaireDialog} className="prototype-dialog questionnaire-dialog" aria-label="AI 대면 인터뷰지">
    <div className="prototype-dialog-heading">
      <h2>AI 대면 인터뷰지</h2>
      <button type="button" onClick={() => questionnaireDialog.current?.close()}>닫기</button>
    </div>
    <label>프로젝트<select value={questionnaireProject} onChange={event => setQuestionnaireProject(event.target.value)}>
      {items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
    {questionnaireProject && <InterviewQuestionnaire key={questionnaireProject} projectId={questionnaireProject} />}
  </dialog>;
  return <>
    <header className="workspace-header"><button type="button" className="workspace-brand" aria-label="AXFJ Consulting Hub 홈" onClick={() => showHome('dashboard')}><span aria-hidden="true">{/* AXFJ as a smiling face made of its own letters: the hook of the J runs long to the left under A, X and F. */}
      <svg viewBox="0 0 60 34" width="60" height="34" focusable="false">
        <text x="6" y="17.5" fontSize="14" fontWeight="800" letterSpacing="1.5" fill="currentColor">AXF</text>
        <path d="M50 8 V18 C50 27 41 30 30 30 C19.5 30 11.5 27 8 21.5" fill="none" stroke="currentColor" strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round" />
      </svg></span> Consulting Hub</button>{account && !selectedProject && <nav className="workspace-nav" aria-label="주 메뉴">
      <button type="button" aria-current={!selectedProject && homeView === 'dashboard' ? 'page' : undefined}
        onClick={() => showHome('dashboard')}>프로젝트</button>
      <button type="button" aria-current={!selectedProject && homeView === 'calendar' ? 'page' : undefined}
        onClick={() => showHome('calendar')}>캘린더</button>
      <button type="button" aria-current={!selectedProject && homeView === 'board' ? 'page' : undefined}
        onClick={() => showHome('board')}>현황판</button>
      <button type="button" aria-current={!selectedProject && homeView === 'survey' ? 'page' : undefined}
        onClick={() => showHome('survey')}>설문</button>
      <button type="button" aria-current={!selectedProject && homeView === 'meeting' ? 'page' : undefined}
        onClick={() => showHome('meeting')}>회의록</button>
      {/* A trial of the 과제 screen as a report. */}
      <button type="button" aria-current={!selectedProject && homeView === 'prototype' ? 'page' : undefined}
        onClick={() => showHome('prototype')}>Prototype</button>
    </nav>}{account && <div>{account.email && <span>{account.email}</span>}
      {!account.local && <button disabled={busy} onClick={() => void action(async () => {await api('/auth/logout', 'POST'); signOut();})}>로그아웃</button>}</div>}</header>
    <main className={selectedProject ? 'project-workspace' : account ? 'workspace-home-page' : undefined}>
      {error && <p role="alert" className="error">{error}</p>}
      {!ready ? <p role="status">불러오는 중…</p> : !account ?
        <form className="card login" onSubmit={login}>
          <h1>로그인</h1><p>발급받은 사내 계정으로 로그인하세요.</p>
          <label>이메일<input name="email" type="email" required autoComplete="username" /></label>
          <label>비밀번호<input name="password" type="password" required autoComplete="current-password" /></label>
          <button className="primary" disabled={busy}>로그인</button>
        </form> :
        <div className={selectedProject ? 'workspace' : 'workspace workspace-home'}>
        <input ref={importInput} type="file" accept=".json,application/json" hidden style={{display: 'none'}} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) readWorkflowImport(file, importTarget.current);
        }} />
        {importDraft && <dialog ref={importDialog} className="card workspace-editor" aria-labelledby="workflow-import-title"
          onCancel={event => {event.preventDefault(); if (!busy) setImportDraft(undefined);}}>
          <h2 id="workflow-import-title">{importDraft.saveToLibrary ? '공통 워크플로우로 저장' : '워크플로우 가져오기'}</h2>
          <form onSubmit={submitWorkflowImport}>
            {importDraft.target ? <p>‘{importDraft.target.name}’의 빈 캔버스로 가져옵니다.</p>
              : <label>{importDraft.saveToLibrary ? '워크플로우 이름' : '프로젝트 이름'}<input autoFocus required maxLength={120} value={importDraft.name}
                  onChange={event => setImportDraft({...importDraft, name: event.target.value})} /></label>}
            {error && <p role="alert" className="error">{error}</p>}
            <div className="workspace-editor-actions">
              <button className="primary" disabled={busy || !importDraft.name.trim()}>
                {importDraft.saveToLibrary ? (busy ? '저장 중…' : '저장') : busy ? '가져오는 중…' : importDraft.target ? '가져오기' : '프로젝트 만들기'}
              </button>
              {!importDraft.target && !importDraft.saveToLibrary && <button type="button" disabled={busy}
                onClick={() => setImportDraft({...importDraft, saveToLibrary: true})}>공통 목록에 저장</button>}
              <button type="button" disabled={busy} onClick={() => {setImportDraft(undefined); setError('');}}>취소</button>
            </div>
          </form>
        </dialog>}
        {libraryMessage && <div className="workflow-library-toast" role="status">
          <span className="workflow-library-toast-check" aria-hidden="true">✓</span>
          <div><strong>공통 워크플로우 저장 완료</strong><span>{libraryMessage}</span></div>
        </div>}
        {!selectedProject && questionnaire}
        {!selectedProject && homeView === 'calendar' &&
          <ProjectCalendar projects={items} openProject={openProject} close={() => setHomeView('dashboard')} />}
        {/* The 과제 menu is gone: the board shows the requests, and its 판단 기준 button opens the criteria. */}
        {/* The trial is its own page (public/report-prototype.html), shown whole, so it can be dropped or moved in later without untangling. */}
        {/* 현황판 (public/board-prototype.html): scores, where each request stands and what comes next, on one page. */}
        {!selectedProject && homeView === 'board' && <iframe ref={boardFrame} className="board-frame" title="현황판" src="/board-prototype.html?embed=1" style={{height: boardHeight}} />}
        {!selectedProject && homeView === 'prototype' && <iframe className="prototype-menu" title="과제 보고 화면 시안" src="/report-prototype.html" />}
        {!selectedProject && homeView === 'meeting' && <MeetingNotes />}
        {!selectedProject && homeView === 'survey' && <div className="survey-home">
          <div className="calendar-top"><h1>설문</h1></div>
          <nav className="execution-tabs survey-summary-tabs" aria-label="보기 선택">
            {([['projects', '프로젝트별 요약'], ['stats', '전체 응답 통계'], ['form', '설문지']] as const).map(([id, label]) =>
              <button key={id} type="button" aria-pressed={summaryView === id} onClick={() => {
                if (summaryView === 'form' && id !== 'form' && keepSurveyEdits()) return;
                if (id !== 'form') surveyFormDirty.current = false;
                setSummaryView(id);
              }}>{label}</button>)}
          </nav>
          {summaryView === 'stats' && <SurveyStats />}
          {summaryView === 'projects' && <SurveySummaries
            openQuestionnaire={id => {setQuestionnaireProject(id); questionnaireDialog.current?.showModal();}}
            openProject={id => {reset(); openProject(id);}} />}
          {summaryView === 'form' && <div className="survey-form-surface"><SurveyFormEditor dirty={surveyFormDirty} /></div>}
        </div>}
        {!selectedProject && homeView === 'dashboard' && <><div className="workspace-intro">
          <div><p className="workspace-eyebrow">AXFJ CONSULTING HUB</p>
            <h1>프로젝트</h1>
            <p>인터뷰에서 기획서와 화면 시안까지, 프로젝트별로 관리하세요.</p>
          </div>
          <div className="workspace-create-actions create-menu" ref={createMenuBox}
            onKeyDown={event => {
              if (event.key === 'Escape' && createMenu) {
                setCreateMenu(false);
                createMenuBox.current?.querySelector<HTMLButtonElement>('.workspace-create')?.focus();
              }
              if (!createMenu || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
              event.preventDefault();
              const entries = [...createMenuBox.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
              const at = entries.indexOf(document.activeElement as HTMLButtonElement);
              entries[(at + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length]?.focus();
            }}>
            <button className="primary workspace-create" disabled={busy} aria-haspopup="menu" aria-expanded={createMenu}
              onClick={() => setCreateMenu(!createMenu)}><span aria-hidden="true">＋</span> 새 프로젝트 <i aria-hidden="true">▾</i></button>
            {createMenu && <div className="create-menu-list" role="menu" aria-label="새 프로젝트">
              <button type="button" role="menuitem" autoFocus onClick={() => {
                setCreateMenu(false); setEditing(null); setDraft(blank); setEditorOpen(true); setError('');
              }}><strong>빈 프로젝트</strong><small>이름과 일정부터 직접 입력합니다</small></button>
              <button type="button" role="menuitem" onClick={() => {setCreateMenu(false); chooseWorkflowImport();}}>
                <strong>워크플로우 JSON 가져오기</strong><small>내보낸 파일로 프로젝트를 만듭니다</small></button>
              <p>저장된 워크플로우 선택</p>
              {savedWorkflows.length ? savedWorkflows.map(entry => <button key={entry.id} type="button" role="menuitem" className="create-menu-saved"
                onClick={() => {
                  setCreateMenu(false);
                  void action(async () => {
                    const bundle = await api<Record<string, unknown>>('/workflow-library/' + entry.id);
                    setImportDraft({bundle, name: entry.name});
                  });
                }}>{entry.name}</button>) : <span>저장된 워크플로우 없음</span>}
            </div>}
          </div>
        </div>
        <section className="dashboard-board" aria-labelledby="dashboard-heading">
          <div className="dashboard-board-heading">
            <div>
              <h2 id="dashboard-heading">프로젝트 대시보드</h2>
              <p className="dashboard-scope" aria-live="polite">{progressProject ? '선택한 프로젝트 · ' + progressProject.name : '전체 프로젝트 현황'}</p>
            </div>
            <div className="dashboard-heading-actions">
              {progressProject && <button type="button" onClick={() => setProgressProjectId(undefined)}>전체 현황으로 돌아가기</button>}
              <button type="button" aria-haspopup="dialog" onClick={() => showComparison('all')}>진척도·우선순위 비교</button>
            </div>
          </div>
          {progressProject && <ProjectOverview key={progressProject.id} project={progressProject}
            openNode={(node, round) => {reset(); openProject(progressProject.id, node, round);}} />}
          <div className="dashboard-board-grid">
            {!progressProject && <div className="dashboard-kpis">
              <button type="button" onClick={() => showComparison('all')}><span>전체 프로젝트</span><strong>{items.length}</strong></button>
              <button type="button" onClick={() => showComparison('attention')}><span>확인 필요</span><strong>{items.filter(needsAttention).length}</strong></button>
              <button type="button" onClick={() => showComparison('due')}><span>마감 임박·경과</span><strong>{items.filter(dueSoon).length}</strong></button>
            </div>}
            {!progressProject && <TodaySummary openCalendar={() => setHomeView('calendar')} openProject={openProject} />}
            {/* The selected project shows its own overview above instead of these summary panels. */}
            {!progressProject && <>
            <section className="dashboard-panel dashboard-distribution">
              <h3>{progressProject ? '개발 작업 상태 분포' : '프로젝트 단계 분포'}</h3>
              <div className="dashboard-distribution-body">
                <div className="dashboard-donut" style={stageSegments.length ? {background: 'conic-gradient(' + stageSegments.join(', ') + ')'} : undefined}>
                  <span><strong>{distributionTotal}</strong>{progressProject ? '개발 작업' : '전체'}</span>
                </div>
                {progressProject ? <div className="dashboard-stage-legend" aria-label="개발 작업 상태별 건수">
                  {distribution.map(({label, count, color}) => <span key={label}>
                    <i style={{background: color}} aria-hidden="true" /><span className="dashboard-legend-label">{label}</span><strong>{count}건</strong>
                  </span>)}
                </div> : <div className="dashboard-stage-legend" role="group" aria-label="단계별 프로젝트 필터">
                  {stageCounts.map(({stage, label, count}) => <button key={stage} type="button"
                    onClick={() => showComparison(stage)}>
                    <i style={{background: stageColors[stage]}} aria-hidden="true" /><span className="dashboard-legend-label">{label}</span><strong>{count}건</strong>
                  </button>)}
                </div>}
              </div>
            </section>
            <section className="dashboard-panel dashboard-ongoing">
              {progressProject ? <>
                <h3>선택한 프로젝트의 진행 단계</h3>
                <ProjectProgress stage={stageOf(progressProject)} />
              </> : <>
              <h3>진행 중인 프로젝트</h3>
              <div className="dashboard-ongoing-body">
                <div className="dashboard-big-stat"><span><strong>{ongoingProjects}</strong> / {items.length}건</span><strong>{items.length ? ongoingPercent + '%' : '—'}</strong></div>
                <progress aria-label="진행 중인 프로젝트 비율" value={ongoingProjects} max={items.length || 1} />
              </div>
              </>}
            </section>
            <section className="dashboard-panel dashboard-gauge-panel">
              <h3>개발 작업 검수율</h3>
              <div className="dashboard-gauge">
                <svg viewBox="0 0 180 98" aria-hidden="true">
                  <path d="M 12,90 A 78,78 0 0 1 168,90" pathLength="100" />
                  <path d="M 12,90 A 78,78 0 0 1 168,90" pathLength="100" strokeDasharray={verifiedPercent + ' 100'} />
                </svg>
                <strong>{developmentTasks.length ? verifiedPercent + '%' : '—'}</strong>
              </div>
              <p>{developmentTasks.length ? '검수 통과 ' + verifiedTasks + ' / ' + developmentTasks.length + '건' : '등록된 개발 작업 없음'}</p>
            </section>
            </>}
            {progressProject && <ProjectProgressDetail key={progressProject.id} project={progressProject}
              close={() => setProgressProjectId(undefined)} onSave={updateDashboardProject}
              openProject={() => {reset(); openProject(progressProject.id);}} />}
          </div>
          <dialog ref={comparisonDialog} className="prototype-dialog dashboard-comparison-dialog" aria-labelledby="comparison-title">
            <div className="prototype-dialog-heading">
              <h2 id="comparison-title">프로젝트별 진척도와 우선순위</h2>
              <button type="button" onClick={() => comparisonDialog.current?.close()}>닫기</button>
            </div>
              <div className="dashboard-filters" role="group" aria-label="프로젝트 목록 필터">
                {([['all', '전체', items.length], ['attention', '확인 필요', items.filter(needsAttention).length],
                  ['due', '마감 임박·경과', items.filter(dueSoon).length], ['completed', '완료', stageCounts.at(-1)?.count ?? 0]] as const)
                  .map(([value, label, count]) => <button key={value} type="button" aria-pressed={dashboardFilter === value}
                    onClick={() => filterDashboard(value)}>{label} {count}</button>)}
              </div>
              <nav className="execution-tabs dashboard-compare-tabs" aria-label="비교 기준">
                {([['progress', '진척도'], ['rating', '과제 선정'], ['themes', '공통 요청']] as const).map(([id, label]) =>
                  <button key={id} type="button" aria-pressed={comparisonView === id} onClick={() => setComparisonView(id)}>{label}</button>)}
              </nav>
              {comparisonView === 'rating' && <ProjectRatings items={visibleItems} open={id => {comparisonDialog.current?.close(); reset(); openProject(id);}} />}
              {comparisonView === 'themes' && <ProjectThemes items={visibleItems} open={id => {comparisonDialog.current?.close(); reset(); openProject(id);}} />}
              {comparisonView === 'progress' && <>
              <div className="dashboard-task-legend" aria-label="개발 작업 상태 범례">
                {(Object.keys(taskColors) as TaskDraft['status'][]).map(status => <span key={status}>
                  <i style={{background: taskColors[status]}} aria-hidden="true" />{taskStatuses[status]}</span>)}
              </div>
              <div className="dashboard-compare-list" role="region" aria-label="프로젝트별 진척도 목록" tabIndex={0}>
              {visibleItems.length > 0 && <div className="dashboard-compare-columns" aria-hidden="true">
                <span>프로젝트</span><span>우선순위</span><span>진척도</span>
              </div>}
              {visibleItems.length ? visibleItems.map(item => {
                const tasks = item.development_tasks ?? [];
                const counts = (Object.keys(taskColors) as TaskDraft['status'][]).map(status =>
                  ({status, count: tasks.filter(task => task.status === status).length}));
                const priority = item.priority ?? '';
                const verified = tasks.filter(task => task.status === 'done').length;
                const blocked = tasks.filter(task => task.status === 'blocked').length;
                const currentStage = stageOf(item);
                const active = progressProject?.id === item.id;
                return <div key={item.id}>
                <button type="button" className="dashboard-compare-row" disabled={busy}
                  aria-pressed={active}
                  onClick={() => toggleProjectDetails(item.id)}>
                  <span><strong>{item.name}</strong><small>{stages[currentStage]}{(item.interview_round ?? 1) > 1 ? ' · ↻ ' + item.interview_round + '차 인터뷰' : ''}</small></span>
                  <span className="dashboard-priority" data-priority={priority}>우선순위 {priorities[priority]}</span>
                  {tasks.length ? <span className="dashboard-compare-work">
                    <span className="dashboard-stacked" role="img" aria-label={counts.filter(({count}) => count)
                      .map(({status, count}) => taskStatuses[status] + ' ' + count + '건').join(', ')}>
                      {counts.filter(({count}) => count).map(({status, count}) => <i key={status}
                        style={{flex: count, background: taskColors[status]}} />)}
                    </span>
                    <small>검수 {verified}/{tasks.length}{blocked ? ' · 막힘 ' + blocked + '건' : ''}</small>
                  </span> : <span className="dashboard-compare-work">
                    <span className="dashboard-stage-mini" aria-hidden="true">{projectStages.map(stage =>
                      <i key={stage} data-current={stage === currentStage} />)}</span>
                    <small>현재 단계 · {stages[currentStage]}</small>
                  </span>}
                </button>
                </div>;
              }) : <p>표시할 프로젝트가 없습니다.</p>}
              </div>
              </>}
          </dialog>
        </section>
        <section className="workspace-projects dashboard-projects" aria-labelledby="project-list-title">
          <div className="project-list-heading">
            <h2 id="project-list-title">프로젝트 목록</h2>
            <span aria-live="polite">{listFiltered ? `${listItems.length}개 / 전체 ${items.length}개` : `${items.length}개`}</span>
          </div>
          {items.length > 0 && <div className="project-list-filters" role="search" aria-label="프로젝트 목록 필터">
            <input type="search" aria-label="프로젝트 이름이나 설명 검색" placeholder="이름·팀·내용 검색"
              value={listQuery} onChange={event => setListQuery(event.target.value)} />
            {/* One menu instead of two: pick a stage or a state, grouped by kind. */}
            <select aria-label="보기" value={listStage ? 'stage:' + listStage : listState ? 'state:' + listState : ''}
              onChange={event => {
                const [kind, value] = event.target.value.split(':');
                setListStage((kind === 'stage' ? value : '') as typeof listStage);
                setListState((kind === 'state' ? value : '') as typeof listState);
              }}>
              <option value="">전체 보기</option>
              <optgroup label="상태">
                <option value="state:active">진행 중</option>
                <option value="state:attention">확인 필요</option>
                <option value="state:due">마감 임박·경과</option>
              </optgroup>
              <optgroup label="단계">
                {projectStages.map(stage => <option key={stage} value={'stage:' + stage}>{stages[stage]}</option>)}
              </optgroup>
            </select>
            <select aria-label="정렬" value={listSort} onChange={event => setListSort(event.target.value as typeof listSort)}>
              <option value="name">이름순</option>
              <option value="name-desc">이름 역순</option>
              <option value="recent">들어온 날짜순</option>
              <option value="progress">진행순</option>
              <option value="due">마감순</option>
            </select>
          </div>}
          {items.length === 0 ? <p className="workspace-empty">새 프로젝트를 만들면 여기에 표시됩니다.</p> :
            listItems.length === 0 ? <p className="workspace-empty">조건에 맞는 프로젝트가 없습니다.</p> :
            <><ul ref={projectList}>{listItems.slice(0, listShown).map(item => <li key={item.id} className="workspace-project" data-selected={progressProjectId === item.id}>
              <button className="project-open" disabled={busy} aria-pressed={progressProjectId === item.id}
                onClick={() => toggleProjectDetails(item.id)}>
              <span className="workspace-project-name">{item.name}</span>
              <span className="badge" data-stage={stageOf(item)}>{stages[stageOf(item)]}</span>
              {item.description && <span className="workspace-project-description">{item.description}</span>}
              <span className="workspace-project-progress">
                {item.steps && item.steps.length > 0 && <ProjectFlow steps={item.steps} compact />}
                <span>{item.interview_round ?? 1}차{(item.rounds?.length ?? 1) > 1 && ' 진행 중 · 전체 ' + (item.rounds?.length ?? 1) + '회차'}</span>
                {stageOf(item) !== 'completed' && dueLabel(item) &&
                  <span data-urgent={dueLabel(item)?.urgent}>{dueLabel(item)?.text}</span>}
                <span>다음 · {nextStepText(item)}</span>
              </span>
              </button>
              <div className="dashboard-project-actions">
                <button type="button" disabled={busy} aria-label={item.name + ' 캔버스 열기'}
                  onClick={() => {reset(); openProject(item.id);}}>캔버스 <span aria-hidden="true">→</span></button>
                <button type="button" disabled={busy} aria-label={item.name + ' 프로젝트 편집'} onClick={() => editProject(item)}>편집</button>
              </div>
            </li>)}</ul>
            {listItems.length > listShown && <button type="button" className="project-list-more" onClick={() => {
              listFocus.current = listShown;
              setListShown(listShown + listBatch);
            }}>더 보기 <small>남은 {listItems.length - listShown}개</small></button>}</>}
        </section>
        </>}
        {editorOpen && <dialog ref={projectEditor} className="card workspace-editor project-editor" aria-labelledby="project-editor-title"
          onCancel={event => {event.preventDefault(); if (!busy) reset();}}>
          <form onSubmit={save}>
          <div className="prototype-dialog-heading project-editor-top">
            <h2 id="project-editor-title">{editing ? '프로젝트 편집' : '새 프로젝트'}</h2>
            <button type="button" disabled={busy} onClick={reset}>닫기</button>
          </div>
          <div className="project-editor-body">
            <section className="project-editor-part" aria-labelledby="project-editor-basic">
              <h3 id="project-editor-basic">기본 정보</h3>
              <label>프로젝트 이름<input autoFocus required maxLength={120} value={draft.name} onChange={e => setDraft({...draft, name:e.target.value})} /></label>
              <label>설명<textarea rows={3} maxLength={4000} value={draft.description} onChange={e => setDraft({...draft, description:e.target.value})} /></label>
            </section>
            <section className="project-editor-part" aria-labelledby="project-editor-progress">
              <h3 id="project-editor-progress">진행</h3>
              <div className="project-editor-trio">
                <label>진행 단계<select value={draft.stage} onChange={e => setDraft({...draft, stage:e.target.value as Draft['stage']})}>
                  {Object.entries(stages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select></label>
                <label>우선순위<select value={draft.priority} onChange={e => setDraft({...draft, priority: e.target.value as Draft['priority']})}>
                  {Object.entries(priorities).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select></label>
                <label>목표일<input type="date" value={draft.due_date ?? ''} onChange={e => setDraft({...draft, due_date: e.target.value || null})} /></label>
              </div>
              <label>다음 할 일<input maxLength={240} value={draft.next_action} onChange={e => setDraft({...draft, next_action: e.target.value})} /></label>
            </section>
            {editing && <ProjectEffectFields draft={draft} setDraft={setDraft} />}
            {error && <p className="error" role="alert">{error}</p>}
          </div>
          <div className="workspace-editor-actions project-editor-actions">
            {editingProject && <button type="button" className="project-remove" disabled={busy}
              onClick={() => removeProject(editingProject)}>프로젝트 삭제</button>}
            <button type="button" disabled={busy} onClick={reset}>취소</button>
            <button className="primary" disabled={busy}>{editing ? '변경 저장' : '프로젝트 만들기'}</button>
          </div>
          </form>
        </dialog>}
        {selectedProject && <Attachments key={selectedProject.id + '-' + importRevision} project={selectedProject}
          initialNode={openingNode} initialRound={openingRound}
          importWorkflow={() => chooseWorkflowImport(selectedProject)}
          saveToLibrary={() => void action(async () => {
            const bundle = await api<Record<string, unknown>>('/projects/' + selectedProject.id + '/workflow/export');
            setLibraryMessage('');
            setImportDraft({bundle, name: selectedProject.name, saveToLibrary: true});
          })}
          close={goHome}
          reload={() => void load().catch(report)}
          edit={() => editProject(selectedProject)} />}</div>}

    </main>
  </>;
}
type SurveyQuestion = {id: string; title: string; type: 'single' | 'multi' | 'text' | 'long'; help: string; required: boolean;
  options?: string[]; max?: number; other?: boolean; unnumbered?: boolean;
  // A short answer picked from a grouped list, such as the company's departments and teams.
  groups?: {name: string; options: {value: string; label: string}[]}[]};
// The number a person sees: Q numbers run on without gaps while the stored number stays (the server does the same).
function shownSurveyNumber(form: {sections: {questions: {id: string}[]}[]}, id: string) {
  const found = /^Q(\d{2})(-\d+)?$/.exec(id);
  if (!found) return id;
  const mains = [...new Set(form.sections.flatMap(section => section.questions)
    .map(question => /^Q(\d{2})(?:-\d+)?$/.exec(question.id)?.[1]).filter((main): main is string => Boolean(main)))];
  const index = mains.indexOf(found[1]);
  return index < 0 ? id : 'Q' + String(index + 1).padStart(2, '0') + (found[2] ?? '');
}
type SurveySection = {id: string; title: string; description?: string; show_if?: {question: string; equals: string}; questions: SurveyQuestion[]};
type SurveyFormDefinition = {title: string; intro: string[]; sections: SurveySection[]; retired?: string[]; locked?: Record<string, string>};
const surveyDraftKey = 'ax-survey-draft';
const surveyOther = '\u0000other';

// The survey people fill in. It asks the same questions the Google Form asked, a page at a time, and sends the answers to the server.
function SurveyPage() {
  const [form, setForm] = useState<SurveyFormDefinition>();
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [others, setOthers] = useState<Record<string, string>>({});
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [state, setState] = useState<'filling' | 'sending' | 'done'>('filling');
  const [failure, setFailure] = useState('');
  // The picked-list questions where the person chose to write the answer themselves.
  const [written, setWritten] = useState<string[]>([]);
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    api<SurveyFormDefinition>('/survey-form').then(setForm).catch(() => setFailure('설문을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.'));
    // What was typed so far survives a closed tab or a reload.
    try {
      const draft = JSON.parse(localStorage.getItem(surveyDraftKey) ?? 'null');
      if (draft?.answers) {setAnswers(draft.answers); setOthers(draft.others ?? {});}
    } catch { /* no draft */ }
  }, []);
  useEffect(() => {
    if (state !== 'filling' || !form) return;
    try {localStorage.setItem(surveyDraftKey, JSON.stringify({answers, others}));} catch { /* storage unavailable */ }
  }, [answers, others, state, form]);
  if (!form) return <main className="survey-page"><p role={failure ? 'alert' : 'status'}>{failure || '설문을 불러오는 중…'}</p></main>;
  if (state === 'done') return <main className="survey-page"><section className="survey-card survey-done">
    <h1>응답이 제출되었습니다</h1>
    <p>소중한 의견 감사합니다. 보내 주신 내용을 바탕으로 대면 인터뷰를 준비하겠습니다.</p>
    <button type="button" onClick={() => {setAnswers({}); setOthers({}); setStep(0); setState('filling');}}>다른 응답 작성하기</button>
  </section></main>;

  // Pages follow the form's own pages: the opening sections together, then the section the Q13 answer leads to, then the rest.
  const pages: SurveySection[][] = [];
  let open = false;
  for (const section of form.sections) {
    if (section.show_if) {
      if (answers[section.show_if.question] === section.show_if.equals) pages.push([section]);
      open = false;
    } else if (open) pages[pages.length - 1].push(section);
    else {pages.push([section]); open = true;}
  }
  const current = pages[Math.min(step, pages.length - 1)];
  const last = step >= pages.length - 1;
  const value = (question: SurveyQuestion): string | string[] => {
    const given = answers[question.id];
    if (question.type === 'multi') return (Array.isArray(given) ? given : [])
      .map(item => item === surveyOther ? (others[question.id] ?? '').trim() : item).filter(Boolean);
    return given === surveyOther ? (others[question.id] ?? '').trim() : typeof given === 'string' ? given.trim() : '';
  };
  function check(sections: SurveySection[]) {
    const found: Record<string, string> = {};
    for (const question of sections.flatMap(section => section.questions)) {
      const given = value(question);
      const picked = Array.isArray(answers[question.id]) ? (answers[question.id] as string[]).length : 0;
      if (question.required && !given.length) found[question.id] = answers[question.id] === surveyOther || picked
        ? '기타 내용을 적어 주세요.' : '필수 질문입니다.';
      else if (question.type === 'multi' && question.max && picked > question.max) found[question.id] = `최대 ${question.max}개까지 선택할 수 있습니다.`;
    }
    return found;
  }
  function showErrors(found: Record<string, string>) {
    setErrors(found);
    const first = Object.keys(found)[0];
    // Focus lands on the first question that needs attention.
    if (first) window.setTimeout(() => document.getElementById('survey-' + first)?.querySelector<HTMLElement>('input, textarea')?.focus(), 0);
    return !first;
  }
  async function next() {
    if (!showErrors(check(current))) return;
    if (!last) {setStep(step + 1); top.current?.scrollIntoView(); return;}
    setState('sending');
    setFailure('');
    try {
      const sent: Record<string, string | string[]> = {};
      for (const question of pages.flat().flatMap(section => section.questions)) {
        const given = value(question);
        if (given.length) sent[question.id] = given;
      }
      await api('/survey-form/responses', 'POST', {answers: sent});
      try {localStorage.removeItem(surveyDraftKey);} catch { /* storage unavailable */ }
      setState('done');
    } catch (error) {
      setFailure(error instanceof ApiError && error.status === 0 ? '서버에 연결할 수 없습니다. 작성한 내용은 그대로 있으니 잠시 뒤 다시 제출해 주세요.'
        : error instanceof Error ? error.message : '제출하지 못했습니다. 다시 시도해 주세요.');
      setState('filling');
    }
  }
  const set = (id: string, given: string | string[]) => {
    setAnswers(previous => ({...previous, [id]: given}));
    setErrors(previous => {const {[id]: _, ...rest} = previous; return rest;});
  };
  return <main className="survey-page">
    <div ref={top} />
    <header className="survey-card survey-intro">
      <h1>{form.title}</h1>
      {step === 0 && form.intro.map((line, index) => <p key={index}>{line}</p>)}
      <p className="survey-required-note"><em>*</em> 표시는 필수 질문입니다.</p>
      <div className="survey-progress" role="progressbar" aria-valuemin={1} aria-valuemax={pages.length} aria-valuenow={step + 1}
        aria-label={`${pages.length}단계 중 ${step + 1}단계`}><i style={{width: (step + 1) / pages.length * 100 + '%'}} /></div>
      <small>{step + 1} / {pages.length} 단계</small>
    </header>
    <form noValidate onSubmit={event => {event.preventDefault(); void next();}}>
      {current.map(section => <section key={section.id} className="survey-section" aria-labelledby={'survey-section-' + section.id}>
        <div className="survey-section-title"><h2 id={'survey-section-' + section.id}>{section.title}</h2>
          {section.description && <p>{section.description}</p>}</div>
        {section.questions.map(question => {
          const label = <>{question.unnumbered ? '' : shownSurveyNumber(form, question.id) + '. '}{question.title}{question.required && <em aria-label="필수">*</em>}</>;
          const problem = errors[question.id];
          const helpId = 'survey-help-' + question.id;
          const given = answers[question.id];
          const picked = Array.isArray(given) ? given : [];
          return <div key={question.id} id={'survey-' + question.id} className="survey-card survey-question" data-invalid={Boolean(problem)}>
            {question.type === 'single' || question.type === 'multi' ? <fieldset aria-describedby={question.help ? helpId : undefined}>
              <legend>{label}</legend>
              {question.help && <p id={helpId} className="survey-help">{question.help}</p>}
              {[...question.options!, ...(question.other ? [surveyOther] : [])].map(option => {
                const other = option === surveyOther;
                const checked = question.type === 'multi' ? picked.includes(option) : given === option;
                return <label key={option} className="survey-choice" data-checked={checked}>
                  <input type={question.type === 'multi' ? 'checkbox' : 'radio'} name={question.id} checked={checked}
                    onChange={event => set(question.id, question.type === 'multi'
                      ? (event.target.checked ? [...picked, option] : picked.filter(item => item !== option)) : option)} />
                  <span>{other ? '기타' : option}</span>
                  {other && checked && <input type="text" aria-label={question.id + ' 기타 내용'} maxLength={300} value={others[question.id] ?? ''}
                    placeholder="내용을 적어 주세요" onChange={event => setOthers(previous => ({...previous, [question.id]: event.target.value}))} />}
                </label>;
              })}
            </fieldset> : <label>
              <span className="survey-label">{label}</span>
              {question.help && <span id={helpId} className="survey-help">{question.help}</span>}
              {question.type === 'long'
                ? <textarea rows={4} maxLength={4000} value={typeof given === 'string' ? given : ''} aria-describedby={question.help ? helpId : undefined}
                    aria-invalid={Boolean(problem)} placeholder="내 답변" onChange={event => set(question.id, event.target.value)} />
                : question.groups ? (() => {
                  const answer = typeof given === 'string' ? given : '';
                  const listed = question.groups.some(group => group.options.some(option => option.value === answer));
                  const writing = written.includes(question.id) || (answer !== '' && !listed);
                  return <>
                    <select className="survey-pick" value={writing ? '\u0000' : answer} aria-describedby={question.help ? helpId : undefined}
                      aria-invalid={Boolean(problem)} onChange={event => {
                        const picked = event.target.value;
                        setWritten(picked === '\u0000' ? [...written, question.id] : written.filter(id => id !== question.id));
                        set(question.id, picked === '\u0000' ? '' : picked);
                      }}>
                      <option value="">선택해 주세요</option>
                      {question.groups.map(group => <optgroup key={group.name} label={group.name}>
                        {group.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </optgroup>)}
                      <option value={'\u0000'}>목록에 없어요 (직접 입력)</option>
                    </select>
                    {writing && <input type="text" maxLength={300} value={answer} aria-label={question.title + ' 직접 입력'}
                      aria-invalid={Boolean(problem)} placeholder="소속 부서나 팀 이름" autoFocus={written.includes(question.id)}
                      onChange={event => set(question.id, event.target.value)} />}
                  </>;
                })()
                : <input type="text" maxLength={300} value={typeof given === 'string' ? given : ''} aria-describedby={question.help ? helpId : undefined}
                    aria-invalid={Boolean(problem)} placeholder="내 답변" onChange={event => set(question.id, event.target.value)} />}
            </label>}
            {problem && <p className="survey-error" role="alert">{problem}</p>}
          </div>;
        })}
      </section>)}
      {failure && <p className="survey-error survey-failure" role="alert">{failure}</p>}
      <div className="survey-actions">
        {step > 0 && <button type="button" disabled={state === 'sending'} onClick={() => {setStep(step - 1); setErrors({}); top.current?.scrollIntoView();}}>뒤로</button>}
        <button type="submit" className="primary" disabled={state === 'sending'}>{state === 'sending' ? '제출 중…' : last ? '제출' : '다음'}</button>
      </div>
    </form>
  </main>;
}

// A request is judged twice: from its survey answers when it comes in, and again once its interview is analysed.
// The later judgment stands once it exists; until then the survey's does.
const standingRating = (item: Project): Judgment | null => item.interview_rating ?? item.survey_rating ?? null;
const axesOf = (item: Project) => judgmentAxes.filter(axis => item.interview_rating || axis.name !== 'feasible');
const surveyAxes = judgmentAxes.filter(axis => axis.name !== 'feasible');
const judgmentSum = (rating: Judgment | null | undefined) => rating ? judgmentAxes.reduce((sum, axis) => sum + (rating[axis.name] ?? 0), 0) : -1;
const ratingTotal = (item: Project) => judgmentSum(standingRating(item));
// Out of 15 after the survey and 20 after the interview, so the two are compared by how full they are.
const ratingFull = (item: Project) => axesOf(item).length * 5;
const ratingShare = (item: Project) => standingRating(item) ? ratingTotal(item) / ratingFull(item) : -1;
const ratingUnknown = (item: Project) => { const rating = standingRating(item); return rating ? axesOf(item).filter(axis => !rating[axis.name]).length : 0; };

// Projects side by side on their two judgments, each out of its own total (설문 뒤 15, 인터뷰 뒤 20). Those judged after
// the interview are compared with each other first, then those judged from the survey alone, so a score only ever
// stands beside one made the same way. The effect seen after use stays under each.
function ProjectRatings({items, open}: {items: Project[]; open: (id: string) => void}) {
  const by = (pick: (item: Project) => Judgment | null | undefined) => (a: Project, b: Project) => judgmentSum(pick(b)) - judgmentSum(pick(a)) || a.name.localeCompare(b.name, 'ko');
  const after = items.filter(item => item.interview_rating).sort(by(item => item.interview_rating));
  const before = items.filter(item => !item.interview_rating && item.survey_rating).sort(by(item => item.survey_rating));
  const waiting = items.length - after.length - before.length;
  const card = (item: Project, index: number) => {
    const themes = (item.interview_rating ?? item.survey_rating)?.themes ?? [];
    const parts = ([['survey', '1차', '설문 뒤', item.survey_rating, surveyAxes, 15], ['interview', '2차', '인터뷰 뒤', item.interview_rating, judgmentAxes, 20]] as const)
      .filter(([, , , rating]) => rating);
    return <article key={item.id} className="rating-card">
      <header>
        <i aria-hidden="true">{index + 1}</i>
        <div><strong>{item.name}</strong>
          <small>{item.selection && <b data-decision={item.selection}>{decisionWords[item.selection]}</b>}{themes.join(' · ')}
            {!item.interview_rating && <b>2차 · 인터뷰 분석 대기</b>}</small></div>
        <button type="button" onClick={() => open(item.id)}>열기 <span aria-hidden="true">→</span></button>
      </header>
      {parts.map(([id, step, name, rating, axes, full]) => <section key={id} className="judgment-part" data-stage={id}>
        <h4><i>{step}</i>{name}<b>{judgmentSum(rating)}<small>/ {full}점</small></b></h4>
        <ul>{axes.map(axis => {
          const score = rating![axis.name] ?? 0;
          return <li key={axis.name} className="selection-score-row"><span>{axis.title}</span>
            <span className="rating-dots" aria-hidden="true">{[1, 2, 3, 4, 5].map(dot => <i key={dot} data-on={dot <= score} />)}</span>
            <em data-unknown={!score}>{score ? score + '점' : '확인 필요'}</em></li>;
        })}</ul>
      </section>)}
      {item.indicators?.some(indicator => indicator.after) && <span className="rating-effect">적용 효과 · {item.indicators
        .filter(indicator => indicator.after).map(indicator => `${indicator.name} ${indicator.before || '?'} → ${indicator.after}`).join(' · ')}</span>}
    </article>;
  };
  return <div className="rating-list" role="region" aria-label="과제 선정 기준 비교" tabIndex={0}>
    <div className="rating-help-row"><p className="rating-help">설문 뒤(1차, 15점 만점)와 인터뷰 뒤(2차, 20점 만점) 판단 점수입니다. 같은 판단을 받은 과제끼리 점수가 높은 순서로 보입니다.</p>
      <CriteriaHint /></div>
    {after.length > 0 && <><h3 className="rating-group"><i data-stage="interview">2차</i>인터뷰 뒤 점수로 비교<small>{after.length}개</small></h3>
      <div className="rating-cards">{after.map(card)}</div></>}
    {before.length > 0 && <><h3 className="rating-group"><i data-stage="survey">1차</i>설문 뒤 점수로 비교<small>{before.length}개 · 인터뷰 전</small></h3>
      <div className="rating-cards">{before.map(card)}</div></>}
    {!after.length && !before.length && <p>아직 판단된 프로젝트가 없습니다. 설문 응답이 들어오면 1차 점수가 채워집니다.</p>}
    {waiting > 0 && after.length + before.length > 0 && <p className="rating-waiting">판단 전인 프로젝트 {waiting}개는 설문 응답이 들어오면 여기에 나타납니다.</p>}
  </div>;
}

// The same kind of request across projects: what several teams ask for can be built once and reused.
function ProjectThemes({items, open}: {items: Project[]; open: (id: string) => void}) {
  const groups = new Map<string, Project[]>();
  for (const item of items) for (const theme of item.assessment?.themes ?? []) groups.set(theme, [...(groups.get(theme) ?? []), item]);
  const sorted = [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'ko'));
  return <div className="rating-list" role="region" aria-label="공통 요청" tabIndex={0}>
    <p className="rating-help">같은 유형의 요청을 한 프로젝트끼리 묶었습니다. 여러 팀이 같이 원하는 것은 한 번 만들어 함께 쓸 수 있습니다.</p>
    {sorted.map(([theme, projects]) => <section key={theme} className="theme-group">
      <h3>{theme}<small>{projects.length}개 프로젝트</small></h3>
      <div>{projects.map(item => <button key={item.id} type="button" onClick={() => open(item.id)}>{item.name}</button>)}</div>
    </section>)}
    {!sorted.length && <p>아직 묶을 요청이 없습니다. 인터뷰 분석을 실행하면 요청 유형이 채워집니다.</p>}
  </div>;
}

const noTeam = '팀 미정';

// Every project as a piece of work to pick from, highest rating first: as blocks by kind, or as a flow from the team
// that asked, through the project and its rating with the reasons, to the kind of request it shares with others.
function TaskBoard({items, open}: {items: Project[]; open: (id: string) => void}) {
  const [view, setView] = useState<'blocks' | 'flow' | 'criteria'>('blocks');
  // In the block view: the requests themselves, or what each 본부 already does with AI.
  const [showUsage, setShowUsage] = useState(false);
  // The team whose blocks stand out: the one under the pointer or keyboard focus, or the one held by a click on its name.
  const [pointedTeam, setPointedTeam] = useState('');
  // How much of the window is left under the title line. Blocks and rows size themselves to it, so every project
  // stays on one screen for as long as the text can still be read.
  const board = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({height: 0, width: 0});
  useLayoutEffect(() => {
    const measure = () => {
      if (!board.current) return;
      setRoom({height: Math.floor(innerHeight - board.current.getBoundingClientRect().top - scrollY - 46), width: innerWidth});
    };
    measure();
    addEventListener('resize', measure);
    return () => removeEventListener('resize', measure);
  }, [view]);
  // Fullest first. With the same share, the one judged after its interview, then the one with less left to find out.
  const ranked = [...items].sort((a, b) => ratingShare(b) - ratingShare(a)
    || Number(Boolean(b.interview_rating)) - Number(Boolean(a.interview_rating))
    || ratingUnknown(a) - ratingUnknown(b) || a.name.localeCompare(b.name, 'ko'));
  const rated = ranked.filter(item => standingRating(item));
  const waiting = ranked.filter(item => !standingRating(item));
  const rank = new Map(rated.map((item, index) => [item.id, String(index + 1).padStart(2, '0')]));
  // The project whose reasons are open, from the "근거" button on its block.
  const [why, setWhy] = useState('');
  const whyDialog = useRef<HTMLDialogElement>(null);
  const whyProject = items.find(item => item.id === why);
  return <div className="task-board">
    {/* Title and view switch share one line, so the board itself starts higher and fits a screen. */}
    <div className="task-board-top"><h1>과제</h1>
      {view === 'blocks' && <button type="button" role="switch" aria-checked={showUsage} className="task-switch"
        title="설문에서 지금 쓰고 있거나 추진 중이라고 답한 AI·자동화를 본부별로 봅니다." onClick={() => setShowUsage(!showUsage)}>
        <i aria-hidden="true" />AI 활용 현황</button>}
      <nav className="execution-tabs survey-summary-tabs" aria-label="보기 선택">
        {([['blocks', '블록 보기'], ['flow', '흐름 보기'], ['criteria', '판단 기준']] as const).map(([id, label]) =>
          <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}
      </nav></div>
    <div ref={board}>{view === 'criteria' ? <JudgmentCriteria />
      : view === 'blocks' && showUsage ? <AiUsage open={open} />
      : items.length === 0 ? <p className="workspace-empty">프로젝트가 생기면 여기에 표시됩니다.</p>
      : view === 'blocks' ? <>
        {/* One board of blocks, four across, in rank order, never pulled apart by team. Pointing at a block lifts every
            block of the same team where it sits; one accent colour does it, so the board stays calm. */}
        {(() => {
          // Four across down to one, as the stylesheet does it; the card height then shares the room among the rows.
          const columns = room.width > 1280 ? 4 : room.width > 960 ? 3 : room.width > 620 ? 2 : 1;
          const lines = Math.ceil(ranked.length / columns);
          const height = columns > 1 && room.height > 0 ? Math.max(58, Math.min(150, Math.floor((room.height - 28 - (lines - 1) * 10) / lines))) : 0;
          return <ol className="task-tiles" data-size={!height ? 'free' : height < 78 ? 'tight' : height < 124 ? 'small' : 'full'}
            style={height ? {'--card-height': height + 'px'} as React.CSSProperties : undefined}>{ranked.map((item, index) => {
            const rating = standingRating(item);
            const team = item.team || noTeam;
            const surveyOnly = !item.interview_rating && Boolean(item.survey_rating);
            const total = rating ? ratingTotal(item) : 0;
            const full = ratingFull(item);
            const place = rating ? Number(rank.get(item.id)) : 0;
            return <li key={item.id} style={{'--order': index} as React.CSSProperties}>
              <button type="button" className="task-tile" data-rated={Boolean(rating)} data-top={place > 0 && place <= 3}
                data-lit={pointedTeam === team} data-dim={Boolean(pointedTeam) && pointedTeam !== team}
                aria-label={`${team}, ${item.name}, ${rating ? `${place}위, ${surveyOnly ? '설문 기준 ' : '인터뷰 후 '}${full}점 만점에 ${total}점` : '평가 전'}`}
                onMouseEnter={() => setPointedTeam(team)} onMouseLeave={() => setPointedTeam('')}
                onFocus={() => setPointedTeam(team)} onBlur={() => setPointedTeam('')}
                onClick={() => open(item.id)}>
                {/* The score as a ring: how full it is reads before the number does. */}
                <span className="task-ring" aria-hidden="true">
                  <svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="18" />
                    {rating && <circle cx="22" cy="22" r="18" pathLength={full} strokeDasharray={`${total} ${full}`} />}</svg>
                  <b>{rating ? total : '–'}</b></span>
                <span className="task-tile-body" aria-hidden="true">
                  <span className="task-tile-team"><b>{team}</b>{rating && <i>{String(place).padStart(2, '0')}</i>}</span>
                  <strong>{item.name.startsWith(team + ' · ') ? item.name.slice(team.length + 3) : item.name}</strong>
                  <span className="task-tile-meta">{rating ? <>
                    {item.selection && <em data-decision={item.selection}>{decisionWords[item.selection]}</em>}
                    {surveyOnly ? <em data-basis="survey">설문 기준 · {total}/{full}</em>
                      : <em data-basis="both">{item.survey_rating ? `설문 ${judgmentSum(item.survey_rating)}/15 → ` : ''}인터뷰 후 {total}/{full}</em>}
                    <small>{rating.themes.join(' · ') || '요청 유형 없음'}</small></> : <small>평가 전</small>}</span>
                </span>
              </button>
              {rating && <button type="button" className="task-tile-why" aria-haspopup="dialog" aria-label={item.name + ' 점수의 근거 보기'}
                onMouseEnter={() => setPointedTeam(team)} onMouseLeave={() => setPointedTeam('')}
                onClick={() => {setWhy(item.id); whyDialog.current?.showModal();}}>근거</button>}</li>;
          })}</ol>;
        })()}
        <dialog ref={whyDialog} className="prototype-dialog rating-why" aria-labelledby="rating-why-title" onClose={() => setWhy('')}>
          {whyProject && standingRating(whyProject) && <RatingReasons project={whyProject} close={() => whyDialog.current?.close()} open={() => open(whyProject.id)} />}
        </dialog>
      </> : <TaskFlow rated={rated} waiting={waiting} rank={rank} open={open} room={room} />}</div>
  </div>;
}

type UsageItem = {name: string; state: string; tool: string; note: string};
type UsageDivision = {division: string; teams: {project_id: string; project: string; team: string; level: string; using: string; planned: string;
  hard: string; asked: {number: string; title: string; answer: string}[]; items: UsageItem[]; pending: boolean}[]};

// The things each 본부 has built, uses or is building with AI, picked out of the survey answers about current use
// and planned work. Shown in place of the blocks when the switch is on.
function AiUsage({open}: {open: (id: string) => void}) {
  const [rows, setRows] = useState<UsageDivision[]>();
  const [failed, setFailed] = useState('');
  // The entry whose survey questions and answers are open.
  const [source, setSource] = useState('');
  useEffect(() => {
    let active = true, timer = 0;
    const load = () => api<UsageDivision[]>('/ai-usage').then(found => {
      if (!active) return;
      setRows(found);
      // Projects are picked out of the answers in the background; ask again until every team has its list.
      if (found.some(row => row.teams.some(team => team.pending))) timer = window.setTimeout(load, 4000);
    }).catch(error => {if (active) setFailed(error instanceof Error ? error.message : 'AI 활용 현황을 불러오지 못했습니다.');});
    void load();
    return () => {active = false; window.clearTimeout(timer);};
  }, []);
  if (failed) return <p className="error" role="alert">{failed}</p>;
  if (!rows) return <p className="workspace-empty">불러오는 중…</p>;
  // Only what is in use today. What a team is still building or only plans is left out.
  const inUse = (item: UsageItem) => item.state === '사용 중' || item.state === '시험 중';
  const waiting = rows.some(row => row.teams.some(team => team.pending));
  const shown = rows.map(row => ({...row, teams: row.teams.map(team => ({...team, items: team.items.filter(inUse)}))
    .filter(team => team.items.length || team.pending)})).filter(row => row.teams.length);
  const all = shown.flatMap(row => row.teams.flatMap(team => team.items));
  const count = (state: string) => all.filter(item => item.state === state).length;
  const later = rows.flatMap(row => row.teams.flatMap(team => team.items)).filter(item => !inUse(item)).length;
  return <div className="usage-board">
    <p className="usage-lead">설문에 응답한 곳이 AI·자동화로 지금 쓰고 있는 것만 보입니다.
      {' '}<b>사용 중 {count('사용 중')}</b> · <b>시험 중 {count('시험 중')}</b>
      {later > 0 && <span> · 만드는 중이거나 계획만 있는 {later}건은 뺐습니다</span>}
      {waiting && <span role="status"> · 답변에서 프로젝트를 정리하는 중…</span>}</p>
    {shown.length === 0 && <p className="workspace-empty">지금 쓰고 있다고 적어 준 곳이 아직 없습니다.</p>}
    <div className="usage-grid">{shown.map(row => <section key={row.division} className="usage-division" aria-label={row.division}>
      <h2>{row.division}<small>{row.teams.reduce((sum, team) => sum + team.items.length, 0)}건</small></h2>
      <ul>{row.teams.flatMap(team => team.items.length ? team.items.map((item, index) => {
        const id = team.project_id + ':' + index;
        return <li key={id}>
          <div className="usage-team"><strong>{item.name}</strong><em data-state={item.state}>{item.state}</em></div>
          {item.note && <p>{item.note}</p>}
          <div className="usage-meta"><span>{team.team}</span>{item.tool && <span>{item.tool}</span>}
            <button type="button" className="usage-source-button" aria-expanded={source === id} aria-controls={'usage-source-' + id}
              onClick={() => setSource(source === id ? '' : id)}>{source === id ? '질문·답변 접기' : '질문·답변 보기'}</button>
            <button type="button" onClick={() => open(team.project_id)} aria-label={team.project + ' 열기'}>열기 <span aria-hidden="true">→</span></button></div>
          {source === id && <dl className="usage-source" id={'usage-source-' + id}>
            {team.asked.map(row => <div key={row.number}>
              <dt><b>{row.number}</b>{row.title}</dt>
              <dd data-empty={!row.answer}>{row.answer || '답 없음'}</dd>
            </div>)}
          </dl>}
        </li>;
      }) : [<li key={team.project_id} data-pending="true">
        <div className="usage-team"><strong>{team.team}</strong></div>
        <p>답변에서 프로젝트를 정리하는 중입니다.</p>
      </li>])}</ul>
    </section>)}</div>
  </div>;
}

type CriteriaPage = {
  stages: {id: 'survey' | 'interview'; title: string; decides: string; reads: string; when: string; full: number}[];
  criteria: {name: AxisName; title: string; meaning: string; note: string; survey: boolean;
    details: {label: string; questions: {number: string; title: string}[]; interview: string}[]; scale: {score: number; text: string}[]}[];
  common: string[];
};

// How a request is judged, read from the same list the scoring itself follows: what the survey tells, what the
// interview adds, and what each score stands for.
function JudgmentCriteria() {
  const [page, setPage] = useState<CriteriaPage>();
  const [failed, setFailed] = useState('');
  useEffect(() => {
    api<CriteriaPage>('/judgment-criteria').then(setPage).catch(error => setFailed(error instanceof Error ? error.message : '판단 기준을 불러오지 못했습니다.'));
  }, []);
  if (failed) return <p className="error" role="alert">{failed}</p>;
  if (!page) return <p className="workspace-empty">불러오는 중…</p>;
  return <div className="criteria-page">
    <p className="criteria-lead">과제는 두 번 판단합니다. 같은 기준을 두 번 보되, 설문으로 알 수 있는 것만 먼저 매기고 인터뷰 뒤에 다시 매깁니다.</p>
    <ol className="criteria-stages">
      {page.stages.map((stage, index) => <li key={stage.id} data-stage={stage.id}>
        <div className="criteria-stage-top"><span className="criteria-step">{index + 1}차</span>
          <div><strong>{stage.title}</strong><p>{stage.decides}</p></div>
          <b>{stage.full}<small>점 만점</small></b></div>
        <dl>
          <div><dt>무엇을 보나</dt><dd>{stage.reads}</dd></div>
          <div><dt>언제</dt><dd>{stage.when}</dd></div>
          <div><dt>매기는 기준</dt><dd>{page.criteria.filter(item => stage.id === 'interview' || item.survey).map(item => item.title).join(' · ')}</dd></div>
          <div><dt>만점</dt><dd>{stage.full}점 (기준마다 5점)</dd></div>
        </dl>
      </li>)}
    </ol>
    {page.criteria.map((item, index) => <section key={item.name} className="criteria-card" aria-labelledby={'criteria-' + item.name}>
      <header>
        <span className="criteria-number" aria-hidden="true">{index + 1}</span>
        <div><h2 id={'criteria-' + item.name}>{item.title}</h2><p>{item.meaning}</p></div>
        <span className="criteria-when" aria-label={item.survey ? '1차와 2차에 모두 매깁니다' : '2차에만 매깁니다'}>
          <i data-stage="survey" data-on={item.survey}>1차 {item.survey ? '매김' : '매기지 않음'}</i>
          <i data-stage="interview" data-on="true">2차 매김</i></span>
      </header>
      {item.note && <p className="criteria-note">{item.note}</p>}
      <div className="criteria-table" role="table" aria-label={item.title + '를 판단할 때 보는 것'}>
        <div role="row" className="criteria-head">
          <span role="columnheader">보는 것</span>
          <span role="columnheader" data-stage="survey"><i>1차</i>설문지에서 {item.survey ? '이렇게 읽습니다' : '(매기지 않음)'}</span>
          <span role="columnheader" data-stage="interview"><i>2차</i>인터뷰에서 이렇게 확인합니다</span>
        </div>
        {item.details.map(detail => <div role="row" key={detail.label}>
          <strong role="cell">{detail.label}</strong>
          <span role="cell" data-stage="survey" data-muted={!item.survey}>
            {detail.questions.map(question => <span key={question.number} className="criteria-question"><b>{question.number}</b>{question.title}</span>)}
            {!item.survey && <small>점수는 매기지 않고, 인터뷰에서 물을 거리로만 씁니다.</small>}
          </span>
          <span role="cell" data-stage="interview">{detail.interview}</span>
        </div>)}
      </div>
      <h3>점수의 뜻</h3>
      <ol className="criteria-scale">
        {item.scale.map(row => <li key={row.score}><b>{row.score}점</b><span>{row.text}</span></li>)}
        <li data-unknown="true"><b>확인 필요</b><span>판단할 내용이 없을 때. 합계에는 들어가지 않습니다.</span></li>
      </ol>
    </section>)}
    <section className="criteria-card criteria-common" aria-labelledby="criteria-common">
      <h2 id="criteria-common">공통 규칙</h2>
      <ul>{page.common.map(rule => <li key={rule}>{rule}</li>)}</ul>
    </section>
  </div>;
}

type FlowLink = {from: string; to: string; project: string; theme?: string};

function TaskFlow({rated, waiting, rank, open, room}: {rated: Project[]; waiting: Project[]; rank: Map<string, string>; open: (id: string) => void;
  room: {height: number; width: number}}) {
  const teamOf = (item: Project) => item.team || noTeam;
  const ranked = [...rated, ...waiting];
  // A team's projects sit on neighbouring rows and its block spans them, so its lines run side by side instead of
  // crossing the whole column. Teams follow the score of their best project, highest first, whatever the team is called.
  const teams = [...new Set(ranked.map(teamOf))];
  const rows = teams.flatMap(team => ranked.filter(item => teamOf(item) === team));
  const themeCount = new Map<string, number>();
  for (const item of rated) for (const theme of standingRating(item)!.themes) themeCount.set(theme, (themeCount.get(theme) ?? 0) + 1);
  const themes = [...themeCount].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'));
  const links: FlowLink[] = rows.flatMap(item => [
    {from: 'team:' + teamOf(item), to: 'project:' + item.id, project: item.id},
    {from: 'project:' + item.id, to: 'rating:' + item.id, project: item.id},
    ...(standingRating(item)?.themes ?? []).map(theme => ({from: 'rating:' + item.id, to: 'theme:' + theme, project: item.id, theme})),
  ]);
  // One block is picked by a click and stays; pointing at another shows that one for as long as the pointer is on it.
  const [picked, setPicked] = useState('');
  const [pointed, setPointed] = useState('');
  // The project whose reasons are shown in the popup that "근거" opens.
  const [why, setWhy] = useState('');
  const whyDialog = useRef<HTMLDialogElement>(null);
  const whyProject = rows.find(item => item.id === why);
  const active = pointed || picked;
  const [kind, ...rest] = active.split(':');
  const key = rest.join(':');
  const involved = new Set(!active ? [] : rows.filter(item =>
    kind === 'team' ? teamOf(item) === key : kind === 'theme' ? (standingRating(item)?.themes ?? []).includes(key) : item.id === key).map(item => item.id));
  const lit = (link: FlowLink) => involved.has(link.project) && (kind !== 'theme' || !link.theme || link.theme === key);
  const litKeys = new Set(links.filter(lit).flatMap(link => [link.from, link.to]));
  const dim = (id: string) => active ? !litKeys.has(id) && id !== active : false;
  const point = (id: string) => ({onMouseEnter: () => setPointed(id), onMouseLeave: () => setPointed('')});
  const block = (id: string) => ({'data-key': id, 'data-dim': dim(id), 'aria-pressed': picked === id,
    onClick: () => setPicked(picked === id ? '' : id), ...point(id)});
  const area = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<{d: string; lit: boolean; x1: number; y1: number; x2: number; y2: number}[]>([]);
  const [size, setSize] = useState({width: 0, height: 0});
  const drawn = JSON.stringify([links, active, room]);
  useLayoutEffect(() => {
    const node = area.current;
    if (!node) return;
    const draw = () => {
      const frame = node.getBoundingClientRect();
      const at = new Map([...node.querySelectorAll<HTMLElement>('[data-key]')].map(element => [element.dataset.key!, element.getBoundingClientRect()]));
      // Lines that leave or reach the same block are spread along its edge, so they do not pile onto one point.
      const outs = new Map<string, number>(), ins = new Map<string, number>(), used = new Map<string, number>();
      for (const link of links) {outs.set(link.from, (outs.get(link.from) ?? 0) + 1); ins.set(link.to, (ins.get(link.to) ?? 0) + 1);}
      const along = (side: string, id: string, box: DOMRect, total: number) => {
        const order = used.get(side + id) ?? 0;
        used.set(side + id, order + 1);
        const reach = Math.min(box.height - 20, (total - 1) * 12);
        return box.top + box.height / 2 - reach / 2 + (total > 1 ? order * reach / (total - 1) : 0) - frame.top;
      };
      setSize({width: frame.width, height: frame.height});
      setPaths(links.flatMap(link => {
        const from = at.get(link.from), to = at.get(link.to);
        if (!from || !to || !from.width || !to.width) return [];
        const x1 = from.right - frame.left, y1 = along('out', link.from, from, outs.get(link.from)!);
        const x2 = to.left - frame.left, y2 = along('in', link.to, to, ins.get(link.to)!);
        const bend = (x2 - x1) / 2;
        return [{d: `M${x1} ${y1} C${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`, lit: lit(link), x1, y1, x2, y2}];
      }));
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(node);
    return () => watch.disconnect();
  }, [drawn]);
  let row = 1;
  // The rows share what is left of the screen: from roomy lines down to tight ones, never below what stays readable.
  const fitted = room.width > 900 && room.height > 0;
  const line = fitted ? Math.max(22, Math.min(40, Math.floor((room.height - 58 - (rows.length - 1) * 4) / Math.max(1, rows.length)))) : 0;
  return <div className="task-flow" ref={area} data-active={Boolean(active)} data-size={!fitted ? 'free' : line < 30 ? 'tight' : 'full'}
    style={fitted ? {'--flow-line': line + 'px'} as React.CSSProperties : undefined}>
    <svg className="task-flow-lines" width={size.width} height={size.height} aria-hidden="true">
      {paths.map((path, index) => <g key={index} data-lit={path.lit}>
        <path d={path.d} /><circle cx={path.x1} cy={path.y1} r="3.5" /><circle cx={path.x2} cy={path.y2} r="3.5" /></g>)}
    </svg>
    <div className="task-flow-heads" aria-hidden="true">
      <span>본부 · 팀</span><span>프로젝트</span><span>과제 선정</span><span>공통 요청</span>
    </div>
    {/* The rows are named up front so the request column can span all of them instead of stretching the first one. */}
    <div className="task-flow-grid" style={{gridTemplateRows: `repeat(${rows.length}, auto)`}}>
      {teams.map(team => {
        const mine = rows.filter(item => teamOf(item) === team);
        const start = row;
        row += mine.length;
        return [
          <button key={'t' + team} type="button" className="flow-block flow-team" style={{gridColumn: 1, gridRow: `${start} / span ${mine.length}`}} {...block('team:' + team)}>
            <strong>{team}</strong><small>프로젝트 {mine.length}개</small></button>,
          ...mine.flatMap((item, offset) => {
            const rating = standingRating(item);
            const at = start + offset;
            return [
              <div key={'p' + item.id} className="flow-block flow-project" style={{gridColumn: 2, gridRow: at}} data-key={'project:' + item.id}
                data-dim={dim('project:' + item.id)} {...point('project:' + item.id)}>
                <button type="button" className="flow-pick" aria-pressed={picked === 'project:' + item.id} title={item.name}
                  onClick={() => setPicked(picked === 'project:' + item.id ? '' : 'project:' + item.id)}>
                  {rating && <span className="task-rank">{rank.get(item.id)}</span>}
                  <span><strong>{item.name.startsWith(team + ' · ') ? item.name.slice(team.length + 3) : item.name}</strong>
                    <small className="flow-narrow-only">{[team, ...(rating?.themes ?? [])].join(' · ')}</small></span>
                </button>
                <button type="button" className="flow-open" aria-label={item.name + ' 열기'} onClick={() => open(item.id)}>열기 <span aria-hidden="true">→</span></button>
              </div>,
              rating ? <div key={'r' + item.id} className="flow-block flow-rating" style={{gridColumn: 3, gridRow: at}} data-key={'rating:' + item.id}
                data-dim={dim('rating:' + item.id)} {...point('rating:' + item.id)}>
                <span className="task-total"><strong>{ratingTotal(item)}</strong><small>/ {ratingFull(item)}{item.interview_rating ? ' · 인터뷰 후' : ' · 설문 기준'}</small></span>
                <span className="flow-scores">{axesOf(item).map(axis =>
                  <span key={axis.name} title={axis.title}><small>{axis.short}</small>
                    <em aria-label={`${axis.title} ${rating[axis.name] ? rating[axis.name] + '점, 5점 만점' : '확인 필요'}`}>{rating[axis.name] || '?'}</em></span>)}</span>
                <button type="button" className="flow-why-button" aria-haspopup="dialog" aria-label={item.name + ' 점수의 근거 보기'}
                  onClick={() => {setWhy(item.id); whyDialog.current?.showModal();}}>근거</button>
              </div> : <div key={'r' + item.id} className="flow-block flow-rating flow-unrated" style={{gridColumn: 3, gridRow: at}}
                data-key={'rating:' + item.id} data-dim={dim('rating:' + item.id)}>평가 전</div>,
            ];
          }),
        ];
      })}
      <div className="task-flow-side" style={{gridColumn: 4, gridRow: '1 / -1'}}>
        {themes.map(([theme, count]) => <button key={theme} type="button" className="flow-block flow-theme" {...block('theme:' + theme)}>
          <strong>{theme}</strong><small>프로젝트 {count}개</small></button>)}
        {themes.length === 0 && <p>평가된 프로젝트가 생기면 같은 요청끼리 여기에 묶입니다.</p>}
      </div>
    </div>
    <dialog ref={whyDialog} className="prototype-dialog rating-why" aria-labelledby="rating-why-title" onClose={() => setWhy('')}>
      {whyProject && standingRating(whyProject) && <RatingReasons project={whyProject} close={() => whyDialog.current?.close()} open={() => open(whyProject.id)} />}
    </dialog>
  </div>;
}

const scoreWords = ['확인 필요', '매우 낮음', '낮음', '보통', '높음', '매우 높음'];
const scoreMeanings: Record<RatingName, [string, string]> = {
  impact: ['효과 크기', '이 일이 개선되면 시간이나 비용이 얼마나 줄어드는지를 봅니다. 점수가 높을수록 줄어드는 양이 큽니다.'],
  repetition: ['반복·실수', '같은 일을 얼마나 자주 되풀이하는지, 실수로 다시 하는 일이 얼마나 잦은지를 봅니다. 점수가 높을수록 자동화했을 때 덜어지는 수고가 큽니다.'],
  chain: ['연쇄 효과', '이 일이 빨라지면 뒤에서 기다리던 사람이나 다음 단계도 같이 빨라지는지를 봅니다. 점수가 높을수록 주변까지 빨라집니다.'],
  dependence: ['사람 의존 해소', '특정 사람만 할 수 있는 일인지, 방법이 그 사람 머릿속에만 있는지를 봅니다. 점수가 높을수록 담당자가 바뀌거나 자리를 비워도 일이 이어지게 만드는 효과가 큽니다.'],
  focus: ['본업 집중', '숙련된 사람이 옮겨 적기나 모으기 같은 단순한 일에 시간을 쓰고 있는지를 봅니다. 점수가 높을수록 본래 해야 할 일에 돌려줄 시간이 많습니다.'],
  reach: ['영향 범위', '몇 명, 몇 팀이 혜택을 보는지를 봅니다. 한 사람의 불편이면 낮고, 팀 전체나 여러 팀의 불편이면 높습니다.'],
  quality: ['결과물의 질', '사람마다, 때마다 결과가 달라지는지와 틀렸을 때 피해가 큰지를 봅니다. 점수가 높을수록 결과가 고르고 정확해지는 효과가 큽니다.'],
  visibility: ['현황 파악', '지금 상태를 한눈에 볼 수 없어 판단이 늦어지는지를 봅니다. 점수가 높을수록 현황이 바로 보여 결정이 빨라집니다.'],
  scale: ['일이 늘어도 버티는가', '일이 늘어나면 사람도 그만큼 더 필요한지를 봅니다. 점수가 높을수록 일이 늘어도 지금 인원으로 감당할 수 있게 됩니다.'],
};

// Why a project got its rating, written for someone who has not read the analysis: what each score looks at, how high
// it is in words, and the analysis's own reason underneath.
type JudgmentEvidence = {has_survey: boolean; criteria: {name: AxisName;
  details: {label: string; interview: string; answers: {number: string; title: string; answer: string}[]}[]}[]};

// Why a request got its scores, laid out like the "판단 기준" page: for each of the four, what was answered to the
// questions it is read from, then the score after the survey (1차) and the score after the interview (2차).
function RatingReasons({project, close, open}: {project: Project; close: () => void; open: () => void}) {
  const after = project.interview_rating ?? null;
  const before = project.survey_rating ?? null;
  const rating = (after ?? before)!;
  const axes = axesOf(project);
  const unknown = ratingUnknown(project);
  const [evidence, setEvidence] = useState<JudgmentEvidence>();
  useEffect(() => {
    let active = true;
    setEvidence(undefined);
    api<JudgmentEvidence>('/projects/' + project.id + '/judgment-evidence').then(found => {if (active) setEvidence(found);}).catch(() => undefined);
    return () => {active = false;};
  }, [project.id]);
  const scoreText = (score: number) => score ? `${score}점 · ${scoreWords[score]}` : scoreWords[0];
  return <>
    <div className="prototype-dialog-heading">
      <h2 id="rating-why-title">점수의 근거</h2>
      <button type="button" autoFocus onClick={close}>닫기</button>
    </div>
    <div className="rating-why-top">
      <div><small>{project.team || noTeam}</small><strong>{project.name}</strong></div>
      <p><b>{judgmentSum(rating)}</b><span>/ {axes.length * 5}점</span></p>
    </div>
    <ol className="why-stages">
      <li data-stage="survey" data-on={Boolean(before)}><i>1차</i><span>설문 뒤</span>
        <b>{before ? <>{judgmentSum(before)}<small>/15</small></> : '아직 없음'}</b></li>
      <li data-stage="interview" data-on={Boolean(after)}><i>2차</i><span>인터뷰 뒤</span>
        <b>{after ? <>{judgmentSum(after)}<small>/20</small></> : '인터뷰 전'}</b></li>
    </ol>
    <p className="rating-why-lead">{after ? '지금 순위는 2차 점수로 정합니다.' : '지금 순위는 1차 점수로 정합니다. 인터뷰 분석을 실행하면 2차로 다시 매깁니다.'}
      {unknown > 0 && ` 아직 ${unknown}가지는 ‘확인 필요’라서 합계에 들어가지 않았습니다.`}</p>
    {judgmentAxes.map((axis, index) => {
      const details = evidence?.criteria.find(item => item.name === axis.name)?.details ?? [];
      const inSurvey = axis.name !== 'feasible';
      return <section key={axis.name} className="why-card" aria-labelledby={'why-' + axis.name}>
        <header>
          <span className="criteria-number" aria-hidden="true">{index + 1}</span>
          <div><h3 id={'why-' + axis.name}>{axis.title}</h3><p>{axis.meaning}</p></div>
        </header>
        <div className="why-table" role="table" aria-label={axis.title + '에 대한 설문 응답'}>
          <div role="row" className="why-head"><span role="columnheader">보는 것</span>
            <span role="columnheader" data-stage="survey"><i>1차</i>설문에 이렇게 답했습니다</span></div>
          {details.map(detail => <div role="row" key={detail.label}>
            <strong role="cell">{detail.label}</strong>
            <span role="cell" data-stage="survey">{detail.answers.map(answer => <span key={answer.number} className="why-answer" data-empty={!answer.answer}>
              <b title={answer.title}>{answer.number}</b>{answer.answer || '답 없음'}</span>)}</span>
          </div>)}
          {!evidence && <div role="row"><span role="cell" className="why-loading">설문 응답을 불러오는 중…</span></div>}
          {evidence && !evidence.has_survey && <div role="row"><span role="cell" className="why-loading">이 프로젝트에는 설문 응답이 없습니다.</span></div>}
        </div>
        <div className="why-verdict" data-stage="survey" data-off={!inSurvey || !before}>
          <p><i>1차</i><strong>{!inSurvey ? '매기지 않음' : before ? scoreText(before[axis.name] ?? 0) : '아직 없음'}</strong>
            {inSurvey && before && <span className="rating-dots" aria-hidden="true">{[1, 2, 3, 4, 5].map(step => <i key={step} data-on={step <= (before[axis.name] ?? 0)} />)}</span>}</p>
          <p>{!inSurvey ? '설문만으로는 알 수 없어, 위 답은 인터뷰에서 물을 거리로만 씁니다.'
            : before ? before.reasons?.[axis.name] || '이유가 기록되지 않았습니다.' : '설문 응답으로 아직 판단하지 않았습니다.'}</p>
        </div>
        <div className="why-verdict" data-stage="interview" data-off={!after}>
          <p><i>2차</i><strong>{after ? scoreText(after[axis.name] ?? 0) : '인터뷰 전'}</strong>
            {after && <span className="rating-dots" aria-hidden="true">{[1, 2, 3, 4, 5].map(step => <i key={step} data-on={step <= (after[axis.name] ?? 0)} />)}</span>}</p>
          <p>{after ? after.reasons?.[axis.name] || '이유가 기록되지 않았습니다.' : '인터뷰 분석을 실행하면 여기에 점수와 이유가 나옵니다.'}</p>
        </div>
      </section>;
    })}
    <div className="rating-why-foot">
      <p>점수는 AI가 설문 응답{after ? '과 인터뷰 분석' : ''}을 읽고 ‘판단 기준’에 따라 매긴 것입니다.</p>
      <button type="button" onClick={() => {close(); open();}}>프로젝트 열기 <span aria-hidden="true">→</span></button>
    </div>
  </>;
}

const surveyTypeNames = {single: '하나 선택', multi: '여러 개 선택', text: '짧은 글', long: '긴 글'};

// The survey as respondents see it, with each part editable in place: wording, choices, "required", and questions
// added or removed. Pages and branching stay, and the questions the intake reads cannot be removed.
function SurveyFormEditor({dirty}: {dirty: React.MutableRefObject<boolean>}) {
  const [form, setForm] = useState<SurveyFormDefinition>();
  const [saved, setSaved] = useState('');
  const [editing, setEditing] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api<SurveyFormDefinition>('/survey-form').then(loaded => {setForm(loaded); setSaved(JSON.stringify(loaded));})
      .catch(() => setProblem('설문지를 불러오지 못했습니다.'));
  }, []);
  const changed = !!form && JSON.stringify(form) !== saved;
  useEffect(() => {dirty.current = changed;}, [changed, dirty]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 2400);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!form) return problem ? <p role="alert">{problem}</p> : <p role="status">불러오는 중…</p>;
  const link = shareOrigin + '/?survey';
  const branching = new Set(form.sections.flatMap(section => section.show_if ? [section.show_if.question] : []));
  const savedNumbers = new Set((JSON.parse(saved) as SurveyFormDefinition).sections.flatMap(section => section.questions.map(question => question.id)));
  // A new question takes a sub-number of the one above it (Q05 → Q05-1) and sits after that question's group.
  const addQuestion = (sectionId: string, above: string) => {
    const base = above.split('-')[0];
    const used = new Set([...form.sections.flatMap(section => section.questions.map(question => question.id)), ...(form.retired ?? [])]);
    let count = 1;
    while (used.has(`${base}-${count}`)) count += 1;
    const id = `${base}-${count}`;
    change({sections: form.sections.map(section => {
      if (section.id !== sectionId) return section;
      const at = section.questions.reduce((last, question, index) => question.id.split('-')[0] === base ? index : last, section.questions.length - 1);
      return {...section, questions: [...section.questions.slice(0, at + 1), {id, title: '', type: 'text' as const, help: '', required: false},
        ...section.questions.slice(at + 1)]};
    })});
    setEditing(id);
  };
  const removeQuestion = (sectionId: string, id: string) => {
    change({sections: form.sections.map(section => section.id === sectionId
      ? {...section, questions: section.questions.filter(question => question.id !== id)} : section)});
    setEditing('');
  };
  const change = (next: Partial<SurveyFormDefinition>) => {setForm({...form, ...next}); setProblem('');};
  const changeSection = (id: string, next: Partial<SurveySection>) =>
    change({sections: form.sections.map(section => section.id === id ? {...section, ...next} : section)});
  const changeQuestion = (id: string, next: Partial<SurveyQuestion>) => {
    const before = form.sections.flatMap(section => section.questions).find(question => question.id === id);
    change({sections: form.sections.map(section => ({
      ...section,
      // The page that follows a choice keeps following it when the choice is reworded.
      show_if: section.show_if && section.show_if.question === id && next.options && before?.options
        ? {...section.show_if, equals: next.options[before.options.indexOf(section.show_if.equals)] ?? section.show_if.equals} : section.show_if,
      questions: section.questions.map(question => question.id === id ? {...question, ...next} : question),
    }))});
  };
  const save = async () => {
    setBusy(true); setProblem('');
    try {
      const kept = await api<SurveyFormDefinition>('/survey-form', 'PUT', form);
      setForm(kept); setSaved(JSON.stringify(kept)); setEditing(''); setNotice('설문지를 저장했습니다.');
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : '저장하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    } finally {
      setBusy(false);
    }
  };
  const editButton = (id: string, name: string) =>
    <button type="button" className="survey-ghost" data-on={editing === id} aria-expanded={editing === id}
      aria-label={`${name} ${editing === id ? '수정 마치기' : '수정'}`}
      onClick={() => setEditing(editing === id ? '' : id)}>{editing === id ? '완료' : '수정'}</button>;
  const toggleSwitch = (label: string, on: boolean, set: (next: boolean) => void) =>
    <label className="survey-switch"><input type="checkbox" role="switch" checked={on} onChange={event => set(event.target.checked)} />
      <i aria-hidden="true" /><span>{label}</span></label>;
  return <div className="survey-editor">
    <div className="survey-share">
      <div><strong>응답자에게 보내는 주소</strong><span>{link}</span></div>
      <button type="button" onClick={() => {void navigator.clipboard?.writeText(link).then(() => setCopied(true)).catch(() => {});}}>
        {copied ? '복사됨' : '주소 복사'}</button>
      <a href={link} target="_blank" rel="noreferrer">설문 열기</a>
    </div>
    <article className="survey-card" data-editing={editing === 'head'}>
      <div className="survey-card-top"><span className="survey-chip" data-kind="plain">설문 소개</span>{editButton('head', '설문 제목과 안내')}</div>
      {editing !== 'head' ? <><h3>{form.title}</h3>{form.intro.map((text, index) => <p key={index}>{text}</p>)}</>
        : <div className="survey-fields">
          <label><span>설문 제목</span><GrowingText className="survey-input-title" value={form.title} maxLength={200} onChange={title => change({title})} /></label>
          <label><span>안내 글 <small>한 줄이 한 문단입니다</small></span>
            <GrowingText value={form.intro.join('\n')} onChange={text => change({intro: text.split('\n')})} /></label>
        </div>}
    </article>
    {form.sections.map((section, index) => <section key={section.id} className="survey-page">
      <div className="survey-page-head" data-editing={editing === 'section:' + section.id}>
        <div className="survey-card-top"><span className="survey-chip" data-kind="page">{index + 1}페이지</span>{editButton('section:' + section.id, section.title)}</div>
        {editing !== 'section:' + section.id ? <><h3>{section.title}</h3>{section.description && <p>{section.description}</p>}</>
          : <div className="survey-fields">
            <label><span>페이지 제목</span><GrowingText className="survey-input-title" value={section.title} maxLength={200} onChange={title => changeSection(section.id, {title})} /></label>
            <label><span>페이지 설명 <small>비워 두어도 됩니다</small></span>
              <GrowingText value={section.description ?? ''} onChange={description => changeSection(section.id, {description})} /></label>
          </div>}
        {section.show_if && <p className="survey-branch">{section.show_if.question}에서 “{section.show_if.equals}”를 고른 사람에게만 보이는 페이지입니다.</p>}
      </div>
      {section.questions.map(question => {
        const options = question.options ?? [];
        const fixed = branching.has(question.id);
        const fresh = !savedNumbers.has(question.id);
        const open = editing === question.id;
        return <article key={question.id} className="survey-card" data-editing={open}>
          <div className="survey-card-top">
            <span className="survey-chip">{question.unnumbered ? '번호 없음' : shownSurveyNumber(form, question.id)}</span>
            <span className="survey-meta">{fresh && <b>새 문항</b>}{question.required ? '필수' : '선택'} · {surveyTypeNames[question.type]}{question.max ? ` · 최대 ${question.max}개` : ''}</span>
            {editButton(question.id, question.id + ' 문항')}
          </div>
          {!open ? <>
            <h4>{question.title || '(질문을 입력해 주세요)'}</h4>
            {question.help && <p>{question.help}</p>}
            {question.options ? <ul className="survey-choices" data-type={question.type}>
              {options.map((option, at) => <li key={at}><i aria-hidden="true" />{option || '(빈 선택지)'}</li>)}
              {question.other && <li><i aria-hidden="true" />기타 (직접 입력)</li>}</ul>
              : <div className="survey-blank" data-type={question.type}>{question.type === 'long' ? '긴 글로 답하는 칸' : '짧은 글로 답하는 칸'}</div>}
          </> : <div className="survey-fields">
            {fresh && <div className="survey-field"><span id={'kind-' + question.id}>답하는 방식</span>
              <div className="survey-segments" role="group" aria-labelledby={'kind-' + question.id}>
                {(Object.keys(surveyTypeNames) as SurveyQuestion['type'][]).map(type => <button key={type} type="button" aria-pressed={question.type === type}
                  onClick={() => {
                    const choice = type === 'single' || type === 'multi';
                    changeQuestion(question.id, {type, options: choice ? question.options ?? ['', ''] : undefined, other: choice ? question.other : undefined});
                  }}>{surveyTypeNames[type]}</button>)}
              </div></div>}
            <label><span>질문</span><GrowingText className="survey-input-title" value={question.title} maxLength={500} focus={fresh && !question.title}
              placeholder="응답자에게 물을 내용" onChange={title => changeQuestion(question.id, {title})} /></label>
            <label><span>도움말 <small>비워 두어도 됩니다</small></span><GrowingText value={question.help} placeholder="설명이나 예시"
              onChange={help => changeQuestion(question.id, {help})} /></label>
            {question.options && <fieldset className="survey-choice-edit" data-type={question.type}>
              <legend>선택지</legend>
              {fixed && <p>답에 따라 다음 페이지가 정해지는 문항이라 문구만 바꿀 수 있습니다.</p>}
              {options.map((option, at) => <div key={at} className="survey-choice-row"><i aria-hidden="true" />
                <input aria-label={`선택지 ${at + 1}`} value={option} maxLength={300} placeholder={`선택지 ${at + 1}`}
                  onChange={event => changeQuestion(question.id, {options: options.map((item, other) => other === at ? event.target.value : item)})} />
                {!fixed && <button type="button" className="survey-icon-button" disabled={options.length <= 2} aria-label={`선택지 ${at + 1} 삭제`}
                  onClick={() => changeQuestion(question.id, {options: options.filter((_, other) => other !== at)})}><span aria-hidden="true">×</span></button>}
              </div>)}
              {question.other && <div className="survey-choice-row" data-other="true"><i aria-hidden="true" /><span>기타 (응답자가 직접 입력)</span></div>}
              {!fixed && <button type="button" className="survey-text-button" onClick={() => changeQuestion(question.id, {options: [...options, '']})}>
                <span aria-hidden="true">＋</span> 선택지 추가</button>}
            </fieldset>}
            <div className="survey-switches">
              {toggleSwitch('꼭 답해야 하는 문항', question.required, required => changeQuestion(question.id, {required}))}
              {question.options && toggleSwitch('“기타” 직접 입력 받기', !!question.other, other => changeQuestion(question.id, {other: other || undefined}))}
              {question.max !== undefined && <label className="survey-max"><span>최대 선택 개수</span>
                <input type="number" min={1} max={options.length} value={question.max}
                  onChange={event => changeQuestion(question.id, {max: Math.max(1, Math.min(options.length, Number(event.target.value) || 1))})} /></label>}
            </div>
            <div className="survey-card-actions">
              <button type="button" className="survey-text-button" onClick={() => addQuestion(section.id, question.id)}><span aria-hidden="true">＋</span> 아래에 문항 추가</button>
              {form.locked?.[question.id] ? <p>지울 수 없는 문항입니다. {form.locked[question.id]}</p>
                : section.questions.length <= 1 ? <p>페이지마다 문항이 하나는 있어야 해서 지울 수 없습니다.</p>
                : <button type="button" className="survey-text-button" data-danger="true" onClick={() => {
                  if (fresh || confirm(`${question.id} 문항을 지울까요? 저장하면 설문에서 사라집니다.`)) removeQuestion(section.id, question.id);
                }}>문항 삭제</button>}
            </div>
          </div>}
        </article>;
      })}
      <button type="button" className="survey-add" onClick={() => addQuestion(section.id, section.questions[section.questions.length - 1].id)}>
        <span aria-hidden="true">＋</span> 이 페이지에 문항 추가</button>
    </section>)}
    <div className="survey-edit-bar" data-changed={changed}>
      {problem ? <p role="alert">{problem}</p> : <p role="status">{notice || (changed ? '저장하지 않은 변경이 있습니다.' : '수정을 눌러 문항을 고치거나 추가·삭제할 수 있습니다.')}</p>}
      <button type="button" disabled={!changed || busy} onClick={() => {setForm(JSON.parse(saved)); setEditing(''); setProblem('');}}>되돌리기</button>
      <button type="button" className="primary" disabled={!changed || busy} onClick={() => void save()}>{busy ? '저장 중…' : '저장'}</button>
    </div>
  </div>;
}

// A text box that is as tall as what is written in it, so a one-line question does not sit in a three-line box.
function GrowingText({value, onChange, className, maxLength, placeholder, focus}: {value: string; onChange: (text: string) => void;
  className?: string; maxLength?: number; placeholder?: string; focus?: boolean}) {
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    node.style.height = 'auto';
    node.style.height = node.scrollHeight + 2 + 'px';
  }, [value]);
  useEffect(() => {if (focus) box.current?.focus();}, []);
  return <textarea ref={box} rows={1} className={className} value={value} maxLength={maxLength} placeholder={placeholder}
    onChange={event => onChange(event.target.value)} />;
}

type SurveyStatsQuestion = {id: string; label: string; type: string; answered: number;
  options?: {label: string; count: number}[]; other?: string[]; answers?: string[]};
type SurveyStatsData = {title: string; total: number; sources: {form: number; google: number}; latest: number;
  sections: {title: string; questions: SurveyStatsQuestion[]}[]};

// Every response at a glance: how often each choice was picked and what people wrote, question by question.
function SurveyStats() {
  const [data, setData] = useState<SurveyStatsData>();
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {api<SurveyStatsData>('/survey-form/summary').then(setData).catch(() => setFailed(true));}, []);
  if (failed) return <p role="alert">응답 통계를 불러오지 못했습니다.</p>;
  if (!data) return <p role="status">불러오는 중…</p>;
  const link = shareOrigin + '/?survey';
  return <div className="survey-stats">
    <div className="survey-stats-head">
      <p><strong>응답 {data.total}개</strong>
        {data.total > 0 && <small>설문 페이지 {data.sources.form}개 · 구글 폼에서 가져온 응답 {data.sources.google}개</small>}</p>
      <div className="survey-link"><input readOnly aria-label="설문 주소" value={link} onFocus={event => event.currentTarget.select()} />
        <button type="button" onClick={() => {void navigator.clipboard?.writeText(link).then(() => setCopied(true)).catch(() => {});}}>
          {copied ? '복사됨' : '주소 복사'}</button>
        <a href={link} target="_blank" rel="noreferrer">설문 열기</a></div>
    </div>
    {data.sections.map(section => section.questions.some(question => question.answered) && <section key={section.title}>
      <h3>{section.title}</h3>
      {section.questions.filter(question => question.answered).map(question => <div key={question.id} className="survey-stat">
        <h4>{question.label}<small>응답 {question.answered}개</small></h4>
        {question.options ? <ul className="survey-bars">{question.options.map(option => {
          const share = question.answered ? Math.round(option.count / question.answered * 1000) / 10 : 0;
          return <li key={option.label}><span>{option.label}</span>
            <div className="survey-bar" role="img" aria-label={`${option.count}명, ${share}%`}><i style={{width: share + '%'}} /></div>
            <b>{option.count}<small>{share}%</small></b></li>;
        })}</ul> : null}
        {question.other && question.other.length > 0 && <ul className="survey-answers">{question.other.map((text, index) => <li key={index}>기타 · {text}</li>)}</ul>}
        {question.answers && <ul className="survey-answers">{question.answers.slice(0, 5).map((text, index) => <li key={index}>{text}</li>)}</ul>}
        {question.answers && question.answers.length > 5 && <details><summary>나머지 {question.answers.length - 5}개 더 보기</summary>
          <ul className="survey-answers">{question.answers.slice(5).map((text, index) => <li key={index}>{text}</li>)}</ul></details>}
      </div>)}
    </section>)}
    {data.total === 0 && <p>아직 응답이 없습니다. 위 주소를 응답자에게 보내 주세요.</p>}
  </div>;
}

const startQuery = new URLSearchParams(location.search);
const reviewToken = startQuery.get('review');
const feedbackToken = startQuery.get('feedback');
const captureProject = startQuery.get('capture');
createRoot(document.getElementById('root')!).render(
  feedbackToken ? <FeedbackPage token={feedbackToken} /> : startQuery.has('survey') ? <SurveyPage /> : captureProject ? <PrototypeCapture projectId={captureProject} only={startQuery.has('screen') ? Number(startQuery.get('screen')) || 0 : null} round={Number(startQuery.get('round')) || 0} />
    : reviewToken ? <PrototypeReviewPage token={reviewToken} /> : <App />);

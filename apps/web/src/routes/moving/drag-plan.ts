import {
  PRIORITIES,
  droppedPriority,
  type NextRun,
  type Priority,
  type TaskStatus,
} from '@rumo/contract';

export type MoveBox = 'proposals' | 'blocked' | TaskStatus | 'closed';

export type TopBox = 'needs-me' | 'done' | 'closed';

export type PlacedBox = 'proposals' | 'backlog' | 'todo';

export interface PlanCard {
  readonly id: string;
  readonly serverId?: string;
  readonly projectId: string;
  readonly priority: Priority;
  readonly next: NextRun;
  readonly notBefore: string | null;
}

export type DropAt = number | null | 'own';

export interface MovingCard extends PlanCard {
  readonly box: MoveBox;
}

export interface PlanOptions {
  readonly now: number;
  readonly anyProject: boolean;
  readonly servers?: readonly string[];
}

export interface Anchors {
  readonly afterId?: string;
  readonly beforeId?: string;
}

export type Stopped = 'resumes' | 'delayed' | 'start';

export interface Count {
  readonly index: number;
  readonly total: number;
}

export interface RefusedPlan {
  readonly kind: 'refuse';
  readonly box: MoveBox;
  readonly reason: string;
}

export interface TopPlan {
  readonly kind: 'top';
  readonly box: TopBox;
  readonly index: number;
  readonly writes: boolean;
}

export interface PlacePlan {
  readonly kind: 'place';
  readonly box: PlacedBox;
  readonly status: 'backlog' | 'todo';
  readonly index: number;
  readonly total: number;
  readonly priority: Priority;
  readonly stopped: Stopped | null;
  readonly anchors: Anchors;
  readonly ofProject: Count | null;
  readonly writes: boolean;
}

export type MovePlan = RefusedPlan | TopPlan | PlacePlan;

export const ONLY_WORKER = 'Only a worker moves a task here.';
export const ONLY_AGENT = 'Only an agent proposes a task.';
export const PROPOSAL_ONLY = 'Start it in Todo, or drop it on Closed to discard it.';

export const BLOCKED_ONLY = 'A task sits here only while it waits for another.';
export const BLOCKED_BY_ITSELF = 'It moves to Todo by itself when what it waits for is done.';

const PROPOSAL_BOXES: readonly MoveBox[] = ['proposals', 'todo', 'closed'];

export const refusalOf = (from: MoveBox, box: MoveBox): string | null => {
  if (box === 'blocked') return BLOCKED_ONLY;
  if (from === 'blocked' && box === 'todo') return BLOCKED_BY_ITSELF;
  if (from === 'proposals') return PROPOSAL_BOXES.includes(box) ? null : PROPOSAL_ONLY;
  if (box === 'running' || box === 'waiting') return ONLY_WORKER;
  return box === 'proposals' ? ONLY_AGENT : null;
};

const RESUMING = 0;
const QUEUED = 1;
const DELAYED = 2;

interface Band {
  readonly rank: number;
  readonly at: number;
}

const bandOf = (card: PlanCard, status: TaskStatus, now: number): Band => {
  if (status !== 'todo') return { rank: QUEUED, at: 0 };
  const due = card.notBefore === null ? 0 : Date.parse(card.notBefore);
  if (due > now) return { rank: DELAYED, at: due };
  return { rank: card.next === 'resume' ? RESUMING : QUEUED, at: 0 };
};

const compareBands = (left: Band, right: Band): number =>
  left.rank - right.rank || left.at - right.at;

const rankOf = (priority: Priority): number => PRIORITIES.indexOf(priority);

const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high);

const stoppedBy = (band: Band, below: boolean, above: Band | undefined): Stopped => {
  if (band.rank === DELAYED) return 'start';
  if (below) return 'resumes';
  return above?.rank === DELAYED ? 'delayed' : 'resumes';
};

interface Segment {
  readonly start: number;
  readonly cards: readonly PlanCard[];
}

// A box lists one server's cards after another, so a card only has places among its own server's.
const segmentOf = (
  moving: MovingCard,
  others: readonly PlanCard[],
  servers: readonly string[],
): Segment => {
  const cards = others.filter((card) => card.serverId === moving.serverId);
  const first = cards[0];
  if (first !== undefined) return { start: others.indexOf(first), cards };
  const order = servers.indexOf(moving.serverId ?? '');
  const start = others.filter((card) => servers.indexOf(card.serverId ?? '') < order).length;
  return { start, cards };
};

export function planMove(
  moving: MovingCard,
  box: MoveBox,
  index: DropAt,
  cards: readonly PlanCard[],
  options: PlanOptions,
): MovePlan {
  const reason = refusalOf(moving.box, box);
  if (reason !== null) return { kind: 'refuse', box, reason };
  const isMoving = (card: PlanCard): boolean =>
    card.id === moving.id && card.serverId === moving.serverId;
  const others = cards.filter((card) => !isMoving(card));
  const segment = segmentOf(moving, others, options.servers ?? []);
  if (box === 'needs-me' || box === 'done' || box === 'closed') {
    return { kind: 'top', box, index: segment.start, writes: moving.box !== box };
  }
  return planPlace(
    moving,
    box === 'todo' ? 'todo' : box === 'proposals' ? 'proposals' : 'backlog',
    index === 'own' ? index : (index ?? others.length) - segment.start,
    segment,
    others.length + 1,
    cards.filter((card) => card.serverId === moving.serverId),
    options,
  );
}

function planPlace(
  moving: MovingCard,
  box: PlacedBox,
  requested: number | 'own',
  segment: Segment,
  total: number,
  current: readonly PlanCard[],
  options: PlanOptions,
): PlacePlan {
  const status = box === 'todo' ? 'todo' : 'backlog';
  const own = segment.cards;
  const band = bandOf(
    moving.box === 'todo' ? moving : { ...moving, notBefore: null },
    status,
    options.now,
  );
  const bandAt = (card: PlanCard): Band => bandOf(card, status, options.now);
  const start = own.filter((card) => compareBands(bandAt(card), band) < 0).length;
  const peers = own.filter((card) => compareBands(bandAt(card), band) === 0);
  const asked =
    requested === 'own'
      ? start + peers.filter((card) => rankOf(card.priority) <= rankOf(moving.priority)).length
      : clamp(requested, 0, own.length);
  const slot = clamp(asked, start, start + peers.length);
  const above = own[asked - 1];
  const stopped =
    slot === asked
      ? null
      : stoppedBy(band, asked < start, above === undefined ? undefined : bandAt(above));

  const sameProject = (card: PlanCard): boolean => card.projectId === moving.projectId;
  const reachable = (card: PlanCard): boolean => options.anyProject || sameProject(card);
  const upperNeighbour = peers.slice(0, slot - start).findLast(reachable);
  const lowerNeighbour = peers.slice(slot - start).find(reachable);
  const priority = droppedPriority(
    moving.priority,
    upperNeighbour?.priority,
    lowerNeighbour?.priority,
  );

  // The server orders by priority first, then by the position it takes from the neighbours of that priority.
  const higher = peers.filter((card) => rankOf(card.priority) < rankOf(priority));
  const level = peers.filter((card) => card.priority === priority);
  const upper = upperNeighbour?.priority === priority ? upperNeighbour : undefined;
  const lower = lowerNeighbour?.priority === priority ? lowerNeighbour : undefined;
  const first = upper === undefined ? 0 : level.indexOf(upper) + 1;
  const last = lower === undefined ? level.length : level.indexOf(lower);
  const among = clamp(slot - start - higher.length, first, last);
  const landing = start + higher.length + among;

  // Positions are numbered per project and are not on the wire, so a server that takes neighbours of one
  // project only leaves the order against the others unknown.
  const known = first === last;
  const project = own.filter(sameProject);
  const ahead = [
    ...own.slice(0, start),
    ...higher,
    ...level.slice(0, upper === undefined ? 0 : first),
  ].filter(sameProject).length;
  const currentProject = current.filter(sameProject);
  const was = (list: readonly PlanCard[]): number =>
    list.findIndex((card) => card.id === moving.id);
  const stays =
    moving.box === box &&
    priority === moving.priority &&
    (known ? landing === was(current) : ahead === was(currentProject));

  return {
    kind: 'place',
    box,
    status,
    index: segment.start + landing,
    total,
    priority,
    stopped,
    anchors: {
      ...(upperNeighbour === undefined ? {} : { afterId: upperNeighbour.id }),
      ...(lowerNeighbour === undefined ? {} : { beforeId: lowerNeighbour.id }),
    },
    ofProject: known ? null : { index: ahead, total: project.length + 1 },
    writes: !stays,
  };
}

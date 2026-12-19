import type { Icon } from '@phosphor-icons/react';
import { Airplane } from '@phosphor-icons/react/dist/csr/Airplane';
import { Atom } from '@phosphor-icons/react/dist/csr/Atom';
import { Bell } from '@phosphor-icons/react/dist/csr/Bell';
import { Book } from '@phosphor-icons/react/dist/csr/Book';
import { Books } from '@phosphor-icons/react/dist/csr/Books';
import { Brain } from '@phosphor-icons/react/dist/csr/Brain';
import { Briefcase } from '@phosphor-icons/react/dist/csr/Briefcase';
import { Broom } from '@phosphor-icons/react/dist/csr/Broom';
import { Browser } from '@phosphor-icons/react/dist/csr/Browser';
import { Bug } from '@phosphor-icons/react/dist/csr/Bug';
import { Calendar } from '@phosphor-icons/react/dist/csr/Calendar';
import { Camera } from '@phosphor-icons/react/dist/csr/Camera';
import { Car } from '@phosphor-icons/react/dist/csr/Car';
import { ChartLine } from '@phosphor-icons/react/dist/csr/ChartLine';
import { ChatCircle } from '@phosphor-icons/react/dist/csr/ChatCircle';
import { CheckCircle } from '@phosphor-icons/react/dist/csr/CheckCircle';
import { Clock } from '@phosphor-icons/react/dist/csr/Clock';
import { Cloud } from '@phosphor-icons/react/dist/csr/Cloud';
import { Code } from '@phosphor-icons/react/dist/csr/Code';
import { Coffee } from '@phosphor-icons/react/dist/csr/Coffee';
import { Compass } from '@phosphor-icons/react/dist/csr/Compass';
import { Cpu } from '@phosphor-icons/react/dist/csr/Cpu';
import { Cube } from '@phosphor-icons/react/dist/csr/Cube';
import { CurrencyEur } from '@phosphor-icons/react/dist/csr/CurrencyEur';
import { Database } from '@phosphor-icons/react/dist/csr/Database';
import { Desktop } from '@phosphor-icons/react/dist/csr/Desktop';
import { DeviceMobile } from '@phosphor-icons/react/dist/csr/DeviceMobile';
import { Envelope } from '@phosphor-icons/react/dist/csr/Envelope';
import { FileText } from '@phosphor-icons/react/dist/csr/FileText';
import { FilmSlate } from '@phosphor-icons/react/dist/csr/FilmSlate';
import { Fire } from '@phosphor-icons/react/dist/csr/Fire';
import { Flag } from '@phosphor-icons/react/dist/csr/Flag';
import { Flask } from '@phosphor-icons/react/dist/csr/Flask';
import { Folder } from '@phosphor-icons/react/dist/csr/Folder';
import { GameController } from '@phosphor-icons/react/dist/csr/GameController';
import { Gear } from '@phosphor-icons/react/dist/csr/Gear';
import { GitBranch } from '@phosphor-icons/react/dist/csr/GitBranch';
import { GitPullRequest } from '@phosphor-icons/react/dist/csr/GitPullRequest';
import { Globe } from '@phosphor-icons/react/dist/csr/Globe';
import { Graph } from '@phosphor-icons/react/dist/csr/Graph';
import { Hammer } from '@phosphor-icons/react/dist/csr/Hammer';
import { HardDrives } from '@phosphor-icons/react/dist/csr/HardDrives';
import { Heart } from '@phosphor-icons/react/dist/csr/Heart';
import { House } from '@phosphor-icons/react/dist/csr/House';
import { Image } from '@phosphor-icons/react/dist/csr/Image';
import { Kanban } from '@phosphor-icons/react/dist/csr/Kanban';
import { Key } from '@phosphor-icons/react/dist/csr/Key';
import { Leaf } from '@phosphor-icons/react/dist/csr/Leaf';
import { Lightbulb } from '@phosphor-icons/react/dist/csr/Lightbulb';
import { Lightning } from '@phosphor-icons/react/dist/csr/Lightning';
import { Lock } from '@phosphor-icons/react/dist/csr/Lock';
import { MagnifyingGlass } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import { MapPin } from '@phosphor-icons/react/dist/csr/MapPin';
import { MusicNote } from '@phosphor-icons/react/dist/csr/MusicNote';
import { Note } from '@phosphor-icons/react/dist/csr/Note';
import { Package } from '@phosphor-icons/react/dist/csr/Package';
import { Palette } from '@phosphor-icons/react/dist/csr/Palette';
import { Pizza } from '@phosphor-icons/react/dist/csr/Pizza';
import { Plug } from '@phosphor-icons/react/dist/csr/Plug';
import { PuzzlePiece } from '@phosphor-icons/react/dist/csr/PuzzlePiece';
import { RocketLaunch } from '@phosphor-icons/react/dist/csr/RocketLaunch';
import { Robot } from '@phosphor-icons/react/dist/csr/Robot';
import { Shield } from '@phosphor-icons/react/dist/csr/Shield';
import { ShoppingCart } from '@phosphor-icons/react/dist/csr/ShoppingCart';
import { Sparkle } from '@phosphor-icons/react/dist/csr/Sparkle';
import { Star } from '@phosphor-icons/react/dist/csr/Star';
import { Storefront } from '@phosphor-icons/react/dist/csr/Storefront';
import { Tag } from '@phosphor-icons/react/dist/csr/Tag';
import { Target } from '@phosphor-icons/react/dist/csr/Target';
import { Terminal } from '@phosphor-icons/react/dist/csr/Terminal';
import { Trash } from '@phosphor-icons/react/dist/csr/Trash';
import { Tree } from '@phosphor-icons/react/dist/csr/Tree';
import { Trophy } from '@phosphor-icons/react/dist/csr/Trophy';
import { Truck } from '@phosphor-icons/react/dist/csr/Truck';
import { User } from '@phosphor-icons/react/dist/csr/User';
import { Users } from '@phosphor-icons/react/dist/csr/Users';
import { Warning } from '@phosphor-icons/react/dist/csr/Warning';
import { Wrench } from '@phosphor-icons/react/dist/csr/Wrench';

export interface PhosphorEntry {
  readonly name: string;
  readonly words: string;
  readonly Glyph: Icon;
}

export function phosphorWords(name: string): string {
  const spaced = name.replaceAll('-', ' ');
  return `${spaced.charAt(0).toUpperCase()}${spaced.slice(1)}`;
}

const GLYPH_LIST: Readonly<Record<string, Icon>> = {
  'rocket-launch': RocketLaunch,
  bug: Bug,
  sparkle: Sparkle,
  wrench: Wrench,
  note: Note,
  flask: Flask,
  'magnifying-glass': MagnifyingGlass,
  package: Package,
  lock: Lock,
  lightning: Lightning,
  palette: Palette,
  'chart-line': ChartLine,
  broom: Broom,
  books: Books,
  globe: Globe,
  lightbulb: Lightbulb,
  fire: Fire,
  'check-circle': CheckCircle,
  warning: Warning,
  trash: Trash,
  plug: Plug,
  'puzzle-piece': PuzzlePiece,
  hammer: Hammer,
  code: Code,
  terminal: Terminal,
  'git-branch': GitBranch,
  'git-pull-request': GitPullRequest,
  database: Database,
  cloud: Cloud,
  'hard-drives': HardDrives,
  cpu: Cpu,
  desktop: Desktop,
  'device-mobile': DeviceMobile,
  browser: Browser,
  robot: Robot,
  brain: Brain,
  gear: Gear,
  house: House,
  briefcase: Briefcase,
  folder: Folder,
  'file-text': FileText,
  book: Book,
  star: Star,
  heart: Heart,
  flag: Flag,
  target: Target,
  trophy: Trophy,
  shield: Shield,
  key: Key,
  users: Users,
  user: User,
  'chat-circle': ChatCircle,
  envelope: Envelope,
  bell: Bell,
  calendar: Calendar,
  clock: Clock,
  camera: Camera,
  image: Image,
  'music-note': MusicNote,
  'film-slate': FilmSlate,
  'game-controller': GameController,
  'shopping-cart': ShoppingCart,
  'currency-eur': CurrencyEur,
  car: Car,
  airplane: Airplane,
  tree: Tree,
  leaf: Leaf,
  coffee: Coffee,
  pizza: Pizza,
  graph: Graph,
  kanban: Kanban,
  cube: Cube,
  atom: Atom,
  compass: Compass,
  'map-pin': MapPin,
  truck: Truck,
  storefront: Storefront,
  tag: Tag,
};

const GLYPHS: ReadonlyMap<string, Icon> = new Map(Object.entries(GLYPH_LIST));

export const PHOSPHOR_ICONS: readonly PhosphorEntry[] = [...GLYPHS].map(([name, Glyph]) => ({
  name,
  words: phosphorWords(name),
  Glyph,
}));

export function phosphorGlyph(name: string): Icon | undefined {
  return GLYPHS.get(name);
}

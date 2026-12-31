export interface Skill {
  readonly name: string;
  readonly description: string | null;
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

function parseSkills(value: unknown): Skill[] {
  if (!Array.isArray(value)) return [];
  const skills: Skill[] = [];
  for (const entry of value) {
    const { name, description } = record(entry);
    if (typeof name !== 'string' || name === '') continue;
    skills.push({
      name,
      description: typeof description === 'string' && description !== '' ? description : null,
    });
  }
  return skills;
}

const sortedSkills = (skills: readonly Skill[]): readonly Skill[] =>
  [...new Map(skills.map((skill) => [skill.name, skill])).values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

export function skillsOf(source: string, directoryPath: string | null): readonly Skill[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return [];
  }
  const catalog = record(parsed);
  const own = directoryPath === null ? [] : parseSkills(record(catalog.dirs)[directoryPath]);
  return sortedSkills([...parseSkills(catalog.skills), ...own]);
}

export interface Lane {
  readonly name: string;
  readonly default: boolean;
}

export function lanesOf(source: string): readonly Lane[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return [];
  }
  const { lanes } = record(parsed);
  if (!Array.isArray(lanes)) return [];
  const listed = new Map<string, Lane>();
  for (const entry of lanes) {
    const { name, default: isDefault } = record(entry);
    if (typeof name !== 'string' || name === '' || listed.has(name)) continue;
    listed.set(name, { name, default: isDefault === true });
  }
  return [...listed.values()];
}

export function lanesByMachineOf(
  catalogs: ReadonlyMap<string, string | null>,
): ReadonlyMap<string, readonly Lane[]> {
  return new Map(
    [...catalogs].flatMap(([name, source]) =>
      source === null ? [] : [[name, lanesOf(source)] as const],
    ),
  );
}

export interface SkillGroup {
  readonly directory: string | null;
  readonly skills: readonly Skill[];
}

export interface Catalog {
  readonly skillGroups: readonly SkillGroup[];
  readonly lanes: readonly Lane[];
}

export function catalogOf(source: string): Catalog | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const catalog = record(parsed);
  const directories = Object.entries(record(catalog.dirs)).sort(([a], [b]) => a.localeCompare(b));
  return {
    skillGroups: [
      { directory: null, skills: sortedSkills(parseSkills(catalog.skills)) },
      ...directories.map(([directory, skills]) => ({
        directory,
        skills: sortedSkills(parseSkills(skills)),
      })),
    ].filter((group) => group.skills.length > 0),
    lanes: lanesOf(source),
  };
}

export function matchSkills(skills: readonly Skill[], query: string): readonly Skill[] {
  const wanted = query.toLowerCase();
  const byWholeName = skills.filter((skill) => skill.name.toLowerCase().startsWith(wanted));
  const byLastPart = skills.filter((skill) => {
    const name = skill.name.toLowerCase();
    return !name.startsWith(wanted) && name.slice(name.lastIndexOf(':') + 1).startsWith(wanted);
  });
  return [...byWholeName, ...byLastPart];
}

export interface SlashToken {
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

export function slashTokenAt(value: string, caret: number): SlashToken | null {
  const before = value.slice(0, caret);
  const match = /(^|\s)\/([^\s/]*)$/.exec(before);
  if (match === null) return null;
  const query = match[2] ?? '';
  return { start: caret - query.length - 1, end: caret, query };
}

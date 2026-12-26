export function moveRule<Rule>(rules: readonly Rule[], from: number, to: number): readonly Rule[] {
  const moving = rules[from];
  if (moving === undefined || from === to || to < 0 || to >= rules.length) return rules;
  const next = rules.filter((_, index) => index !== from);
  next.splice(to, 0, moving);
  return next;
}

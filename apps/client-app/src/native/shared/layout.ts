export type OpenableKind = 'backlog' | 'automation' | 'closed' | 'settings';
export type PageKind = 'board' | 'task' | OpenableKind;

export interface TabView {
  readonly id: number;
  readonly label: string;
  readonly home: boolean;
  readonly kind: PageKind;
  readonly attention: boolean;
}

export interface PaneView {
  readonly selected: number;
  readonly tabs: readonly TabView[];
}

export interface LayoutView {
  readonly panes: readonly PaneView[];
  readonly focused: number;
  readonly split: readonly number[];
  readonly full: boolean;
}

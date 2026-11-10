import type { View } from '../store/app';

export type IconName = 'office' | 'tasks' | 'playbooks' | 'meetings' | 'chat' | 'memory' | 'command' | 'comms' | 'usage' | 'llms';
export type NavGroup = 'Workspace' | 'Knowledge' | 'Company' | 'Admin';

export interface NavItem {
  id: View;
  label: string;
  group: NavGroup;
  icon: IconName;
  /** Who may see it; everyone when omitted. The API enforces access too. */
  roles?: string[];
}

export const NAV: NavItem[] = [
  { id: 'office', label: 'Virtual Office', group: 'Workspace', icon: 'office' },
  { id: 'tasks', label: 'Tasks', group: 'Workspace', icon: 'tasks' },
  { id: 'playbooks', label: 'Playbooks', group: 'Workspace', icon: 'playbooks' },
  { id: 'meetings', label: 'Meetings', group: 'Workspace', icon: 'meetings' },
  { id: 'chat', label: 'Chat', group: 'Workspace', icon: 'chat' },
  { id: 'memory', label: 'Memory', group: 'Knowledge', icon: 'memory' },
  { id: 'command', label: 'Command Center', group: 'Company', icon: 'command' },
  { id: 'comms', label: 'Communication', group: 'Company', icon: 'comms' },
  { id: 'usage', label: 'Cost & usage', group: 'Company', icon: 'usage', roles: ['ceo', 'admin', 'manager'] },
  { id: 'llms', label: 'LLMs', group: 'Admin', icon: 'llms', roles: ['ceo', 'admin'] },
];

const GROUPS: NavGroup[] = ['Workspace', 'Knowledge', 'Company', 'Admin'];

export const canSee = (item: NavItem, role: string): boolean => !item.roles || item.roles.includes(role);

/** The entries a role may see, in group order; a group with nothing to show is dropped. */
export function groupedNav(role: string): { group: NavGroup; items: NavItem[] }[] {
  return GROUPS.map((group) => ({ group, items: NAV.filter((n) => n.group === group && canSee(n, role)) })).filter((g) => g.items.length > 0);
}

export const titleOf = (view: View): string => NAV.find((n) => n.id === view)?.label ?? '';

/** Roles as people say them. */
export const roleLabel = (role: string): string => (role === 'ceo' ? 'CEO' : role ? role[0]!.toUpperCase() + role.slice(1) : '');

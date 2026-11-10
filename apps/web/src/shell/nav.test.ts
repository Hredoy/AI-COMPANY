import { describe, expect, it } from 'vitest';
import { NAV, groupedNav, roleLabel, titleOf } from './nav';

describe('navigation model', () => {
  it('lists the groups in a fixed order, each with its items', () => {
    const g = groupedNav('ceo');
    expect(g.map((x) => x.group)).toEqual(['Workspace', 'Knowledge', 'Company', 'Admin']);
    expect(g[0]!.items.map((i) => i.label)).toEqual(['Virtual Office', 'Tasks', 'Playbooks', 'Meetings', 'Chat']);
    expect(g[1]!.items.map((i) => i.label)).toEqual(['Memory']);
    expect(g[2]!.items.map((i) => i.label)).toEqual(['Command Center', 'Communication', 'Cost & usage']);
    expect(g[3]!.items.map((i) => i.label)).toEqual(['LLMs']);
  });

  it('shows LLMs (the Admin group) to ceo and admin only, and drops an empty group', () => {
    for (const role of ['ceo', 'admin']) expect(groupedNav(role).some((x) => x.group === 'Admin')).toBe(true);
    for (const role of ['manager', 'viewer', 'nobody']) expect(groupedNav(role).some((x) => x.group === 'Admin')).toBe(false);
  });

  it('shows Cost & usage to ceo, admin and manager but not viewers', () => {
    const sees = (role: string) => groupedNav(role).flatMap((g) => g.items).some((i) => i.id === 'usage');
    for (const role of ['ceo', 'admin', 'manager']) expect(sees(role)).toBe(true);
    for (const role of ['viewer', 'nobody']) expect(sees(role)).toBe(false);
  });

  it('every view id appears exactly once and has a title', () => {
    const ids = NAV.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const n of NAV) expect(titleOf(n.id)).toBe(n.label);
  });
});

describe('roleLabel', () => {
  it('writes roles the way people say them', () => {
    expect(roleLabel('ceo')).toBe('CEO');
    expect(roleLabel('admin')).toBe('Admin');
    expect(roleLabel('manager')).toBe('Manager');
    expect(roleLabel('viewer')).toBe('Viewer');
    expect(roleLabel('')).toBe('');
  });
});

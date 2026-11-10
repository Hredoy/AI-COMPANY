import { describe, expect, it } from 'vitest';
import type { EmployeeState } from '@aico/events';
import type { RosterItem } from '@aico/shared-types';
import { departmentLabel, departmentsOf, isFiltering, matchingIds, NO_FILTER, type OfficeFilter } from './filter';

const p = (id: string, name: string, role: string, dept: string): RosterItem => ({ employee_id: id, name, role, department_key: dept, avatar: null, workstation: null, status: 'simulated' });
const roster = [
  p('BE-001', 'Ada Lovelace', 'Backend Developer', 'engineering'),
  p('BE-002', 'Linus Torvalds', 'Backend Developer', 'engineering'),
  p('QA-001', 'Grace Hopper', 'QA Engineer', 'qa'),
  p('UX-001', 'Alan Turing', 'UX Designer', 'design'),
];
const st = (id: string, status: EmployeeState['status']): EmployeeState => ({
  employee_id: id, status, activity: '', task_ref: null, project_key: null, blocker: null, last_outcome: null, reason: null, origin: 'worker-manager', since: '', last_heartbeat: '', updated_at: '', prev_status: null,
});
const states = { 'BE-001': st('BE-001', 'working'), 'BE-002': st('BE-002', 'blocked'), 'UX-001': st('UX-001', 'offline') };
const f = (o: Partial<OfficeFilter>): OfficeFilter => ({ ...NO_FILTER, ...o });
const ids = (filter: OfficeFilter, loaded = true) => [...matchingIds(roster, states, loaded, filter)].sort();

describe('office filter', () => {
  it('no filter matches everyone and is not filtering', () => {
    expect(isFiltering(NO_FILTER)).toBe(false);
    expect(isFiltering(f({ query: '   ' }))).toBe(false);
    expect(ids(NO_FILTER)).toEqual(['BE-001', 'BE-002', 'QA-001', 'UX-001']);
  });

  it('finds people by name, id or role, ignoring case', () => {
    expect(ids(f({ query: 'ADA' }))).toEqual(['BE-001']);
    expect(ids(f({ query: 'qa-001' }))).toEqual(['QA-001']);
    expect(ids(f({ query: 'designer' }))).toEqual(['UX-001']);
    expect(ids(f({ query: 'backend' }))).toEqual(['BE-001', 'BE-002']);
  });

  it('every word must match, in any order, with extra spaces tolerated', () => {
    expect(ids(f({ query: '  backend   ada ' }))).toEqual(['BE-001']);
    expect(ids(f({ query: 'ada qa' }))).toEqual([]);
  });

  it('filters by department', () => {
    expect(ids(f({ department: 'engineering' }))).toEqual(['BE-001', 'BE-002']);
    expect(ids(f({ department: 'qa' }))).toEqual(['QA-001']);
  });

  it('filters by the true live status: no state means available, never invented activity', () => {
    expect(ids(f({ status: 'working' }))).toEqual(['BE-001']);
    expect(ids(f({ status: 'blocked' }))).toEqual(['BE-002']);
    expect(ids(f({ status: 'offline' }))).toEqual(['UX-001']);
    expect(ids(f({ status: 'available' }))).toEqual(['QA-001']);
  });

  it('before the first live snapshot everyone is unknown, so a status filter claims nothing', () => {
    expect(ids(f({ status: 'unknown' }), false)).toEqual(['BE-001', 'BE-002', 'QA-001', 'UX-001']);
    expect(ids(f({ status: 'working' }), false)).toEqual([]);
    expect(ids(f({ status: 'available' }), false)).toEqual([]);
  });

  it('combines the conditions (all must hold)', () => {
    expect(ids(f({ query: 'backend', status: 'blocked' }))).toEqual(['BE-002']);
    expect(ids(f({ department: 'qa', status: 'working' }))).toEqual([]);
  });

  it('lists the departments present, once each, sorted', () => {
    expect(departmentsOf(roster)).toEqual(['design', 'engineering', 'qa']);
    expect(departmentsOf([])).toEqual([]);
  });
});

describe('departmentLabel', () => {
  it('writes departments the way people say them: short ones are abbreviations', () => {
    expect(departmentLabel('qa')).toBe('QA');
    expect(departmentLabel('ux')).toBe('UX');
    expect(departmentLabel('engineering')).toBe('Engineering');
    expect(departmentLabel('devops')).toBe('Devops');
    expect(departmentLabel('')).toBe('');
  });
});

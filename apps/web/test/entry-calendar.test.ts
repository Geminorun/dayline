import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import EntryDetails from '../src/records/EntryDetails.vue';
import EntryRow from '../src/records/EntryRow.vue';
import { changeLanguage } from '../src/i18n';

const entry = {
  id: 'one',
  categoryId: 'reading',
  title: '跨月阅读',
  startDate: '2026-11-17',
  endDate: null,
  version: 1,
  focusVersion: 1,
  deletedAt: null,
  purgeAfter: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};
const category = {
  id: 'reading',
  name: '阅读',
  color: '#6C9BCE',
  seedKey: 'reading',
  version: 1,
  createdAt: entry.createdAt,
  updatedAt: entry.updatedAt,
};
const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount());
  changeLanguage('zh-CN', false);
});
function details(
  overrides: Partial<InstanceType<typeof EntryDetails>['$props']> = {},
) {
  const wrapper = mount(EntryDetails, {
    props: {
      entry,
      categories: [category],
      today: '2026-12-01',
      initialDate: '2026-11-25',
      readonly: false,
      focusDays: ['2026-11-17', '2026-11-25', '2026-12-01'].map((date) => ({
        entryId: entry.id,
        date,
        focused: true,
        version: 1,
      })),
      ...overrides,
    },
  });
  wrappers.push(wrapper);
  return wrapper;
}
const day = (w: ReturnType<typeof mount>, date: string) =>
  w.get(`[data-date="${date}"]`);
const month = (w: ReturnType<typeof mount>) =>
  w.get<HTMLInputElement>('input[type="month"]');

describe('read-only entry calendar details', () => {
  it('opens the source month, includes both endpoints, and distinguishes focus and today', async () => {
    const w = details();
    expect(month(w).element.value).toBe('2026-11');
    expect(day(w, '2026-11-16').classes()).not.toContain('in-range');
    expect(day(w, '2026-11-17').classes()).toContain('range-start');
    expect(day(w, '2026-11-25').classes()).toContain('is-focus');
    expect(day(w, '2026-12-01').classes()).toContain('range-end');
    expect(day(w, '2026-12-01').attributes('aria-current')).toBe('date');
    expect(day(w, '2026-12-02').classes()).not.toContain('in-range');
    await day(w, '2026-11-25').trigger('click');
    expect(w.get('.entry-calendar-selection').text()).toContain('第9天');
    expect(w.get('.entry-calendar-selection').text()).toContain('重点日');
    await day(w, '2026-11-26').trigger('click');
    expect(w.get('.entry-calendar-selection').text()).toContain('未标记重点');
    expect(w.emitted('edit')).toBeUndefined();
  });
  it('counts only this entry’s valid focus dates and excludes future, removed, and outside dates', () => {
    const w = details({
      entry: { ...entry, endDate: '2026-11-30' },
      focusDays: [
        { entryId: 'other', date: '2026-11-25', focused: true, version: 1 },
        ...['2026-11-16', '2026-11-25', '2026-12-01', '2026-12-03'].map(
          (date) => ({ entryId: entry.id, date, focused: true, version: 1 }),
        ),
        { entryId: entry.id, date: '2026-11-26', focused: false, version: 1 },
      ],
    });
    expect(w.findAll('.is-focus')).toHaveLength(1);
    expect(w.get('.entry-detail-fields').text()).toContain('1 天');
    expect(w.get('.detail-focus-dates p').text()).toBe('2026-11-25');
  });
  it('navigates across years, jumps to endpoints, and resets month and selection for another item', async () => {
    const w = details({ initialDate: '2026-12-01' });
    await w.get('[aria-label="下个月"]').trigger('click');
    expect(month(w).element.value).toBe('2027-01');
    await w.get('[aria-label="上个月"]').trigger('click');
    expect(month(w).element.value).toBe('2026-12');
    await month(w).setValue('2024-02');
    expect(day(w, '2024-02-29').element).toBeDefined();
    await w.findAll('.entry-calendar-jumps button')[0]?.trigger('click');
    expect(month(w).element.value).toBe('2026-11');
    await w.setProps({
      entry: {
        ...entry,
        id: 'two',
        title: '另一件事',
        startDate: '2026-12-01',
        endDate: '2026-12-01',
      },
    });
    expect(month(w).element.value).toBe('2026-12');
    expect(w.findAll('.is-focus')).toHaveLength(0);
    const single = day(w, '2026-12-01');
    expect(single.classes()).toEqual(
      expect.arrayContaining(['range-start', 'range-end', 'in-range']),
    );
    expect(single.attributes('aria-label')).toContain('起止');
    expect(w.find('.detail-focus-dates').exists()).toBe(false);
  });
  it('shows future plans separately and marks an open-ended future start as a single planned day', async () => {
    const w = details({
      entry: { ...entry, startDate: '2026-12-15', endDate: '2026-12-17' },
      initialDate: '2026-12-15',
    });
    expect(w.findAll('.is-planned')).toHaveLength(3);
    expect(w.findAll('.is-focus')).toHaveLength(0);
    expect(w.get('.entry-calendar-selection').text()).toContain('计划日期');
    await w.setProps({ entry: { ...entry, startDate: '2026-12-15' } });
    expect(w.findAll('.in-range')).toHaveLength(1);
    expect(day(w, '2026-12-15').classes()).toContain('is-planned');
  });
  it('keeps extreme date ranges bounded and prevents navigation beyond supported years', async () => {
    const w = details({
      entry: { ...entry, startDate: '0001-01-01', endDate: '9999-12-31' },
      initialDate: '0001-01-01',
    });
    expect(w.findAll('.entry-calendar-day')).toHaveLength(42);
    expect(w.get('[aria-label="上个月"]').attributes('disabled')).toBeDefined();
    await month(w).setValue('9999-12');
    expect(w.get('[aria-label="下个月"]').attributes('disabled')).toBeDefined();
    expect(w.findAll('.entry-calendar-day').length).toBeLessThanOrEqual(42);
    expect(day(w, '9999-12-31').classes()).toContain('range-end');
  });
  it('provides translated labels and preserves read-only access without an edit control', () => {
    changeLanguage('en', false);
    const w = details({ readonly: true, focusDays: [] });
    expect(w.get('.entry-calendar').attributes('aria-label')).toBe(
      'Entry calendar',
    );
    expect(w.find('[aria-label="Edit entry"]').exists()).toBe(false);
    expect(w.text()).not.toContain('entryCalendar.');
  });
});

it('opens card details with a native button while keeping each action independent', async () => {
  const w = mount(EntryRow, {
    props: {
      entry,
      category: '阅读',
      today: '2026-12-01',
      date: '2026-12-01',
      focused: false,
      busy: false,
      readonly: false,
    },
  });
  wrappers.push(w);
  expect(w.get('.entry-view').element.tagName).toBe('BUTTON');
  for (const selector of [
    '.focus-toggle',
    '.finish-event',
    '[aria-label="编辑跨月阅读"]',
    '[aria-label="删除跨月阅读"]',
  ]) {
    await w.get(selector).trigger('click');
    expect(w.emitted('view')).toBeUndefined();
  }
  for (const event of ['focus', 'finish', 'edit', 'remove'])
    expect(w.emitted(event)).toHaveLength(1);
  await w.get('.entry-view').trigger('click');
  expect(w.emitted('view')).toHaveLength(1);
});

it('shows related daily moments on their exact dates without changing focus status', async () => {
  const w = details({
    focusDays: [],
    moments: [
      {
        id: 'moment',
        entryId: entry.id,
        date: '2026-11-25',
        time: '19:00',
        content: '被朋友叫去吃饭',
        version: 1,
        createdAt: entry.createdAt,
        updatedAt: entry.updatedAt,
      },
    ],
  });
  expect(day(w, '2026-11-25').attributes('aria-label')).toContain('1 条片段');
  expect(day(w, '2026-11-25').find('.calendar-moment-icon').exists()).toBe(
    true,
  );
  expect(w.findAll('.is-focus')).toHaveLength(0);
  expect(w.get('.calendar-moment-list').text()).toContain(
    '19:00被朋友叫去吃饭',
  );
  await day(w, '2026-11-26').trigger('click');
  expect(w.find('.calendar-moment-list').exists()).toBe(false);
});

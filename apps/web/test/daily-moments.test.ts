import { mount, flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GuestError } from '@dayline/contracts';
import type * as RouterModule from 'vue-router';
import DailyMoments from '../src/records/DailyMoments.vue';
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof RouterModule>()),
  onBeforeRouteLeave: vi.fn(),
  onBeforeRouteUpdate: vi.fn(),
}));
const date = '2026-12-14',
  now = `${date}T04:00:00.000Z`;
const entry = {
  id: '8215ed08-99a1-460d-a4da-3e4fa674245f',
  categoryId: '76c7987d-aadb-4001-922f-26ea52d9f0e8',
  title: '阅读三体',
  startDate: date,
  endDate: null,
  version: 1,
  focusVersion: 1,
  deletedAt: null,
  purgeAfter: null,
  createdAt: now,
  updatedAt: now,
};
const moment = {
  id: '3215ed08-99a1-460d-a4da-3e4fa674245f',
  date,
  time: '19:00',
  content: '朋友临时约饭',
  entryId: null,
  version: 1,
  createdAt: now,
  updatedAt: now,
};
type Save = InstanceType<typeof DailyMoments>['$props']['save'];
const wrappers: ReturnType<typeof mount>[] = [];
afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount());
  vi.restoreAllMocks();
});
function panel(
  props: Partial<InstanceType<typeof DailyMoments>['$props']> = {},
) {
  const w = mount(DailyMoments, {
    props: {
      date,
      moments: [],
      entries: [entry],
      busy: false,
      readonly: false,
      save: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
      ...props,
    },
  });
  wrappers.push(w);
  return w;
}
describe('daily moment quick capture', () => {
  it('starts as a single compact header, opens inline, uses the selected day and keeps the same UUID after a failed save', async () => {
    const save = vi.fn<Save>(async () => {
      if (save.mock.calls.length === 1)
        throw new GuestError('NETWORK_ERROR', '网络失败');
    });
    const w = panel({ save });
    expect(w.find('form').exists()).toBe(false);
    await w.get('.moment-add').trigger('click');
    await w.get('textarea').setValue(' 临时帮朋友处理问题 ');
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(w.get('textarea').element.value).toContain('临时帮朋友处理问题');
    const sent = save.mock.calls[0]?.[0];
    expect(sent).toMatchObject({
      date,
      content: '临时帮朋友处理问题',
      time: null,
      entryId: null,
    });
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(save.mock.calls[1]?.[0]).toEqual(sent);
    expect(w.find('form').exists()).toBe(false);
  });
  it('shows only this date, orders known times before unknown times, and collapses longer lists', async () => {
    const w = panel({
      moments: [
        { ...moment, id: 'other-day', date: '2026-12-13' },
        { ...moment, id: 'untimed', content: '未标时刻', time: null },
        ...['21:30', '10:00', '19:00', '12:00'].map((time, i) => ({
          ...moment,
          id: 'm' + i,
          time,
          content: time,
        })),
      ],
    });
    expect(w.findAll('.moment-row')).toHaveLength(3);
    expect(w.get('.moments-count').text()).toBe('5');
    expect(w.findAll('.moment-body > p').map((p) => p.text())).toEqual([
      '10:00',
      '12:00',
      '19:00',
    ]);
    await w.get('.moment-expand').trigger('click');
    expect(w.findAll('.moment-row')).toHaveLength(5);
    expect(w.findAll('.moment-body > p').at(-1)?.text()).toBe('未标时刻');
    expect(w.text()).not.toContain('2026-12-13');
  });
  it('retains the frozen edit version, date and content when a background refresh introduces a conflict', async () => {
    const save = vi.fn<Save>(async () => {
      throw new GuestError('VERSION_CONFLICT', '版本冲突');
    });
    const w = panel({ moments: [moment], save });
    await w.get('[aria-label="编辑片段"]').trigger('click');
    await w.get('textarea').setValue('我的未提交修改');
    await w.setProps({
      date: '2026-12-15',
      moments: [{ ...moment, content: '其他设备修改', version: 2 }],
    });
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      expectedVersion: 1,
      date,
      content: '我的未提交修改',
    });
    expect(w.get('textarea').element.value).toBe('我的未提交修改');
    expect(w.get('[role=alert]').text()).toContain('版本冲突');
  });
  it('keeps delete separate, confirms before removal, and preserves the version selected for deletion', async () => {
    const remove = vi.fn(async () => {});
    const w = panel({ moments: [moment], remove });
    await w.get('[aria-label="删除片段"]').trigger('click');
    expect(remove).not.toHaveBeenCalled();
    expect(w.get('.moment-delete-confirm').text()).toContain('删除后无法恢复');
    await w.get('.moment-danger').trigger('click');
    await flushPromises();
    expect(remove).toHaveBeenCalledWith(moment);
    expect(w.find('.moment-delete-confirm').exists()).toBe(false);
  });
  it('supports optional relations without turning a moment into a project or focus marker', async () => {
    const save = vi.fn<Save>(async () => {});
    const w = panel({ moments: [{ ...moment, entryId: entry.id }], save });
    await w.get('.moment-link').trigger('click');
    expect(w.emitted('view')).toEqual([[entry]]);
    await w.get('.moment-add').trigger('click');
    await w.get('textarea').setValue('游戏突然更新');
    await w.get('select').setValue(entry.id);
    await w.get('input[type=time]').setValue('21:30');
    await w.get('form').trigger('submit');
    await flushPromises();
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      entryId: entry.id,
      time: '21:30',
    });
    expect(w.find('.focus-toggle').exists()).toBe(false);
  });
  it('renders content as text and disables editing in read-only mode', () => {
    const w = panel({
      moments: [{ ...moment, content: '<img src=x onerror=alert(1)>' }],
      readonly: true,
    });
    expect(w.find('.moment-add').exists()).toBe(false);
    expect(w.find('.moment-actions').exists()).toBe(false);
    expect(w.find('img').exists()).toBe(false);
    expect(w.text()).toContain('<img');
  });
});

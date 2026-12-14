import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createGuestPackage,
  guestSnapshot,
  isDefaultGuestEmpty,
  mutateGuest,
  readGuestPackage,
  snapshotDtoSchema,
  importReceiptIndex,
} from '../src/index.js';
import {
  applyFilePlan,
  createLocalFilePlan,
  exportJson,
  guestFileCommit,
  parseImportFile,
} from '../src/files.js';
const now = '2026-12-14T04:00:00.000Z';
const input = () => ({
  id: randomUUID(),
  date: '2026-12-14',
  content: '朋友临时约饭',
  time: '19:00',
  entryId: null,
});
function fixture() {
  let data = createGuestPackage(randomUUID, now);
  const id = randomUUID();
  data = mutateGuest(
    data,
    {
      kind: 'create',
      input: {
        id,
        title: '阅读',
        startDate: '2026-12-01',
        endDate: null,
        categoryId: data.categories[0]?.id,
      },
    },
    now,
  );
  return { data, id };
}

describe('daily moments in complete business data', () => {
  it('reads legacy packages without moments and keeps new moments out of entry counts', () => {
    const old = createGuestPackage(randomUUID, now);
    expect(readGuestPackage(old).moments).toBeUndefined();
    const data = mutateGuest(
      old,
      { kind: 'createMoment', input: input() },
      now,
    );
    expect(isDefaultGuestEmpty(data)).toBe(false);
    const snapshot = snapshotDtoSchema.parse(guestSnapshot(data, '2026-12-14'));
    expect(snapshot.entries).toHaveLength(0);
    expect(snapshot.moments).toHaveLength(1);
    expect(snapshot.focusDays).toHaveLength(0);
    expect(old.moments).toBeUndefined();
  });
  it('uses stable IDs for retries and versions for edits and deletion', () => {
    const old = createGuestPackage(randomUUID, now),
      moment = input();
    const one = mutateGuest(old, { kind: 'createMoment', input: moment }, now);
    expect(mutateGuest(one, { kind: 'createMoment', input: moment }, now)).toBe(
      one,
    );
    expect(() =>
      mutateGuest(
        one,
        { kind: 'createMoment', input: { ...moment, content: '不同内容' } },
        now,
      ),
    ).toThrow();
    const two = mutateGuest(
      one,
      {
        kind: 'updateMoment',
        id: moment.id,
        input: { expectedVersion: 1, content: '约饭后散步', time: null },
      },
      now,
    );
    expect(two.moments?.[0]).toMatchObject({
      content: '约饭后散步',
      time: null,
      version: 2,
    });
    expect(one.moments?.[0]?.content).toBe('朋友临时约饭');
    expect(() =>
      mutateGuest(
        two,
        {
          kind: 'updateMoment',
          id: moment.id,
          input: { expectedVersion: 1, content: '覆盖' },
        },
        now,
      ),
    ).toThrow();
    expect(() =>
      mutateGuest(
        two,
        { kind: 'deleteMoment', id: moment.id, expectedVersion: 1 },
        now,
      ),
    ).toThrow();
    expect(
      mutateGuest(
        two,
        { kind: 'deleteMoment', id: moment.id, expectedVersion: 2 },
        now,
      ).moments,
    ).toEqual([]);
  });
  it.each([
    { content: ' ' },
    { content: '字'.repeat(501) },
    { time: '24:01' },
    { date: '2026-02-29' },
    { entryId: randomUUID() },
  ])('rejects invalid input or missing relations: %j', (patch) => {
    expect(() =>
      mutateGuest(
        createGuestPackage(randomUUID, now),
        { kind: 'createMoment', input: { ...input(), ...patch } },
        now,
      ),
    ).toThrow();
  });
  it('keeps moments when a related entry is trashed and detaches them when it is purged', () => {
    const f = fixture(),
      moment = { ...input(), entryId: f.id };
    const one = mutateGuest(
      f.data,
      { kind: 'createMoment', input: moment },
      now,
    );
    const trashed = mutateGuest(
      one,
      { kind: 'remove', id: f.id, expectedVersion: 1 },
      now,
    );
    expect(trashed.moments?.[0]?.entryId).toBe(f.id);
    const purged = mutateGuest(
      trashed,
      {
        kind: 'purge',
        input: { expectedDataVersion: String(trashed.packageRevision) },
      },
      now,
    );
    expect(purged.moments?.[0]).toMatchObject({
      content: moment.content,
      entryId: null,
      version: 2,
    });
    expect(() =>
      readGuestPackage({ ...purged, moments: [moment, moment] }),
    ).toThrow();
  });
  it('round trips JSON backups, remaps entry links, and deduplicates even after an imported moment is deleted', () => {
    const f = fixture(),
      moment = { ...input(), entryId: f.id };
    const source = mutateGuest(
      f.data,
      { kind: 'createMoment', input: moment },
      now,
    );
    const text = exportJson(source, now);
    expect(JSON.parse(text).moments).toHaveLength(1);
    const normalized = parseImportFile(text, 'json', now);
    const target = createGuestPackage(randomUUID, now);
    const plan = createLocalFilePlan(
      normalized,
      target,
      String(target.packageRevision),
      randomUUID,
      now,
      new Map(),
    );
    expect(plan.momentRows).toHaveLength(1);
    const applied = applyFilePlan(target, plan, now),
      saved = guestFileCommit(target, plan, now);
    expect(saved.moments?.[0]?.entryId).toBe(saved.entries[0]?.id);
    expect(applied.momentsCreated).toBe(1);
    expect(saved.packageRevision).toBe(target.packageRevision + 1);
    const receipt = {
      dataVersion: '2',
      created: applied.created,
      skipped: applied.skipped,
      mappings: applied.mappings,
      momentMappings: applied.momentMappings,
      categoryMappings: applied.categoryMappings,
      committedAt: now,
    };
    const gone = { ...saved, moments: [] };
    const again = createLocalFilePlan(
      normalized,
      gone,
      String(gone.packageRevision),
      randomUUID,
      now,
      importReceiptIndex([receipt]),
    );
    expect(again.momentRows?.[0]?.action).toBe('skip');
    expect(applyFilePlan(gone, again, now).cloud.moments).toHaveLength(0);
  });
  it('imports a moments-only backup and preserves a fragment when its related source entry is skipped', () => {
    const target = createGuestPackage(randomUUID, now);
    const source = mutateGuest(
      target,
      { kind: 'createMoment', input: input() },
      now,
    );
    const normalized = parseImportFile(exportJson(source, now), 'json', now);
    const plan = createLocalFilePlan(
      normalized,
      target,
      '1',
      randomUUID,
      now,
      new Map(),
    );
    expect(plan.rows).toHaveLength(0);
    expect(plan.canCommit).toBe(true);
    expect(guestFileCommit(target, plan, now).moments).toHaveLength(1);
    const f = fixture();
    const withLink = mutateGuest(
      f.data,
      { kind: 'createMoment', input: { ...input(), entryId: f.id } },
      now,
    );
    const linkedPlan = createLocalFilePlan(
      parseImportFile(exportJson(withLink, now), 'json', now),
      target,
      '1',
      randomUUID,
      now,
      new Map(),
    );
    for (const row of linkedPlan.rows) row.action = 'skip';
    expect(
      applyFilePlan(target, linkedPlan, now).cloud.moments?.[0]?.entryId,
    ).toBeNull();
  });
});

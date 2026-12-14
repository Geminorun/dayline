import { msg } from '@dayline/locales';
import { Inject, Injectable } from '@nestjs/common';
import { businessToday, nextCategoryColor } from '@dayline/core';
import type {
  CreateCategoryInput,
  CreateMomentInput,
  PatchMomentInput,
  ReorderCategoriesInput,
  PatchCategoryInput,
  DeleteCategoryInput,
  DeleteCategoryResult,
  CreateEntryInput,
  PatchEntryInput,
  SetFocusInput,
  PurgeTrashInput,
  FocusDayDto,
  EntryDto,
} from '@dayline/contracts';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { Entry } from '../generated/prisma/client.js';
import type { Actor } from '../common/request-context.js';
import { AppError } from '../common/app-error.js';
import { Clock } from './clock.js';
import { categoryOrder, nextCategoryPosition } from './category-order.js';
import {
  calendarDate,
  momentDto,
  databaseDate,
  categoryDto,
  entryDto,
  focusDto,
} from './record-dto.js';
type Transaction = Prisma.TransactionClient;
const notFound = () =>
  new AppError(404, 'RESOURCE_NOT_FOUND', msg('errors.recordDoesNotExist'));
function checkVersion(expectedVersion: number, currentVersion: number) {
  if (expectedVersion !== currentVersion)
    throw new AppError(
      409,
      'VERSION_CONFLICT',
      msg('errors.theRecordHasBeenUpdatedPleaseCheck'),
      { expectedVersion, currentVersion },
    );
}
@Injectable()
export class RecordsService {
  constructor(
    @Inject(PrismaService) private readonly database: PrismaService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}
  private async readyUser(tx: Transaction, userId: string) {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user)
      throw new AppError(
        401,
        'SESSION_REVOKED',
        msg('errors.theLoginStatusHasExpired'),
      );
    if (!user.initializedAt)
      throw new AppError(
        503,
        'ACCOUNT_NOT_INITIALIZED',
        msg('errors.theAccountBusinessDataHasNotBeen'),
      );
    return user;
  }
  private async write<T>(
    actor: Actor,
    action: (tx: Transaction) => Promise<{ data: T; changed: boolean }>,
  ) {
    try {
      return await this.database.transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.userId}::uuid FOR UPDATE`;
        const user = await this.readyUser(tx, actor.userId);
        if (
          !user ||
          user.status === 'merged' ||
          user.authEpoch !== actor.authEpoch
        )
          throw new AppError(
            401,
            'SESSION_REVOKED',
            msg('errors.theLoginStatusHasExpired'),
          );
        if (user.status !== 'active')
          throw new AppError(
            403,
            'ACCOUNT_PENDING_DELETION',
            msg('errors.accountDeletionIsPending'),
          );
        const result = await action(tx);
        const version = result.changed
          ? (
              await tx.user.update({
                where: { id: user.id },
                data: { dataVersion: { increment: 1 } },
              })
            ).dataVersion
          : user.dataVersion;
        return { data: result.data, dataVersion: version.toString() };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new AppError(
          409,
          'IDEMPOTENCY_KEY_REUSED',
          msg('errors.categoryNameOrRecordIdIsAlready'),
        );
      throw error;
    }
  }
  private async category(tx: Transaction, userId: string, id: string) {
    const category = await tx.category.findFirst({ where: { id, userId } });
    if (!category) throw notFound();
    return category;
  }
  private async entry(
    tx: Transaction,
    userId: string,
    id: string,
    active = false,
  ) {
    const entry = await tx.entry.findFirst({ where: { id, userId } });
    if (!entry) throw notFound();
    if (active && entry.deletedAt)
      throw new AppError(409, 'ENTRY_DELETED', msg('errors.entryIsInTrash'));
    return entry;
  }
  private async entryResult(tx: Transaction, entry: Entry) {
    const focusDays = await tx.entryFocusDay.findMany({
      where: { entryId: entry.id },
      orderBy: { date: 'asc' },
    });
    return { entry: entryDto(entry), focusDays: focusDays.map(focusDto) };
  }
  categories(userId: string) {
    return this.database.transaction(
      async (tx) => {
        await this.readyUser(tx, userId);
        const values = await tx.category.findMany({
          where: { userId },
          orderBy: categoryOrder,
        });
        return values.map(categoryDto);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  createCategory(actor: Actor, input: CreateCategoryInput) {
    return this.write(actor, async (tx) => {
      const existing = await tx.category.findUnique({
        where: { id: input.id },
      });
      if (existing) {
        if (existing.userId !== actor.userId)
          throw new AppError(
            409,
            'IDEMPOTENCY_KEY_REUSED',
            msg('errors.recordIdNotAvailable'),
          );
        if (existing.name !== input.name || existing.color !== input.color)
          throw new AppError(
            409,
            'IDEMPOTENCY_KEY_REUSED',
            msg('errors.differentContentHasBeenSavedForThis'),
          );
        return {
          data: { category: categoryDto(existing), alreadyExists: true },
          changed: false,
        };
      }
      if ((await tx.category.count({ where: { userId: actor.userId } })) >= 20)
        throw new AppError(
          422,
          'CATEGORY_LIMIT_EXCEEDED',
          msg('errors.keepUpTo20Categories'),
        );
      if (
        await tx.category.findUnique({
          where: { userId_name: { userId: actor.userId, name: input.name } },
        })
      )
        throw new AppError(
          409,
          'CATEGORY_NAME_EXISTS',
          msg('errors.categoryNameAlreadyExists'),
        );
      const category = await tx.category.create({
        data: {
          ...input,
          userId: actor.userId,
          sortOrder: await nextCategoryPosition(tx, actor.userId),
        },
      });
      return {
        data: { category: categoryDto(category), alreadyExists: false },
        changed: true,
      };
    });
  }
  patchCategory(actor: Actor, id: string, input: PatchCategoryInput) {
    return this.write(actor, async (tx) => {
      const category = await this.category(tx, actor.userId, id);
      checkVersion(input.expectedVersion, category.version);
      if (
        input.name !== undefined &&
        input.name !== category.name &&
        (await tx.category.findUnique({
          where: { userId_name: { userId: actor.userId, name: input.name } },
        }))
      )
        throw new AppError(
          409,
          'CATEGORY_NAME_EXISTS',
          msg('errors.categoryNameAlreadyExists'),
        );
      const changed =
        (input.name !== undefined && input.name !== category.name) ||
        (input.color !== undefined && input.color !== category.color);
      const updated = changed
        ? await tx.category.update({
            where: { id },
            data: {
              ...(input.name === undefined ? {} : { name: input.name }),
              ...(input.color === undefined ? {} : { color: input.color }),
              version: { increment: 1 },
            },
          })
        : category;
      return { data: { category: categoryDto(updated) }, changed };
    });
  }
  reorderCategories(actor: Actor, input: ReorderCategoriesInput) {
    return this.write(actor, async (tx) => {
      const user = await this.readyUser(tx, actor.userId);
      if (user.dataVersion.toString() !== input.expectedDataVersion)
        throw new AppError(
          409,
          'DATA_VERSION_CONFLICT',
          msg('errors.theCategoryHasChangedPleaseRefreshAnd'),
        );
      const current = await tx.category.findMany({
        where: { userId: actor.userId },
        orderBy: categoryOrder,
      });
      const byId = new Map(current.map((c) => [c.id, c]));
      if (
        input.categoryIds.length !== current.length ||
        input.categoryIds.some((id) => !byId.has(id))
      )
        throw new AppError(
          422,
          'VALIDATION_ERROR',
          msg('errors.pleaseSubmitAllCategoriesOfTheCurrent'),
        );
      const changed = input.categoryIds.some(
        (id, index) => current[index]?.id !== id,
      );
      if (changed)
        for (const [index, id] of input.categoryIds.entries()) {
          const category = byId.get(id);
          if (!category) throw notFound();
          // Position is presentation metadata. Keep independent content versions stable.
          await tx.category.update({
            where: { id },
            data: { sortOrder: index, updatedAt: category.updatedAt },
          });
        }
      return {
        data: {
          categories: input.categoryIds.map((id) => {
            const category = byId.get(id);
            if (!category) throw notFound();
            return categoryDto(category);
          }),
        },
        changed,
      };
    });
  }
  deleteCategory(actor: Actor, id: string, input: DeleteCategoryInput) {
    return this.write<DeleteCategoryResult>(actor, async (tx) => {
      const source = await this.category(tx, actor.userId, id);
      if ((await tx.category.count({ where: { userId: actor.userId } })) <= 1)
        throw new AppError(
          409,
          'LAST_CATEGORY',
          msg('errors.keepAtLeastOneCategory'),
        );
      if ('mode' in input) {
        const currentUser = await this.readyUser(tx, actor.userId);
        if (input.expectedDataVersion !== currentUser.dataVersion.toString())
          throw new AppError(
            409,
            'DATA_VERSION_CONFLICT',
            msg('errors.theRecordHasChangedPleaseReconfirmThe'),
          );
        checkVersion(input.expectedVersion, source.version);
        const entries = await tx.entry.findMany({
          where: { userId: actor.userId, categoryId: id },
          select: { id: true, deletedAt: true },
        });
        const now = this.clock.now();
        let target = await tx.category.findFirst({
          where: { userId: actor.userId, name: '其他', NOT: { id } },
        });
        if (entries.length && !target) {
          if (
            await tx.category.findUnique({
              where: { id: input.fallbackCategoryId },
            })
          )
            throw new AppError(
              409,
              'IDEMPOTENCY_KEY_REUSED',
              msg('errors.alternateCategoryIdentifierIsAlreadyInUse'),
            );
          const categories = await tx.category.findMany({
            where: { userId: actor.userId },
          });
          if (source.name === '其他') {
            // Free the name within this transaction before redirecting foreign keys.
            const names = new Set(categories.map((c) => c.name));
            let suffix = 1;
            while (names.has(`归档分类${suffix}`)) suffix++;
            await tx.category.update({
              where: { id },
              data: { name: `归档分类${suffix}` },
            });
          }
          target = await tx.category.create({
            data: {
              id: input.fallbackCategoryId,
              userId: actor.userId,
              name: '其他',
              seedKey: null,
              color: nextCategoryColor(
                categories.filter((c) => c.id !== id).map((c) => c.color),
              ),
              sortOrder: await nextCategoryPosition(tx, actor.userId),
            },
          });
        }
        if (target) {
          // Existing trash keeps its original continuous deadline.
          await tx.entry.updateMany({
            where: {
              userId: actor.userId,
              categoryId: id,
              deletedAt: { not: null },
            },
            data: { categoryId: target.id, version: { increment: 1 } },
          });
          await tx.entry.updateMany({
            where: { userId: actor.userId, categoryId: id, deletedAt: null },
            data: {
              categoryId: target.id,
              deletedAt: now,
              purgeAfter: new Date(now.getTime() + 30 * 86400000),
              version: { increment: 1 },
            },
          });
        }
        await tx.category.delete({ where: { id } });
        return {
          data: {
            success: true as const,
            transferredCount: entries.length,
            trashedCount: entries.filter((e) => !e.deletedAt).length,
          },
          changed: true,
        };
      }
      const target = await this.category(
        tx,
        actor.userId,
        input.transferToCategoryId,
      );
      checkVersion(input.expectedVersion, source.version);
      checkVersion(input.expectedTargetVersion, target.version);
      if (source.id === target.id)
        throw new AppError(
          422,
          'VALIDATION_ERROR',
          msg('errors.pleaseSelectAnotherCategory'),
        );
      const moved = await tx.entry.updateMany({
        where: { userId: actor.userId, categoryId: id },
        data: { categoryId: target.id, version: { increment: 1 } },
      });
      await tx.category.delete({ where: { id } });
      return {
        data: { success: true as const, transferredCount: moved.count },
        changed: true,
      };
    });
  }
  createEntry(actor: Actor, input: CreateEntryInput) {
    return this.write(actor, async (tx) => {
      const existing = await tx.entry.findUnique({ where: { id: input.id } });
      if (existing) {
        if (existing.userId !== actor.userId)
          throw new AppError(
            409,
            'IDEMPOTENCY_KEY_REUSED',
            msg('errors.recordIdNotAvailable'),
          );
        if (existing.deletedAt)
          throw new AppError(
            409,
            'ENTRY_DELETED',
            msg('errors.theEntryHasBeenInTrashPlease'),
          );
        const current = entryDto(existing);
        if (
          current.title !== input.title ||
          current.categoryId !== input.categoryId ||
          current.startDate !== input.startDate ||
          current.endDate !== input.endDate
        )
          throw new AppError(
            409,
            'IDEMPOTENCY_KEY_REUSED',
            msg('errors.differentContentHasBeenSavedForThis'),
          );
        return {
          data: {
            ...(await this.entryResult(tx, existing)),
            alreadyExists: true,
          },
          changed: false,
        };
      }
      await this.category(tx, actor.userId, input.categoryId);
      this.validateRange(input.startDate, input.endDate);
      const entry = await tx.entry.create({
        data: {
          ...input,
          userId: actor.userId,
          startDate: databaseDate(input.startDate),
          endDate: input.endDate ? databaseDate(input.endDate) : null,
        },
      });
      return {
        data: { ...(await this.entryResult(tx, entry)), alreadyExists: false },
        changed: true,
      };
    });
  }
  private validateRange(start: string, end: string | null) {
    if (end !== null && end < start)
      throw new AppError(
        422,
        'VALIDATION_ERROR',
        msg('errors.endDateCannotBeEarlierThanStart'),
      );
  }
  readEntry(userId: string, id: string) {
    return this.database.transaction(
      async (tx) => {
        await this.readyUser(tx, userId);
        return this.entryResult(tx, await this.entry(tx, userId, id));
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  patchEntry(actor: Actor, id: string, input: PatchEntryInput) {
    return this.write(actor, async (tx) => {
      const current = await this.entry(tx, actor.userId, id, true);
      checkVersion(input.expectedVersion, current.version);
      if (input.categoryId !== undefined)
        await this.category(tx, actor.userId, input.categoryId);
      const start = input.startDate ?? calendarDate(current.startDate);
      const end =
        input.endDate === undefined
          ? current.endDate
            ? calendarDate(current.endDate)
            : null
          : input.endDate;
      this.validateRange(start, end);
      const affected = await tx.entryFocusDay.findMany({
        where: {
          entryId: id,
          focused: true,
          OR: [
            { date: { lt: databaseDate(start) } },
            ...(end ? [{ date: { gt: databaseDate(end) } }] : []),
          ],
        },
        orderBy: { date: 'asc' },
      });
      const list = affected.map((value) => ({
        date: calendarDate(value.date),
        version: value.version,
      }));
      if (list.length || input.focusRemovalAcknowledgement !== undefined) {
        const acknowledgement = input.focusRemovalAcknowledgement;
        const exact =
          acknowledgement &&
          acknowledgement.length === list.length &&
          [...acknowledgement]
            .sort((a, b) => a.date.localeCompare(b.date))
            .every(
              (value, index) =>
                value.date === list[index]?.date &&
                value.version === list[index]?.version,
            );
        if (!exact)
          throw new AppError(
            409,
            'FOCUS_REMOVAL_CONFIRMATION_REQUIRED',
            msg('errors.dateRangeChangesWillRemoveEmphasisPlease'),
            { currentVersion: current.version, affectedFocusDays: list },
          );
      }
      const changed =
        (input.title !== undefined && input.title !== current.title) ||
        (input.categoryId !== undefined &&
          input.categoryId !== current.categoryId) ||
        start !== calendarDate(current.startDate) ||
        end !== (current.endDate ? calendarDate(current.endDate) : null);
      if (!changed)
        return { data: await this.entryResult(tx, current), changed: false };
      if (affected.length)
        await tx.entryFocusDay.updateMany({
          where: {
            entryId: id,
            date: { in: affected.map((value) => value.date) },
          },
          data: { focused: false, version: { increment: 1 } },
        });
      const updated = await tx.entry.update({
        where: { id },
        data: {
          ...(input.title === undefined ? {} : { title: input.title }),
          ...(input.categoryId === undefined
            ? {}
            : { categoryId: input.categoryId }),
          startDate: databaseDate(start),
          endDate: end ? databaseDate(end) : null,
          version: { increment: 1 },
          ...(affected.length ? { focusVersion: { increment: 1 } } : {}),
        },
      });
      return { data: await this.entryResult(tx, updated), changed: true };
    });
  }
  finish(actor: Actor, id: string, expectedVersion: number) {
    return this.write(actor, async (tx) => {
      const entry = await this.entry(tx, actor.userId, id, true);
      checkVersion(expectedVersion, entry.version);
      const today = businessToday(this.clock.now());
      if (calendarDate(entry.startDate) > today)
        throw new AppError(
          422,
          'VALIDATION_ERROR',
          msg('errors.theFutureEntryHasNotYetStarted'),
        );
      if (entry.endDate && calendarDate(entry.endDate) < today)
        throw new AppError(
          409,
          'ENTRY_ALREADY_ENDED',
          msg('errors.entryHasEndedAtTheHistoricalDate'),
        );
      const changed = !entry.endDate || calendarDate(entry.endDate) !== today;
      const updated = changed
        ? await tx.entry.update({
            where: { id },
            data: { endDate: databaseDate(today), version: { increment: 1 } },
          })
        : entry;
      return { data: await this.entryResult(tx, updated), changed };
    });
  }
  setFocus(actor: Actor, id: string, date: string, input: SetFocusInput) {
    return this.write(actor, async (tx) => {
      const entry = await this.entry(tx, actor.userId, id, true);
      checkVersion(input.expectedEntryVersion, entry.version);
      const current = await tx.entryFocusDay.findUnique({
        where: { entryId_date: { entryId: id, date: databaseDate(date) } },
      });
      if (input.expectedFocusVersion !== (current?.version ?? 0))
        throw new AppError(
          409,
          'FOCUS_VERSION_CONFLICT',
          msg('errors.theFocusOfTheDayHasBeen'),
          {
            entryId: id,
            date,
            expectedVersion: input.expectedFocusVersion,
            currentVersion: current?.version ?? 0,
            current: current
              ? focusDto(current)
              : { entryId: id, date, focused: false, version: 0 },
          },
        );
      if (
        input.focused &&
        (date > businessToday(this.clock.now()) ||
          date < calendarDate(entry.startDate) ||
          (entry.endDate && date > calendarDate(entry.endDate)))
      )
        throw new AppError(
          422,
          'VALIDATION_ERROR',
          msg('errors.theKeyPointMustBeWithinThe'),
        );
      if (input.focused === (current?.focused ?? false))
        return {
          data: {
            focusDay: current
              ? focusDto(current)
              : { entryId: id, date, focused: false, version: 0 },
            focusVersion: entry.focusVersion,
          },
          changed: false,
        };
      const focus = await tx.entryFocusDay.upsert({
        where: { entryId_date: { entryId: id, date: databaseDate(date) } },
        create: {
          entryId: id,
          date: databaseDate(date),
          focused: input.focused,
        },
        update: { focused: input.focused, version: { increment: 1 } },
      });
      const updated = await tx.entry.update({
        where: { id },
        data: { focusVersion: { increment: 1 } },
      });
      return {
        data: { focusDay: focusDto(focus), focusVersion: updated.focusVersion },
        changed: true,
      };
    });
  }
  deleteEntry(actor: Actor, id: string, expectedVersion: number) {
    return this.write(actor, async (tx) => {
      const entry = await this.entry(tx, actor.userId, id, true);
      checkVersion(expectedVersion, entry.version);
      const now = this.clock.now();
      const updated = await tx.entry.update({
        where: { id },
        data: {
          deletedAt: now,
          purgeAfter: new Date(now.getTime() + 30 * 86400000),
          version: { increment: 1 },
        },
      });
      return { data: await this.entryResult(tx, updated), changed: true };
    });
  }
  trash(userId: string) {
    return this.database.transaction(
      async (tx) => {
        await this.readyUser(tx, userId);
        const values = await tx.entry.findMany({
          where: {
            userId,
            deletedAt: { not: null },
            purgeAfter: { gt: this.clock.now() },
          },
          orderBy: [{ deletedAt: 'desc' }, { id: 'asc' }],
        });
        return values.map(entryDto);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  restore(actor: Actor, id: string, expectedVersion: number) {
    return this.write(actor, async (tx) => {
      const entry = await this.entry(tx, actor.userId, id);
      checkVersion(expectedVersion, entry.version);
      if (!entry.deletedAt || !entry.purgeAfter)
        throw new AppError(
          409,
          'ENTRY_NOT_DELETED',
          msg('errors.entryIsNotInTrash'),
        );
      if (this.clock.now() >= entry.purgeAfter)
        throw new AppError(
          410,
          'TRASH_EXPIRED',
          msg('errors.theEntryHasExceededTheRecoveryPeriod'),
        );
      const updated = await tx.entry.update({
        where: { id },
        data: { deletedAt: null, purgeAfter: null, version: { increment: 1 } },
      });
      return { data: await this.entryResult(tx, updated), changed: true };
    });
  }
  purge(actor: Actor, input: PurgeTrashInput) {
    return this.write(actor, async (tx) => {
      let ids: string[];
      if ('expectedDataVersion' in input) {
        const user = await tx.user.findUniqueOrThrow({
          where: { id: actor.userId },
        });
        if (user.dataVersion.toString() !== input.expectedDataVersion)
          throw new AppError(
            409,
            'DATA_VERSION_CONFLICT',
            msg('errors.trashHasChangedPleaseReconfirm'),
            { currentDataVersion: user.dataVersion.toString() },
          );
        ids = (
          await tx.entry.findMany({
            where: { userId: actor.userId, deletedAt: { not: null } },
            select: { id: true },
          })
        ).map((entry) => entry.id);
      } else {
        if (
          new Set(input.entries.map((entry) => entry.id)).size !==
          input.entries.length
        )
          throw new AppError(
            422,
            'VALIDATION_ERROR',
            msg('errors.cleanupTargetCannotBeRepeated'),
          );
        ids = input.entries.map((entry) => entry.id);
        const entries = await tx.entry.findMany({
          where: { userId: actor.userId, id: { in: ids } },
        });
        if (entries.length !== ids.length) throw notFound();
        const currentById = new Map(entries.map((entry) => [entry.id, entry]));
        for (const target of input.entries) {
          const entry = currentById.get(target.id);
          if (!entry) throw notFound();
          checkVersion(target.expectedVersion, entry.version);
          if (!entry.deletedAt)
            throw new AppError(
              409,
              'ENTRY_NOT_DELETED',
              msg('errors.entryIsNotInTrash'),
            );
        }
      }
      await tx.dailyMoment.updateMany({
        where: { userId: actor.userId, entryId: { in: ids } },
        data: {
          entryId: null,
          version: { increment: 1 },
          updatedAt: this.clock.now(),
        },
      });
      await tx.entry.deleteMany({
        where: {
          userId: actor.userId,
          id: { in: ids },
          deletedAt: { not: null },
        },
      });
      return {
        data: { success: true as const, purgedCount: ids.length },
        changed: ids.length > 0,
      };
    });
  }
  createMoment(actor: Actor, input: CreateMomentInput) {
    return this.write(actor, async (tx) => {
      const old = await tx.dailyMoment.findUnique({ where: { id: input.id } });
      if (old) {
        if (
          old.userId !== actor.userId ||
          calendarDate(old.date) !== input.date ||
          old.content !== input.content ||
          old.time !== input.time ||
          old.entryId !== input.entryId
        )
          throw new AppError(
            409,
            'IDEMPOTENCY_KEY_REUSED',
            msg('errors.recordIdNotAvailable'),
          );
        return { data: { moment: momentDto(old) }, changed: false };
      }
      if (input.entryId)
        await this.entry(tx, actor.userId, input.entryId, true);
      if (
        (await tx.dailyMoment.count({ where: { userId: actor.userId } })) >=
        10_000
      )
        throw new AppError(422, 'MOMENT_LIMIT_EXCEEDED', msg('moments.limit'));
      const moment = await tx.dailyMoment.create({
        data: {
          ...input,
          userId: actor.userId,
          date: databaseDate(input.date),
        },
      });
      return { data: { moment: momentDto(moment) }, changed: true };
    });
  }
  patchMoment(actor: Actor, id: string, input: PatchMomentInput) {
    return this.write(actor, async (tx) => {
      const old = await tx.dailyMoment.findFirst({
        where: { id, userId: actor.userId },
      });
      if (!old) throw notFound();
      checkVersion(input.expectedVersion, old.version);
      if (input.entryId && input.entryId !== old.entryId)
        await this.entry(tx, actor.userId, input.entryId, true);
      const fields = {
        ...(input.date === undefined ? {} : { date: databaseDate(input.date) }),
        ...(input.content === undefined ? {} : { content: input.content }),
        ...(input.time === undefined ? {} : { time: input.time }),
        ...(input.entryId === undefined ? {} : { entryId: input.entryId }),
      };
      const changed =
        (input.date !== undefined && input.date !== calendarDate(old.date)) ||
        (input.content !== undefined && input.content !== old.content) ||
        (input.time !== undefined && input.time !== old.time) ||
        (input.entryId !== undefined && input.entryId !== old.entryId);
      const moment = changed
        ? await tx.dailyMoment.update({
            where: { id },
            data: { ...fields, version: { increment: 1 } },
          })
        : old;
      return { data: { moment: momentDto(moment) }, changed };
    });
  }
  deleteMoment(actor: Actor, id: string, expectedVersion: number) {
    return this.write(actor, async (tx) => {
      const old = await tx.dailyMoment.findFirst({
        where: { id, userId: actor.userId },
      });
      if (!old) throw notFound();
      checkVersion(expectedVersion, old.version);
      await tx.dailyMoment.delete({ where: { id } });
      return {
        data: { success: true as const, deletedMomentId: id },
        changed: true,
      };
    });
  }
  snapshot(actor: Actor, ifNoneMatch?: string) {
    return this.database.transaction(
      async (tx) => {
        const user = await this.readyUser(tx, actor.userId);
        if (
          !user ||
          user.status === 'merged' ||
          user.authEpoch !== actor.authEpoch
        )
          throw new AppError(
            401,
            'SESSION_REVOKED',
            msg('errors.theLoginStatusHasExpired'),
          );
        const today = businessToday(this.clock.now());
        const etag = `"dayline-1-${user.id}-${user.dataVersion}-${today}"`;
        if (
          ifNoneMatch
            ?.split(',')
            .map((value) => value.trim().replace(/^W\//, ''))
            .includes(etag)
        )
          return { etag, data: null };
        const categories = await tx.category.findMany({
          where: { userId: actor.userId },
          orderBy: categoryOrder,
        });
        const moments = await tx.dailyMoment.findMany({
          where: { userId: actor.userId },
          orderBy: [{ date: 'asc' }, { id: 'asc' }],
        });
        const entries = await tx.$queryRaw<
          { active: EntryDto[]; trash: EntryDto[] }[]
        >`WITH public_entries AS (SELECT start_date, id, deleted_at, json_build_object('id',id,'categoryId',category_id,'title',title,'startDate',to_char(start_date,'YYYY-MM-DD'),'endDate',to_char(end_date,'YYYY-MM-DD'),'version',version,'focusVersion',focus_version,'deletedAt',to_char(deleted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'purgeAfter',to_char(purge_after AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'createdAt',to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'updatedAt',to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS dto FROM entries WHERE user_id=${actor.userId}::uuid) SELECT COALESCE(json_agg(dto ORDER BY start_date,id) FILTER(WHERE deleted_at IS NULL),'[]'::json) AS active, COALESCE(json_agg(dto ORDER BY start_date,id) FILTER(WHERE deleted_at IS NOT NULL),'[]'::json) AS trash FROM public_entries`;
        // Aggregate only public focus fields in PG. Large snapshots avoid materializing
        // thousands of Prisma Date/updatedAt records before producing the same DTO.
        const focus = await tx.$queryRaw<
          { days: FocusDayDto[] }[]
        >`SELECT COALESCE(json_agg(json_build_object('entryId', f.entry_id, 'date', to_char(f.date, 'YYYY-MM-DD'), 'focused', f.focused, 'version', f.version) ORDER BY f.entry_id, f.date), '[]'::json) AS days FROM entry_focus_days f JOIN entries e ON e.id=f.entry_id WHERE e.user_id=${actor.userId}::uuid`;
        return {
          etag,
          data: {
            schemaVersion: 1 as const,
            userId: actor.userId,
            dataVersion: user.dataVersion.toString(),
            timeZone: 'Asia/Shanghai' as const,
            businessToday: today,
            complete: true as const,
            categories: categories.map(categoryDto),
            moments: moments.map(momentDto),
            entries: entries[0]?.active ?? [],
            trashEntries: entries[0]?.trash ?? [],
            focusDays: focus[0]?.days ?? [],
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}

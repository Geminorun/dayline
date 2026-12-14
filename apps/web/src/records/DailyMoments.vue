<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  useId,
} from 'vue';
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router';
import { createMomentSchema, patchMomentSchema } from '@dayline/contracts';
import type {
  CreateMomentInput,
  EntryDto,
  MomentDto,
  PatchMomentInput,
} from '@dayline/contracts';
import { selectDailyMoments } from '@dayline/core';
import { msg } from '@dayline/locales';
import { messageRef, tr } from '../i18n';
import { errorMessage } from './record-service';
import IconButton from '../components/IconButton.vue';
import PlannerIcon from '../components/PlannerIcon.vue';

const props = defineProps<{
  date: string;
  moments: MomentDto[];
  entries: EntryDto[];
  busy: boolean;
  readonly: boolean;
  save: (
    input: CreateMomentInput | PatchMomentInput,
    entry: MomentDto | null,
  ) => Promise<unknown>;
  remove: (moment: MomentDto) => Promise<unknown>;
}>();
const entrySelectId = useId();
const emit = defineEmits<{ view: [entry: EntryDto] }>();
const list = computed(() => selectDailyMoments(props.moments, props.date));
const expanded = ref(false);
const page = ref(0);
watch(
  () => props.date,
  () => {
    expanded.value = false;
    page.value = 0;
    pendingDelete.value = null;
  },
);
watch(
  () => list.value.length,
  (count) => {
    page.value = Math.min(page.value, Math.max(0, Math.ceil(count / 50) - 1));
  },
);
const visible = computed(() =>
  expanded.value
    ? list.value.slice(page.value * 50, (page.value + 1) * 50)
    : list.value.slice(0, 3),
);
const draft = ref<CreateMomentInput | null>(null);
const editing = ref<MomentDto | null>(null);
const baseline = ref('');
const query = ref('');
const details = ref(false);
const field = ref<HTMLTextAreaElement | null>(null);
const pendingDelete = ref<MomentDto | null>(null);
const error = messageRef();
const dirty = computed(
  () => !!draft.value && JSON.stringify(draft.value) !== baseline.value,
);
const entryIndex = computed(
  () => new Map(props.entries.map((entry) => [entry.id, entry])),
);
const options = computed(() => {
  const matching = props.entries
    .filter(
      (entry) =>
        !entry.deletedAt &&
        entry.title
          .toLocaleLowerCase()
          .includes(query.value.trim().toLocaleLowerCase()),
    )
    .slice(0, 50);
  const current = draft.value?.entryId
    ? entryIndex.value.get(draft.value.entryId)
    : null;
  return current && !matching.some((entry) => entry.id === current.id)
    ? [current, ...matching]
    : matching;
});
function toggleDetails(event: Event) {
  if (event.target instanceof HTMLDetailsElement)
    details.value = event.target.open;
}
function viewRelated(moment: MomentDto) {
  const entry = moment.entryId ? entryIndex.value.get(moment.entryId) : null;
  if (entry && !entry.deletedAt) emit('view', entry);
}
function canLeave() {
  return !props.busy && (!dirty.value || window.confirm(tr('moments.discard')));
}
function leave() {
  if (!canLeave()) return false;
  draft.value = null;
  editing.value = null;
  return true;
}
onBeforeRouteLeave(leave);
onBeforeRouteUpdate(
  (to, from) =>
    (to.path === from.path && to.query.date === from.query.date) || leave(),
);
function beforeUnload(event: BeforeUnloadEvent) {
  if (dirty.value) {
    event.preventDefault();
    event.returnValue = '';
  }
}
onMounted(() => window.addEventListener('beforeunload', beforeUnload));
onBeforeUnmount(() => window.removeEventListener('beforeunload', beforeUnload));
async function start(moment: MomentDto | null = null) {
  if (props.busy || props.readonly || !canLeave()) return;
  editing.value = moment ? { ...moment } : null;
  draft.value = moment
    ? {
        id: moment.id,
        date: moment.date,
        time: moment.time,
        content: moment.content,
        entryId: moment.entryId,
      }
    : {
        id: crypto.randomUUID(),
        date: props.date,
        content: '',
        time: null,
        entryId: null,
      };
  baseline.value = JSON.stringify(draft.value);
  query.value = '';
  details.value = !!moment?.time || !!moment?.entryId;
  error.value = '';
  await nextTick();
  field.value?.focus();
}
function cancel() {
  if (!canLeave()) return;
  draft.value = null;
  editing.value = null;
  error.value = '';
}
async function submitMoment() {
  if (!draft.value || props.busy || props.readonly) return;
  const input = editing.value
    ? {
        expectedVersion: editing.value.version,
        date: draft.value.date,
        content: draft.value.content,
        time: draft.value.time || null,
        entryId: draft.value.entryId || null,
      }
    : {
        ...draft.value,
        time: draft.value.time || null,
        entryId: draft.value.entryId || null,
      };
  const parsed = editing.value
    ? patchMomentSchema.safeParse(input)
    : createMomentSchema.safeParse(input);
  if (!parsed.success) {
    error.value = msg('moments.invalid');
    return;
  }
  try {
    await props.save(parsed.data, editing.value);
    draft.value = null;
    editing.value = null;
    error.value = '';
  } catch (cause) {
    error.value = errorMessage(cause);
  }
}
async function confirmRemoval() {
  if (!pendingDelete.value || props.busy || props.readonly) return;
  try {
    await props.remove(pendingDelete.value);
    pendingDelete.value = null;
    error.value = '';
  } catch (cause) {
    error.value = errorMessage(cause);
  }
}
</script>

<template>
  <section class="daily-moments" :aria-label="tr('moments.title')">
    <header class="moments-header">
      <h2>
        {{ tr('moments.title') }}
        <span v-if="list.length" class="moments-count">{{ list.length }}</span>
      </h2>
      <button
        v-if="!readonly && !draft"
        type="button"
        class="moment-add"
        :disabled="busy"
        @click="start()"
      >
        <PlannerIcon name="plus" />{{ tr('moments.add') }}
      </button>
    </header>
    <form v-if="draft" class="moment-form" @submit.prevent="submitMoment">
      <textarea
        ref="field"
        v-model="draft.content"
        :aria-label="tr('moments.content')"
        :placeholder="tr('moments.placeholder')"
        maxlength="500"
        rows="2"
        :disabled="busy"
        required
      ></textarea>
      <details :open="details || draft.date !== date" @toggle="toggleDetails">
        <summary>{{ tr('moments.options') }}</summary>
        <div class="moment-options">
          <label
            >{{ tr('moments.date')
            }}<input
              v-model="draft.date"
              type="date"
              min="0001-01-01"
              max="9999-12-31"
              :disabled="busy"
              required
          /></label>
          <label
            >{{ tr('moments.time')
            }}<input v-model="draft.time" type="time" :disabled="busy"
          /></label>
          <div class="moment-entry-choice">
            <label :for="entrySelectId">{{ tr('moments.entry') }}</label>
            <input
              v-model="query"
              type="search"
              :placeholder="tr('moments.search')"
              :aria-label="tr('moments.search')"
              :disabled="busy"
            />
            <select
              :id="entrySelectId"
              v-model="draft.entryId"
              :disabled="busy"
            >
              <option :value="null">{{ tr('moments.noEntry') }}</option>
              <option
                v-for="entry in options"
                :key="entry.id"
                :value="entry.id"
              >
                {{ entry.title }}
              </option>
            </select>
          </div>
        </div>
      </details>
      <div class="moment-form-actions">
        <span>{{ tr('moments.savedFor', { date: draft.date }) }}</span
        ><button
          type="button"
          class="moment-cancel"
          :disabled="busy"
          @click="cancel"
        >
          {{ tr('common.cancel') }}</button
        ><button type="submit" class="button primary" :disabled="busy">
          {{ tr('common.save') }}
        </button>
      </div>
    </form>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <ul v-if="visible.length" class="moment-list">
      <li
        v-for="moment in visible"
        :key="moment.id"
        class="moment-row"
        :data-moment-id="moment.id"
      >
        <time
          v-if="moment.time"
          class="moment-time"
          :datetime="moment.date + 'T' + moment.time"
          >{{ moment.time }}</time
        >
        <span
          v-else
          class="moment-time moment-untimed"
          :title="tr('moments.untimed')"
          >—<span class="sr-only">{{ tr('moments.untimed') }}</span></span
        >
        <div class="moment-body">
          <p>{{ moment.content }}</p>
          <button
            v-if="
              moment.entryId &&
              entryIndex.get(moment.entryId) &&
              !entryIndex.get(moment.entryId)?.deletedAt
            "
            type="button"
            class="moment-link"
            @click="viewRelated(moment)"
          >
            {{
              tr('moments.link', {
                title: entryIndex.get(moment.entryId)?.title,
              })
            }}</button
          ><small v-else-if="moment.entryId" class="moment-missing">{{
            tr('moments.unavailable')
          }}</small>
          <div
            v-if="pendingDelete?.id === moment.id"
            class="moment-delete-confirm"
            role="group"
            :aria-label="tr('moments.delete')"
          >
            <p>{{ tr('moments.deleteHint') }}</p>
            <button
              type="button"
              class="moment-cancel"
              :disabled="busy"
              @click="pendingDelete = null"
            >
              {{ tr('common.cancel') }}</button
            ><button
              type="button"
              class="moment-danger"
              :disabled="busy"
              @click="confirmRemoval"
            >
              {{ tr('moments.confirmDelete') }}
            </button>
          </div>
        </div>
        <div v-if="!readonly" class="moment-actions">
          <IconButton
            icon="edit"
            :label="tr('moments.edit')"
            :disabled="busy"
            @click="start(moment)"
          /><IconButton
            icon="trash"
            :label="tr('moments.delete')"
            :disabled="busy"
            @click="pendingDelete = { ...moment }"
          />
        </div>
      </li>
    </ul>
    <div v-if="expanded && list.length > 50" class="moment-pages">
      <IconButton
        icon="back"
        :label="tr('common.previousPage')"
        :disabled="page === 0"
        @click="page--"
      /><span>{{ page + 1 }} / {{ Math.ceil(list.length / 50) }}</span
      ><IconButton
        icon="chevron"
        :label="tr('common.nextPage')"
        :disabled="(page + 1) * 50 >= list.length"
        @click="page++"
      />
    </div>
    <button
      v-if="list.length > 3"
      type="button"
      class="moment-expand"
      @click="expanded = !expanded"
    >
      {{
        expanded
          ? tr('moments.collapse')
          : tr('moments.showAll', { count: list.length })
      }}
    </button>
  </section>
</template>

<style scoped>
.daily-moments {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 16px 20px;
  margin-bottom: 18px;
}
.moments-header,
.moments-header h2,
.moment-add,
.moment-actions,
.moment-form-actions {
  display: flex;
  align-items: center;
}
.moments-header {
  justify-content: space-between;
  gap: 12px;
}
.moments-header h2 {
  margin: 0;
  gap: 8px;
  font-size: 13px;
}
.moments-count {
  color: var(--muted);
  background: var(--surface-subtle);
  border-radius: 4px;
  padding: 2px 5px;
  font-size: 10px;
  font-weight: 400;
}
.moment-add {
  gap: 4px;
  font-size: 12px;
  color: var(--ink-soft);
  padding: 5px 0 5px 8px;
}
.moment-add svg {
  width: 14px;
  height: 14px;
}
.moment-list {
  list-style: none;
  padding: 0;
  margin: 12px 0 0;
}
.moment-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 13px 0;
}
.moment-row + .moment-row {
  border-top: 1px solid var(--line);
}
.moment-time {
  flex-shrink: 0;
  width: 40px;
  padding-top: 3px;
  color: var(--muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.moment-untimed {
  color: var(--line);
}
.moment-body {
  flex: 1;
  min-width: 0;
}
.moment-body > p {
  margin: 0;
  color: var(--ink-soft);
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.moment-link {
  text-align: left;
  font-size: 10px;
  margin-top: 6px;
  padding: 3px 6px;
  border-radius: 4px;
  color: var(--muted);
  background: var(--surface-subtle);
  overflow-wrap: anywhere;
  max-width: 100%;
}
.moment-actions {
  gap: 2px;
}
.moment-actions :deep(button) {
  width: 26px;
  min-width: 26px;
  height: 26px;
}
.moment-actions :deep(svg) {
  width: 13px;
  height: 13px;
}
.moment-form {
  margin-top: 14px;
}
.moment-form textarea,
.moment-form input,
.moment-form select {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink);
  border-radius: 6px;
  padding: 9px 10px;
  font: inherit;
  font-size: 12px;
}
.moment-form textarea:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}
.moment-form textarea {
  resize: vertical;
  min-height: 76px;
  line-height: 1.6;
}
.moment-form details {
  margin-top: 9px;
  font-size: 11px;
  color: var(--muted);
}
.moment-form summary {
  background: transparent;
  cursor: pointer;
  padding: 5px 0;
}
.moment-options {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin: 10px 0;
}
.moment-options label {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.moment-entry-choice {
  display: grid;
  gap: 6px;
  grid-column: 1 / -1;
}
.moment-form-actions {
  gap: 10px;
  margin-top: 12px;
  justify-content: flex-end;
  flex-wrap: wrap;
}
.moment-form-actions > span {
  font-size: 10px;
  color: var(--muted);
  margin-right: auto;
}
.moment-cancel,
.moment-expand,
.moment-danger {
  font-size: 11px;
  padding: 6px;
  color: var(--muted);
}
.moment-danger {
  color: var(--danger);
}
.moment-delete-confirm {
  margin-top: 10px;
  padding: 10px;
  background: var(--danger-soft);
  border-radius: 6px;
}
.moment-delete-confirm p {
  margin: 0 0 6px;
  font-size: 11px;
  color: var(--danger);
}
.moment-pages {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  color: var(--muted);
}
.moment-expand {
  display: block;
  margin: 4px auto 0;
}
.moment-missing {
  display: block;
  margin-top: 4px;
  color: var(--muted);
  font-size: 10px;
}
@media (max-width: 480px) {
  .daily-moments {
    padding: 14px;
  }
  .moment-row {
    gap: 8px;
  }
  .moment-time {
    width: 33px;
  }
}
</style>

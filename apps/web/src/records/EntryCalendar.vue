<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  dateOrdinal,
  selectDailyMoments,
  isCalendarDate,
  monthCalendarDates,
  shiftMonth,
} from '@dayline/core';
import type { EntryDto, MomentDto } from '@dayline/contracts';
import { calendarLabel, tr } from '../i18n/index';
import IconButton from '../components/IconButton.vue';
import PlannerIcon from '../components/PlannerIcon.vue';

const props = defineProps<{
  entry: EntryDto;
  focusDates: string[];
  moments?: MomentDto[];
  today: string;
  initialDate: string;
  color: string;
}>();
const month = ref('');
const selected = ref('');
watch(
  () => [props.entry.id, props.initialDate],
  () => {
    selected.value = isCalendarDate(props.initialDate)
      ? props.initialDate
      : props.today;
    month.value = selected.value.slice(0, 7);
  },
  { immediate: true },
);
const relatedMoments = computed(() =>
  (props.moments ?? []).filter((moment) => moment.entryId === props.entry.id),
);
const momentCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const moment of relatedMoments.value)
    counts.set(moment.date, (counts.get(moment.date) ?? 0) + 1);
  return counts;
});
const selectedMoments = computed(() =>
  selectDailyMoments(relatedMoments.value, selected.value),
);
const days = computed(() => monthCalendarDates(month.value + '-01'));
const focused = computed(() => new Set(props.focusDates));
const rangeEnd = computed(
  () =>
    props.entry.endDate ??
    (props.entry.startDate > props.today ? props.entry.startDate : props.today),
);
function inRange(date: string) {
  return date >= props.entry.startDate && date <= rangeEnd.value;
}
function endpoint(date: string) {
  if (!inRange(date)) return '';
  if (date === props.entry.startDate && date === rangeEnd.value)
    return tr(
      props.entry.endDate ? 'entryCalendar.singleDay' : 'entryCalendar.start',
    );
  if (date === props.entry.startDate) return tr('entryCalendar.start');
  if (date === rangeEnd.value)
    return tr(props.entry.endDate ? 'entryCalendar.end' : 'common.present');
  return '';
}
function dayStatus(date: string) {
  if (!inRange(date)) return tr('entryCalendar.outside');
  if (date > props.today) return tr('entryCalendar.planned');
  return tr(
    focused.value.has(date) ? 'entryCalendar.focus' : 'entryCalendar.unmarked',
  );
}
function dayLabel(date: string) {
  return [
    calendarLabel(date),
    endpoint(date),
    date === props.today ? tr('common.today') : '',
    dayStatus(date),
    momentCounts.value.has(date)
      ? tr('moments.count', { count: momentCounts.value.get(date) })
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
function select(date: string) {
  selected.value = date;
  month.value = date.slice(0, 7);
}
function changeMonth(event: Event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  if (isCalendarDate(input.value + '-01')) month.value = input.value;
  else input.value = month.value;
}
function moveMonth(amount: number) {
  month.value = shiftMonth(month.value + '-01', amount).slice(0, 7);
}
const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
</script>

<template>
  <section
    class="entry-calendar"
    :style="{ '--entry-calendar-color': color }"
    :aria-label="tr('entryCalendar.title')"
  >
    <div class="entry-calendar-heading">
      <h3>{{ tr('entryCalendar.title') }}</h3>
      <div class="entry-calendar-jumps">
        <button
          type="button"
          class="text-button"
          @click="select(entry.startDate)"
        >
          {{ tr('entryCalendar.jumpStart') }}
        </button>
        <button
          v-if="entry.endDate"
          type="button"
          class="text-button"
          @click="select(entry.endDate)"
        >
          {{ tr('entryCalendar.jumpEnd') }}
        </button>
        <button type="button" class="text-button" @click="select(today)">
          {{ tr('common.today') }}
        </button>
      </div>
    </div>
    <div class="entry-calendar-navigation">
      <IconButton
        class="calendar-previous"
        icon="chevron"
        :label="tr('common.previousMonth')"
        :disabled="month === '0001-01'"
        @click="moveMonth(-1)"
      />
      <input
        type="month"
        min="0001-01"
        max="9999-12"
        :value="month"
        :aria-label="tr('entryCalendar.chooseMonth')"
        @change="changeMonth"
      />
      <IconButton
        icon="chevron"
        :label="tr('common.nextMonth')"
        :disabled="month === '9999-12'"
        @click="moveMonth(1)"
      />
    </div>
    <div class="entry-calendar-grid">
      <span v-for="day in weekdays" :key="day" class="entry-calendar-weekday">{{
        tr(`common.${day}`)
      }}</span>
      <template v-for="(date, index) in days" :key="date ?? index">
        <button
          v-if="date"
          type="button"
          class="entry-calendar-day"
          :class="{
            'in-range': inRange(date),
            'is-planned': inRange(date) && date > today,
            'is-focus': focused.has(date),
            'is-today': date === today,
            'other-month': !date.startsWith(month),
            'range-start': date === entry.startDate,
            'range-end': date === rangeEnd,
          }"
          :data-date="date"
          :aria-label="dayLabel(date)"
          :aria-current="date === today ? 'date' : undefined"
          :aria-pressed="date === selected"
          @click="select(date)"
        >
          <span class="entry-calendar-number">{{ Number(date.slice(8)) }}</span>
          <span class="entry-calendar-marks" aria-hidden="true"
            ><PlannerIcon v-if="focused.has(date)" name="star" />
            <PlannerIcon
              v-if="momentCounts.has(date)"
              name="list"
              class="calendar-moment-icon"
            /><small>{{ endpoint(date) }}</small></span
          >
        </button>
        <span v-else aria-hidden="true"></span>
      </template>
    </div>
    <div class="entry-calendar-legend">
      <span
        ><i class="calendar-range-swatch"></i
        >{{ tr('entryCalendar.range') }}</span
      >
      <span><PlannerIcon name="star" />{{ tr('entryCalendar.focus') }}</span>
      <span><i class="calendar-today-swatch"></i>{{ tr('common.today') }}</span>
    </div>
    <div class="entry-calendar-selection" aria-live="polite" aria-atomic="true">
      <strong>{{ calendarLabel(selected) }}</strong>
      <span v-if="inRange(selected)">{{
        tr('entryRow.day', {
          value0: dateOrdinal(selected) - dateOrdinal(entry.startDate) + 1,
        })
      }}</span>
      <span>{{ dayStatus(selected) }}</span>
    </div>
    <ul
      v-if="selectedMoments.length"
      class="calendar-moment-list"
      :aria-label="tr('moments.dayNotes')"
    >
      <li v-for="moment in selectedMoments" :key="moment.id">
        <time v-if="moment.time">{{ moment.time }}</time
        ><span>{{ moment.content }}</span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.entry-calendar {
  margin-top: 20px;
  border-top: 1px solid var(--line);
  padding-top: 16px;
  --calendar-tint: color-mix(
    in srgb,
    var(--entry-calendar-color) 13%,
    var(--surface)
  );
}
.entry-calendar-heading,
.entry-calendar-navigation,
.entry-calendar-jumps,
.entry-calendar-legend,
.entry-calendar-legend > span {
  display: flex;
  align-items: center;
}
.entry-calendar-heading {
  justify-content: space-between;
  gap: 8px;
}
.entry-calendar-heading h3 {
  margin: 0;
  font-size: 13px;
}
.entry-calendar-jumps {
  gap: 10px;
}
.text-button {
  border: 0;
  padding: 6px 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.text-button:hover {
  color: var(--ink);
}
.entry-calendar-navigation {
  justify-content: center;
  gap: 12px;
  margin: 10px 0;
}
.entry-calendar-navigation input {
  width: 156px;
  min-width: 0;
  padding: 7px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 13px;
}
.calendar-previous :deep(svg) {
  transform: rotate(180deg);
}
.entry-calendar-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  row-gap: 5px;
}
.entry-calendar-weekday {
  padding-bottom: 6px;
  text-align: center;
  font-size: 11px;
  color: var(--muted);
}
.entry-calendar-day {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  min-height: 48px;
  border: 1px solid transparent;
  padding: 1px 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.entry-calendar-day.in-range {
  background: var(--calendar-tint);
}
.entry-calendar-day.range-start,
.entry-calendar-day:nth-child(7n + 8) {
  border-radius: 6px 0 0 6px;
}
.entry-calendar-day.range-end,
.entry-calendar-day:nth-child(7n + 7) {
  border-radius: 0 6px 6px 0;
}
.entry-calendar-day.range-start.range-end {
  border-radius: 6px;
}
.entry-calendar-day.is-planned {
  border-block: 1px dashed var(--entry-calendar-color);
}
.entry-calendar-day.is-focus {
  background: color-mix(
    in srgb,
    var(--entry-calendar-color) 26%,
    var(--surface)
  );
}
.entry-calendar-day.other-month {
  color: var(--muted);
}
.entry-calendar-day:hover,
.entry-calendar-day[aria-pressed='true'] {
  box-shadow: inset 0 0 0 1px var(--entry-calendar-color);
}
.entry-calendar-number {
  display: grid;
  place-items: center;
  width: 25px;
  height: 25px;
  border-radius: 50%;
}
.is-today .entry-calendar-number {
  outline: 1px solid var(--ink);
  outline-offset: -1px;
  font-weight: 700;
}
.entry-calendar-marks {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 13px;
  max-width: 100%;
}
.entry-calendar-marks .calendar-moment-icon {
  fill: none;
}
.calendar-moment-list {
  list-style: none;
  padding: 0;
  margin: 10px 0 0;
}
.calendar-moment-list li {
  display: flex;
  gap: 10px;
  font-size: 12px;
  padding: 8px 0;
  color: var(--ink-soft);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.calendar-moment-list time {
  flex-shrink: 0;
  color: var(--muted);
}
.calendar-moment-list span {
  min-width: 0;
}
.entry-calendar-marks small {
  font-size: 9px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.entry-calendar-marks svg {
  width: 11px;
  height: 11px;
  fill: currentColor;
  color: var(--ink);
}
.entry-calendar-legend {
  gap: 16px;
  margin: 14px 0;
  flex-wrap: wrap;
  color: var(--muted);
  font-size: 10px;
}
.entry-calendar-legend > span {
  gap: 5px;
}
.entry-calendar-legend svg,
.calendar-range-swatch,
.calendar-today-swatch {
  width: 12px;
  height: 12px;
  box-sizing: border-box;
}
.entry-calendar-legend svg {
  fill: currentColor;
}
.calendar-range-swatch {
  background: var(--calendar-tint);
  border-radius: 2px;
  border-left: 2px solid var(--entry-calendar-color);
}
.calendar-today-swatch {
  border: 1px solid var(--ink);
  border-radius: 50%;
}
.entry-calendar-selection {
  display: flex;
  align-items: center;
  gap: 6px 12px;
  flex-wrap: wrap;
  min-height: 36px;
  padding: 10px 12px;
  border-radius: 6px;
  background: var(--surface-soft, var(--calendar-tint));
  color: var(--muted);
  font-size: 11px;
}
.entry-calendar-selection strong {
  color: var(--ink);
  font-weight: 500;
}
@media (max-width: 400px) {
  .entry-calendar-marks {
    gap: 1px;
  }
  .entry-calendar-marks .calendar-moment-icon {
    fill: none;
  }
  .calendar-moment-list {
    list-style: none;
    padding: 0;
    margin: 10px 0 0;
  }
  .calendar-moment-list li {
    display: flex;
    gap: 10px;
    font-size: 12px;
    padding: 8px 0;
    color: var(--ink-soft);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .calendar-moment-list time {
    flex-shrink: 0;
    color: var(--muted);
  }
  .calendar-moment-list span {
    min-width: 0;
  }
  .entry-calendar-marks small {
    font-size: 8px;
  }
  .entry-calendar-marks svg {
    width: 9px;
    height: 9px;
  }
}
</style>

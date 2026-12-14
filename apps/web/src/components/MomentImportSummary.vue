<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { MomentImportRow } from '@dayline/contracts';
import { tr } from '../i18n';
import IconButton from './IconButton.vue';
const props = defineProps<{ rows: MomentImportRow[] }>();
const page = ref(0);
const created = computed(
  () => props.rows.filter((row) => row.action === 'create_copy').length,
);
const pageRows = computed(() =>
  props.rows.slice(page.value * 50, (page.value + 1) * 50),
);
watch(
  () => props.rows,
  () => {
    page.value = 0;
  },
);
</script>
<template>
  <details v-if="rows.length" class="moment-import-summary">
    <summary>
      {{
        tr('moments.importSummary', {
          create: created,
          skip: rows.length - created,
        })
      }}
    </summary>
    <ul>
      <li v-for="row in pageRows" :key="row.sourceKey">
        <span
          >{{ row.source.date }} {{ row.source.time }} ·
          {{
            row.action === 'skip' ? tr('common.skip') : tr('common.new')
          }}</span
        >
        <p>{{ row.source.content }}</p>
      </li>
    </ul>
    <div v-if="rows.length > 50" class="moment-import-pages">
      <IconButton
        icon="back"
        :label="tr('common.previousPage')"
        :disabled="page === 0"
        @click="page--"
      /><span>{{ page + 1 }} / {{ Math.ceil(rows.length / 50) }}</span
      ><IconButton
        icon="chevron"
        :label="tr('common.nextPage')"
        :disabled="(page + 1) * 50 >= rows.length"
        @click="page++"
      />
    </div>
  </details>
</template>
<style scoped>
.moment-import-summary {
  margin: 12px 0;
  font-size: 12px;
  color: var(--ink-soft);
}
summary {
  cursor: pointer;
  line-height: 1.7;
}
ul {
  padding: 0;
  list-style: none;
  max-height: 240px;
  overflow: auto;
}
li {
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
}
li > span {
  font-size: 10px;
  color: var(--muted);
}
p {
  margin: 5px 0 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.moment-import-pages {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
</style>

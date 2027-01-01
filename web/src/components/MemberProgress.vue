<script setup lang="ts">
// A member's badges: OAS stages, service hours, other badges under way or done.
import { computed, onMounted, ref } from 'vue'
import type { MemberProgress } from 'shared'
import { api } from '../api'
import { day } from '../lib/dates'
import { useSession } from '../stores/session'

const props = defineProps<{ memberId: number; /** On the scout's own page, which is already called My badges. */ own?: boolean }>()
const progress = ref<MemberProgress | null>(null)
onMounted(async () => {
  progress.value = await api.progress(props.memberId).catch(() => null)
})
const session = useSession()
/** The first step not yet done: where the youth is on the trail. */
const nextStep = computed(() => progress.value?.top?.steps.findIndex((s) => !s.done) ?? -1)
const link = (badgeId: string) => `/members/${props.memberId}/badges/${badgeId}`
</script>

<template>
  <section v-if="progress && (progress.top || progress.oas.length || progress.badges.length || progress.serviceHours)" aria-label="Badges" class="progress">
    <h2 v-if="!own">Badges</h2>
    <p class="quiet">{{ progress.stages }} outdoor skill {{ progress.stages === 1 ? 'stage' : 'stages' }}<template v-if="progress.nights"> · {{ progress.nights }} nights at camp</template><template v-if="progress.hikes"> · {{ progress.hikes }} hikes</template><template v-if="progress.serviceHours"> · {{ progress.serviceHours }} service hours</template></p>

    <div v-if="progress.top" class="trail" :data-section="session.section?.key" :aria-label="`The trail to the ${progress.top.name}`">
      <div class="trail-head">
        <img v-if="progress.top.hasImage" :src="`/api/badges/${progress.top.badgeId}/image`" alt="" width="56" height="56" loading="lazy" />
        <div>
          <RouterLink :to="link(progress.top.badgeId)"><strong>{{ progress.top.name }}</strong></RouterLink>
          <div class="quiet">{{ progress.top.awardedAt ? `Awarded ${day(progress.top.awardedAt)}` : progress.top.complete ? 'Complete: ready to be awarded' : `${progress.top.steps.filter((s) => s.done).length} of ${progress.top.steps.length} steps done` }}</div>
        </div>
      </div>
      <ol>
        <li v-for="(s, i) in progress.top.steps" :key="s.code" :data-n="i + 1" :class="{ done: s.done || !!progress.top.awardedAt, next: !s.done && !progress.top.awardedAt && i === nextStep }">
          {{ s.label }}<span v-if="s.need !== undefined" class="have">{{ Math.min(s.have ?? 0, s.need) }} of {{ s.need }}</span>
        </li>
      </ol>
    </div>

    <table v-if="progress.oas.length" class="oas-progress">
      <tbody>
        <tr v-for="s in progress.oas" :key="s.skill">
          <th scope="row">{{ s.skill.replace(/ Skills$/, '') }}</th>
          <td class="pips" :aria-label="`Stage ${s.stage} of 9`">
            <span v-for="n in 9" :key="n" class="pip" :class="{ on: n <= s.stage }" aria-hidden="true"></span>
          </td>
          <td>
            <RouterLink v-if="s.next" :to="link(s.next.badgeId)" class="next-stage">Stage {{ s.next.stage }}: {{ s.next.done }} of {{ s.next.total }}</RouterLink>
            <span v-else class="quiet">Complete</span>
          </td>
        </tr>
      </tbody>
    </table>

    <div v-if="progress.badges.length" class="badge-grid">
      <RouterLink v-for="b in progress.badges" :key="b.id" :to="link(b.id)" class="badge-tile" :class="{ faded: !b.complete }">
        <img v-if="b.hasImage" :src="`/api/badges/${b.id}/image`" alt="" width="48" height="48" loading="lazy" />
        <span v-else class="no-image" aria-hidden="true"></span>
        <span>
          {{ b.name }}
          <small class="quiet">{{ b.awardedAt ? `Awarded ${day(b.awardedAt)}` : b.complete ? 'Complete' : `${b.done} of ${b.total}` }}</small>
        </span>
      </RouterLink>
    </div>
  </section>
</template>

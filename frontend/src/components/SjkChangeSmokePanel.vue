<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Flame, Layers3, MapPin, Wind } from 'lucide-vue-next'
import { loadSjkChangeSample, type SjkChangeSample } from '../lib/sjk-change-sample'
import type { SceneProfile } from '../lib/types'

const props = defineProps<{ profile: SceneProfile | null; webgl: boolean; disabled?: boolean }>()
const emit = defineEmits<{
  frame: [value: { baseline: Float32Array; added: Float32Array; voxelSizeM: number; showAdded: boolean } | null]
  smoke: [enabled: boolean]
  focus: []
  active: [active: boolean]
}>()

const sample = shallowRef<SjkChangeSample | null>(null)
const currentRevision = ref(1)
const smokeEnabled = ref(false)
const loading = ref(false)
const error = ref('')
let controller: AbortController | null = null

const currentFrame = computed(() => currentRevision.value === 1 ? sample.value?.first ?? null : sample.value?.second ?? null)
const addedCount = computed(() => sample.value ? sample.value.added.length / 3 : 0)
const currentAddedCount = computed(() => currentRevision.value === 1 ? 0 : addedCount.value)

function publishFrame() {
  const data = sample.value
  const frame = currentFrame.value
  if (!data || !frame) return
  emit('frame', {
    baseline: data.first.xyz,
    added: currentRevision.value === 1 ? new Float32Array() : data.added,
    voxelSizeM: frame.voxel_size_m,
    showAdded: currentRevision.value === 2,
  })
}

function selectRevision(revision: number) {
  currentRevision.value = revision
  publishFrame()
}

function toggleSmoke() {
  smokeEnabled.value = !smokeEnabled.value
  emit('smoke', smokeEnabled.value)
}

async function loadSample() {
  if (props.disabled || !props.profile || !props.webgl || sample.value || loading.value) return
  controller?.abort()
  const requestController = new AbortController()
  controller = requestController
  loading.value = true
  error.value = ''
  try {
    const data = await loadSjkChangeSample(props.profile, requestController.signal)
    sample.value = data
    currentRevision.value = 1
    emit('active', true)
    publishFrame()
  } catch (e) {
    if (requestController.signal.aborted) return
    error.value = e instanceof Error ? e.message : '样例加载失败。'
  } finally {
    if (!requestController.signal.aborted) loading.value = false
  }
}

function clearSample() {
  controller?.abort()
  controller = null
  if (smokeEnabled.value) {
    smokeEnabled.value = false
    emit('smoke', false)
  }
  if (sample.value) {
    emit('frame', null)
    emit('active', false)
  }
  sample.value = null
  loading.value = false
}

watch(() => props.disabled, (disabled) => {
  if (disabled) clearSample()
  else void loadSample()
})
watch(() => [props.profile, props.webgl] as const, () => {
  clearSample()
  void loadSample()
})
onMounted(() => void loadSample())
onBeforeUnmount(clearSample)
</script>

<template>
  <section class="change-panel" aria-label="火区新增与烟雾示意">
    <div class="change-heading">
      <div><span class="change-kicker"><Layers3 :size="14"/>双江口 · 同一运行</span><h3>火区变化回放</h3></div>
      <span class="sample-pill">样例数据</span>
    </div>
    <p class="change-intro">橙色方块表示火区点云体素；切换批次查看新增位置。烟羽是独立的炭灰色示意。</p>

    <div v-if="!webgl" class="change-message">此浏览器当前使用兼容显示，暂不支持此三维样例。</div>
    <div v-else-if="disabled" class="change-message">实时重建结果显示期间，暂不能切换本地样例。</div>
    <div v-else-if="loading" class="change-message" role="status">正在读取两批点云并计算坐标差集…</div>
    <div v-else-if="error" class="change-message change-error" role="alert">{{ error }}</div>

    <template v-if="sample && currentFrame && !disabled">
      <div class="revision-switch" role="group" aria-label="选择点云批次">
        <button v-for="revision in [1, 2]" :key="revision" type="button" :class="{ active: currentRevision === revision }" @click="selectRevision(revision)">
          <span>批次 {{ revision === 1 ? 'A · Rev 1' : 'B · Rev 2' }}</span><strong>{{ (revision === 1 ? sample.first.simulation_time_s : sample.second.simulation_time_s).toFixed(2) }} s</strong>
        </button>
      </div>

      <div class="change-metrics">
        <div class="change-metric primary"><span>坐标差集新增</span><strong>{{ currentAddedCount.toLocaleString() }} <small>个位置</small></strong></div>
        <div class="change-metric"><span>当前批次点数</span><strong>{{ currentFrame.voxel_count.toLocaleString() }}</strong></div>
      </div>
      <div class="change-meta">
        <span>批次 {{ currentRevision === 1 ? 'A / Rev 1' : 'B / Rev 2' }}</span><i></i>
        <span>帧时间 {{ currentFrame.simulation_time_s.toFixed(2) }} 秒</span><i></i>
        <span>体素边长 {{ currentFrame.voxel_size_m }} 米</span>
      </div>
      <p class="net-note">点数净增 {{ currentRevision === 1 ? '0' : `+${sample.netIncrease.toLocaleString()}` }}；坐标差集新增 {{ currentRevision === 1 ? '0' : addedCount.toLocaleString() }}。{{ sample.removedCount ? `另有 ${sample.removedCount.toLocaleString()} 个旧位置未保留。` : '上一批位置均保留。' }}</p>

      <div class="change-actions">
        <button type="button" class="focus-action" @click="emit('focus')"><MapPin :size="15"/>定位现场</button>
        <button type="button" class="smoke-action" :class="{ enabled: smokeEnabled }" :aria-pressed="smokeEnabled" @click="toggleSmoke"><Wind :size="15"/>烟雾示意 <span>{{ smokeEnabled ? '已开启' : '关闭' }}</span></button>
      </div>
      <p v-if="smokeEnabled" class="smoke-caption"><Flame :size="14"/>半透明烟羽缓慢上升；火区体素与厂区仍保持可见。</p>
      <p class="sample-footnote">时间取自样例的 simulation_time_s；坐标沿用场景局部坐标，真实地理配准仍待核验。</p>
    </template>
  </section>
</template>

<style scoped>
.change-panel{margin:12px 0;padding:15px;background:linear-gradient(145deg,#102330,#0d1b27);border:1px solid #294b5c;border-radius:10px;color:#e8f3f8;box-shadow:0 8px 24px #020a1024}
.change-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}.change-kicker{display:flex;align-items:center;gap:6px;color:#65dec2;font-size:.72rem;letter-spacing:.03em}.change-heading h3{margin:6px 0 0;font-size:1.06rem;letter-spacing:.01em}.sample-pill{border:1px solid #405d69;border-radius:999px;padding:4px 8px;color:#b6cbd4;font-size:.68rem;white-space:nowrap}
.change-intro,.sample-footnote{margin:8px 0;color:#92aab6;font-size:.74rem;line-height:1.55}.change-message{margin-top:12px;padding:10px;border-radius:7px;background:#152a36;color:#a9c1cc;font-size:.78rem;line-height:1.55}.change-error{color:#ffbf9b;border:1px solid #754d3a}
.revision-switch{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:13px 0 10px}.revision-switch button{display:flex;flex-direction:column;gap:4px;text-align:left;padding:9px 11px;border-radius:7px;border:1px solid #355363;background:#122733;color:#b5cbd5;cursor:pointer}.revision-switch button span{font-size:.72rem}.revision-switch button strong{font-size:.93rem;color:#eaf5f8;font-variant-numeric:tabular-nums}.revision-switch button.active{border-color:#ffab62;background:#34251c;box-shadow:inset 0 0 0 1px #ffab6240}.revision-switch button.active strong{color:#ffd19e}
.change-metrics{display:grid;grid-template-columns:1fr 1fr;gap:8px}.change-metric{display:flex;flex-direction:column;gap:6px;padding:10px;border-radius:7px;background:#142936;border:1px solid #203e4b}.change-metric span{font-size:.69rem;color:#91aab6}.change-metric strong{font-size:1.14rem;font-variant-numeric:tabular-nums}.change-metric small{font-size:.7rem;font-weight:500}.change-metric.primary{background:#2d251d;border-color:#765533}.change-metric.primary strong{color:#ffbf78}
.change-meta{display:flex;align-items:center;flex-wrap:wrap;gap:7px;margin-top:10px;color:#b4c8d0;font-size:.69rem}.change-meta i{width:3px;height:3px;border-radius:50%;background:#5a7987}.net-note{margin:8px 0 0;color:#859eaa;font-size:.68rem;line-height:1.5}
.change-actions{display:flex;gap:7px;margin-top:12px}.change-actions button{display:flex;align-items:center;justify-content:center;gap:6px;min-height:35px;border-radius:6px;cursor:pointer;font-size:.73rem}.focus-action{flex:0 0 auto;padding:0 10px;background:#182f3c;border:1px solid #365969;color:#c8e0e8}.smoke-action{flex:1;padding:0 8px;background:#152932;border:1px solid #36515d;color:#d4e4e9}.smoke-action span{color:#8da5af;font-size:.66rem}.smoke-action.enabled{color:#e7f6f7;border-color:#62b4a8;background:#173d3a}.smoke-action.enabled span{color:#7fe0cd}
.smoke-caption{display:flex;align-items:center;gap:6px;margin:9px 0 0;color:#9fc3c5;font-size:.7rem;line-height:1.45}.sample-footnote{margin-top:10px;padding-top:8px;border-top:1px solid #1d3945;font-size:.65rem}
</style>

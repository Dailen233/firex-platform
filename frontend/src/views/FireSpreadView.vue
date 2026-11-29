<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ArrowLeft, Clock3, Flame, Play, Pause, RotateCcw, Wind } from 'lucide-vue-next'

type Position = number[]
type FireFeature = { geometry: { type: string; coordinates: Position[][][] } }
type FireCollection = { features: FireFeature[]; valid_at?: string }
const times = [60, 300, 600, 1200]
const bandColors = ['#4F6BD8', '#35B8D5', '#F2CA52', '#E95B3C']
const modelStart = Date.parse('2025-02-10T00:00:00Z')
const collections = ref<Record<number, FireCollection>>({})
const selectedTime = ref(600)
const loading = ref(true)
const loadError = ref('')
const playing = ref(false)
let timer: ReturnType<typeof setInterval> | undefined
const allPoints = computed(() => times.flatMap(t => (collections.value[t]?.features ?? []).flatMap(f => f.geometry.coordinates.flat(2))))
const bounds = computed(() => {
  const pts = allPoints.value
  if (!pts.length) return { minX: 102.18, maxX: 102.21, minY: 31.90, maxY: 31.93 }
  return { minX: Math.min(...pts.map(p => p[0])), maxX: Math.max(...pts.map(p => p[0])), minY: Math.min(...pts.map(p => p[1])), maxY: Math.max(...pts.map(p => p[1])) }
})
function ringPath(ring: Position[]) {
  const b = bounds.value, w = Math.max(b.maxX - b.minX, 1e-8), h = Math.max(b.maxY - b.minY, 1e-8)
  const scale = Math.min(900 / w, 540 / h), ox = (1000 - w * scale) / 2, oy = (620 - h * scale) / 2
  return ring.map((p, i) => `${i ? 'L' : 'M'}${(ox + (p[0] - b.minX) * scale).toFixed(1)},${(oy + (b.maxY - p[1]) * scale).toFixed(1)}`).join(' ') + ' Z'
}
function featurePaths(t: number) {
  return (collections.value[t]?.features ?? []).flatMap(f => f.geometry.coordinates.map(poly => poly.map(ringPath).join(' ')))
}
function intervalPaths(t: number) {
  const previous = times[times.indexOf(t) - 1]
  const outer = featurePaths(t), inner = previous ? featurePaths(previous) : []
  return outer.map((path, i) => inner[i] ? `${path} ${inner[i]}` : path)
}
function ringAreaSqKm(ring: Position[]) {
  if (ring.length < 3) return 0
  const lat0 = ring.reduce((s, p) => s + p[1], 0) / ring.length * Math.PI / 180
  const xy = ring.map(p => [p[0] * 111.32 * Math.cos(lat0), p[1] * 110.574])
  let area = 0
  for (let i = 0; i < xy.length; i++) { const a = xy[i], b = xy[(i + 1) % xy.length]; area += a[0] * b[1] - b[0] * a[1] }
  return Math.abs(area / 2)
}
const areaKm2 = computed(() => (collections.value[selectedTime.value]?.features ?? []).reduce((sum, f) => sum + f.geometry.coordinates.reduce((s, poly) => s + poly.reduce((a, ring, i) => a + ringAreaSqKm(ring) * (i ? -1 : 1), 0), 0), 0))
const perimeterKm = computed(() => (collections.value[selectedTime.value]?.features ?? []).reduce((sum, f) => sum + f.geometry.coordinates.reduce((s, poly) => s + (poly[0] ?? []).reduce((a, p, i, r) => { const q = r[(i + 1) % r.length]; const dx = (q[0] - p[0]) * 111.32 * Math.cos(p[1] * Math.PI / 180), dy = (q[1] - p[1]) * 110.574; return a + Math.hypot(dx, dy) }, 0), 0), 0))
const timeLabel = computed(() => `${selectedTime.value} 秒`)
const validAtLabel = computed(() => {
  const value = collections.value[selectedTime.value]?.valid_at
  if (!value) return '等待火线数据'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '时间标记无效' : `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`
})
const validAtOffset = computed(() => {
  const value = collections.value[selectedTime.value]?.valid_at
  if (!value) return undefined
  const date = Date.parse(value)
  if (!Number.isFinite(date)) return undefined
  return Math.round((date - modelStart) / 1000 - selectedTime.value)
})
function selectTime(index: number) { selectedTime.value = times[Math.max(0, Math.min(times.length - 1, index))] }
function togglePlayback() {
  playing.value = !playing.value
  if (playing.value) timer = setInterval(() => { const i = times.indexOf(selectedTime.value); if (i === times.length - 1) { playing.value = false; clearInterval(timer); return } selectTime(i + 1) }, 1100)
  else clearInterval(timer)
}
onMounted(async () => {
  try {
    await Promise.all(times.map(async t => { const r = await fetch(`${import.meta.env.BASE_URL}forefire/shuangjiangkou_${t}s.geojson`); if (!r.ok) throw new Error(`加载 ${t} 秒火线失败`); collections.value[t] = await r.json() }))
  } catch (e) { loadError.value = e instanceof Error ? e.message : '火线数据加载失败' }
  finally { loading.value = false }
})
</script>

<template>
 <main class="spread-page">
  <div class="spread-crumb"><RouterLink to="/atlas"><ArrowLeft :size="15"/>电厂总览</RouterLink><span>/</span><span>双江口火势蔓延</span></div>
  <header class="spread-heading"><div><div class="spread-kicker">火场态势 · 模拟推演</div><h1>双江口火势蔓延</h1><p>查看 ForeFire 模拟火线随时间的扩展范围</p></div><div class="forefire-badge"><Flame :size="16"/>ForeFire 仿真</div></header>
  <section class="model-caveat"><div class="caveat-heading"><span class="caveat-mark">!</span><div><strong>模型状态：演示数据，参数待核验</strong><p>随模型文件提供的说明将燃料 ID 1 和静风标为测试占位值；地形网格约 80 米一格。当前用于检查展示与时间变化，不用于真实火情判断。</p></div></div><div class="spread-badges"><span>燃料：待核验</span><span>风场：静风占位</span><span>地形：约 80 m / 格</span></div></section>
  <div v-if="loadError" class="spread-error">{{ loadError }}。请确认 ForeFire 数据文件已随项目提供。</div>
  <div class="spread-layout">
   <section class="spread-map-card">
    <div class="spread-map-head"><div><strong>模拟火区范围</strong><span>双江口 · 四川省阿坝州</span></div><span class="simulation-chip"><i></i>模拟结果</span></div>
    <div class="spread-map">
     <div v-if="loading" class="spread-loading">正在加载火线数据…</div>
     <svg v-else viewBox="0 0 1000 620" role="img" :aria-label="`ForeFire 仿真火区，${timeLabel}`">
      <defs><pattern id="terrain-grid" width="36" height="36" patternUnits="userSpaceOnUse"><path d="M36 0H0V36" fill="none" stroke="#274052" stroke-width="1" opacity=".28"/></pattern><radialGradient id="fire-glow"><stop stop-color="#ffb45e" stop-opacity=".34"/><stop offset="1" stop-color="#ff6b45" stop-opacity="0"/></radialGradient></defs>
      <rect width="1000" height="620" fill="url(#terrain-grid)"/>
      <path d="M0 410 Q130 350 230 396T440 370T660 410T1000 335V620H0Z" fill="#142b38" opacity=".55"/><path d="M0 470 Q170 410 300 450T570 430T1000 455" fill="none" stroke="#405a60" stroke-width="2" opacity=".45"/><path d="M0 510 Q180 450 340 488T700 472T1000 495" fill="none" stroke="#405a60" stroke-width="2" opacity=".35"/>
     <g v-for="t in times.filter(t => t <= selectedTime)" :key="t"><path v-for="(d,i) in intervalPaths(t)" :key="`${t}-${i}`" :d="d" fill-rule="evenodd" :fill="bandColors[times.indexOf(t)]" fill-opacity=".5" :stroke="t===selectedTime ? '#fff0c6' : bandColors[times.indexOf(t)]" :stroke-opacity="t===selectedTime ? .98 : .82" :stroke-width="t===selectedTime ? 3 : 1.5" stroke-linejoin="round"/></g>
      <text x="30" y="42" fill="#91aebe" font-size="14" letter-spacing="2">SHUANGJIANGKOU · FOREFIRE</text><text x="30" y="586" fill="#819bac" font-size="12">火线轮廓按模拟输出绘制 · 地形底图为示意</text>
     </svg>
     <div class="map-time-pill"><Clock3 :size="15"/> {{ timeLabel }}</div>
     <div class="map-north">N <span>↑</span></div>
    </div>
    <div class="spread-map-foot"><span><i class="legend-fire"></i>当前火区</span><span><i class="legend-earlier"></i>此前火区范围</span><span class="map-data-note">经纬度 GeoJSON</span></div>
   </section>
   <aside class="spread-side">
    <div class="side-title"><div><span class="side-label">当前时刻</span><strong>{{ timeLabel }}</strong></div><span class="live-dot">仿真</span></div>
    <div class="metric-card"><span>当前火区面积</span><div><strong>{{ areaKm2.toFixed(3) }}</strong><small>km²</small></div><em>按当前火线边界估算</em></div>
    <div class="metric-pair"><div><span>火线周长</span><strong>{{ perimeterKm.toFixed(2) }} <small>km</small></strong></div><div><span>模拟时长</span><strong>{{ selectedTime }} <small>s</small></strong></div></div>
    <div class="legend-card"><h3>火线扩展时间分档</h3><p>每档表示相邻采样边界间的新增范围；不是温度、强度或逐像元精确到达时刻。</p><div class="legend-row" v-for="(t,i) in times" :key="t"><i :style="{background:bandColors[i]}"></i><span>{{ i===0?'点火–60':`${times[i-1]}–${t}` }} 秒</span><b>{{ t }}s</b></div></div>
    <div class="model-note"><Wind :size="17"/><span>本页仅呈现 ForeFire 仿真边界，不代表实时火情或现场监测。输出标记：{{ validAtLabel }}<template v-if="validAtOffset !== undefined">（相对标称时刻 {{ validAtOffset >= 0 ? '+' : '' }}{{ validAtOffset }} s）</template></span></div>
   </aside>
  </div>
  <section class="timeline-card"><div class="timeline-title"><div><strong>模拟时间轴</strong><span>选择时刻查看火区变化</span></div><button class="play-button" @click="togglePlayback"><Pause v-if="playing" :size="15"/><Play v-else :size="15"/>{{ playing?'暂停':'播放' }}</button></div><input class="time-slider" type="range" min="0" max="3" step="1" :value="times.indexOf(selectedTime)" aria-label="ForeFire 模拟时刻" @input="selectTime(Number(($event.target as HTMLInputElement).value))"/><div class="time-stops"><button v-for="(t,i) in times" :key="t" :class="{active:selectedTime===t}" @click="selectTime(i)"><i></i><strong>{{ t }}s</strong><span>{{ i===0?'点火后早期':i===2?'中期边界':i===3?'当前数据末端':'阶段边界' }}</span></button></div><div class="timeline-foot"><span>模型起点 · t=0</span><button @click="selectTime(0)"><RotateCcw :size="13"/>回到最早边界</button><span>数据末端 · 1200 秒</span></div></section>
  <p class="spread-method">面积与周长由 GeoJSON 经纬度近似计算，用于原型比较；正式使用前应与 ForeFire 原生统计核对。当前四个文件是离散边界快照，不能还原连续的逐像元到达时间。</p>
 </main>
</template>

<style scoped>
.spread-page{max-width:1600px;margin:0 auto;padding:28px 34px 44px;color:#e8f0f6}.spread-crumb{display:flex;align-items:center;gap:10px;color:#8299aa;font-size:13px;margin-bottom:20px}.spread-crumb a{display:flex;align-items:center;gap:6px;color:#9fbdcb}.spread-heading{display:flex;align-items:flex-end;justify-content:space-between;margin-bottom:24px}.spread-kicker,.side-label{font-size:12px;color:#8da7b9;letter-spacing:.12em}.spread-heading h1{font-size:27px;letter-spacing:-.02em;margin:5px 0}.spread-heading p{margin:0;color:#9cb2c2;font-size:14px}.forefire-badge,.simulation-chip,.live-dot{display:inline-flex;align-items:center;gap:7px;border:1px solid #5a4935;color:#ffc982;background:#30271d;border-radius:999px;padding:8px 12px;font-size:12px}.spread-layout{display:grid;grid-template-columns:minmax(0,1fr) 310px;gap:16px}.spread-map-card,.spread-side,.timeline-card{background:#0e1d2a;border:1px solid #263d50;border-radius:12px;overflow:hidden}.spread-map-head{height:62px;padding:0 19px;display:flex;align-items:center;justify-content:space-between}.spread-map-head>div{display:flex;align-items:center;gap:14px}.spread-map-head strong{font-size:15px}.spread-map-head span{font-size:12px;color:#91a8b8}.simulation-chip{padding:5px 9px;font-size:11px}.simulation-chip i,.live-dot:before{width:7px;height:7px;background:#f3a451;border-radius:50%;box-shadow:0 0 10px #e8974e}.spread-map{height:min(54vw,610px);min-height:400px;position:relative;background:radial-gradient(ellipse at 52% 48%,#142938,#0a1723 75%)}.spread-map svg{width:100%;height:100%;display:block}.spread-loading{height:100%;display:grid;place-items:center;color:#96adbd}.map-time-pill{position:absolute;left:20px;top:18px;border:1px solid #415666;background:#0c1c2bd9;border-radius:7px;padding:8px 11px;display:flex;align-items:center;gap:7px;font-size:13px}.map-north{position:absolute;right:20px;top:16px;color:#9bb3c2;font-size:12px;display:grid;text-align:center}.map-north span{font-size:19px}.spread-map-foot{height:43px;border-top:1px solid #203747;display:flex;align-items:center;gap:20px;padding:0 18px;color:#9bb1c0;font-size:12px}.spread-map-foot>span{display:flex;align-items:center;gap:7px}.legend-fire,.legend-earlier{width:10px;height:10px;border-radius:50%;background:#ff754f}.legend-earlier{background:#ffbd69}.spread-map-foot .map-data-note{margin-left:auto;color:#718a9a}.spread-side{padding:19px;display:flex;flex-direction:column;gap:14px}.side-title{display:flex;align-items:center;justify-content:space-between}.side-title>div{display:flex;flex-direction:column;gap:5px}.side-title strong{font-size:25px}.live-dot{font-size:10px;padding:5px 9px}.metric-card,.metric-pair>div,.legend-card{border:1px solid #294256;background:#112333;border-radius:9px;padding:14px}.metric-card>span,.metric-pair span{font-size:12px;color:#9aafbe}.metric-card>div{display:flex;align-items:baseline;gap:6px;margin-top:3px}.metric-card strong{font-size:35px;letter-spacing:-.04em}.metric-card small,.metric-pair small{font-size:12px;color:#9ab0bd}.metric-card em{font-size:11px;color:#718b9c;font-style:normal}.metric-pair{display:grid;grid-template-columns:1fr 1fr;gap:9px}.metric-pair>div{display:flex;flex-direction:column;gap:5px;padding:12px}.metric-pair strong{font-size:17px}.legend-card h3{font-size:13px;margin-bottom:3px}.legend-card p{font-size:11px;color:#8198a8;margin-bottom:12px}.legend-row{display:flex;align-items:center;gap:8px;font-size:12px;padding:5px 0}.legend-row i{width:10px;height:10px;border-radius:3px}.legend-row b{margin-left:auto;font-size:11px;font-weight:500;color:#8198a8}.model-note{display:flex;gap:8px;color:#aebdca;font-size:11px;line-height:1.6;padding:2px}.model-note svg{flex-shrink:0;color:#92a9b8}.timeline-card{margin-top:16px;padding:18px 22px 12px}.timeline-title{display:flex;justify-content:space-between;align-items:center}.timeline-title>div{display:flex;align-items:baseline;gap:12px}.timeline-title strong{font-size:15px}.timeline-title span{font-size:12px;color:#8299a9}.play-button{display:flex;align-items:center;gap:6px;padding:6px 11px;border-radius:7px;background:#15372f;border-color:#286455;color:#9bf0d1;font-size:12px}.time-slider{width:100%;accent-color:#fa9a5e;margin:17px 0 7px}.time-stops{display:grid;grid-template-columns:repeat(4,1fr)}.time-stops button{background:none;border:0;text-align:left;padding:0 0 8px;display:grid;grid-template-columns:12px 1fr;align-items:center;column-gap:8px}.time-stops i{width:10px;height:10px;border-radius:50%;border:2px solid #61798a;grid-row:span 2}.time-stops button.active i{background:#ff9860;border-color:#ffc18c;box-shadow:0 0 10px #ff895a}.time-stops strong{font-size:13px;color:#9eb2c0}.time-stops button.active strong{color:#ffd0a1}.time-stops span{font-size:11px;color:#718a9a}.timeline-foot{display:flex;justify-content:space-between;border-top:1px solid #203747;padding-top:9px;color:#71899a;font-size:10px}.timeline-foot button{background:none;border:0;color:#9db2bf;display:flex;align-items:center;gap:5px;font-size:11px;padding:0}.spread-method{font-size:11px;color:#738b9a;margin:12px 2px}.spread-error{padding:10px 14px;margin-bottom:12px;border:1px solid #704c34;background:#2c241c;color:#f4c58d;border-radius:8px;font-size:13px}@media(max-width:980px){.spread-layout{grid-template-columns:1fr}.spread-side{display:grid;grid-template-columns:1fr 1fr}.side-title,.model-note{grid-column:span 2}.spread-map{height:58vw}}@media(max-width:620px){.spread-page{padding:19px 13px 32px}.spread-heading{align-items:flex-start;gap:12px}.spread-heading h1{font-size:21px}.spread-heading p{font-size:12px}.forefire-badge{font-size:10px;white-space:nowrap;padding:7px}.spread-map-head{padding:0 12px}.spread-map-head>div{align-items:flex-start;flex-direction:column;gap:0}.spread-map-head span{font-size:10px}.spread-map{height:74vw;min-height:300px}.spread-side{padding:12px;gap:9px}.metric-card strong{font-size:29px}.timeline-card{padding:14px 13px 10px}.timeline-title>div{display:flex;flex-direction:column;gap:2px}.time-stops span{font-size:9px}.timeline-foot{font-size:9px}}
.model-caveat{display:flex;align-items:center;justify-content:space-between;gap:18px;margin:-8px 0 16px;padding:14px 16px;border:1px solid #6a5534;border-radius:10px;background:linear-gradient(105deg,#30271b,#1a2027);color:#f3d8aa}.caveat-heading{display:flex;align-items:flex-start;gap:11px}.caveat-mark{display:grid;place-items:center;flex:0 0 23px;height:23px;border:1px solid #c89c59;border-radius:50%;font-weight:700;color:#f4c46e}.caveat-heading strong{font-size:13px;color:#ffcf7c}.caveat-heading p{margin:4px 0 0;color:#d0bea0;font-size:12px;line-height:1.55}.spread-badges{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;flex:0 0 auto}.spread-badges span{padding:5px 8px;border:1px solid #5d4c35;border-radius:6px;background:#211f1b;color:#d7c19b;font-size:10px;white-space:nowrap}.legend-card p{line-height:1.55}.model-note{padding:9px;border:1px solid #2a4152;border-radius:7px;background:#101f2a}@media(max-width:760px){.model-caveat{align-items:flex-start;flex-direction:column}.spread-badges{justify-content:flex-start}.caveat-heading p{font-size:11px}}
</style>

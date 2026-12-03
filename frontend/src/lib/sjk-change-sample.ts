import { parseVoxelPly } from './multiview-replay'
import { assetUrl } from './data'
import type { SceneProfile } from './types'

const SAMPLE_BASE = assetUrl('samples/sjk-run-ab75f395')
const EXPECTED_RUN_ID = 'ab75f395-f367-4177-8dad-f860beded809'

export interface SjkChangeFrame {
  revision: number
  simulation_time_s: number
  voxel_size_m: number
  voxel_count: number
  xyz: Float32Array
}

export interface SjkChangeSample {
  runId: string
  coordinateFrameId: string
  first: SjkChangeFrame
  second: SjkChangeFrame
  added: Float32Array
  removedCount: number
  netIncrease: number
}

interface RawFrame {
  revision: number
  simulation_time_s: number
  voxel_size_m: number
  voxel_count: number
}

interface RawRun {
  run_id: string
  scene_id: string
  plant_id: string
  coordinate_frame_id: string
  input_source: string
}

async function readJson<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`${SAMPLE_BASE}/${path}`, { signal })
  if (!response.ok) throw new Error(`样例文件读取失败：${path}`)
  return response.json() as Promise<T>
}

async function readPly(path: string, signal: AbortSignal): Promise<Float32Array> {
  const response = await fetch(`${SAMPLE_BASE}/${path}`, { signal })
  if (!response.ok) throw new Error(`点云读取失败：${path}`)
  const parsed = parseVoxelPly(await response.arrayBuffer())
  return parsed.xyz
}

function voxelKey(x: number, y: number, z: number, size: number): string {
  const ix = Math.round(x / size)
  const iy = Math.round(y / size)
  const iz = Math.round(z / size)
  // These inputs are voxel centers on the declared 4 m grid. Reject data that
  // drifts from that grid rather than silently merging different cells.
  if (Math.max(Math.abs(x / size - ix), Math.abs(y / size - iy), Math.abs(z / size - iz)) > 0.01) {
    throw new Error('样例点云与 4 m 体素网格不一致，无法可靠计算新增区域。')
  }
  return `${ix},${iy},${iz}`
}

function buildDifference(previous: Float32Array, current: Float32Array, size: number) {
  const previousKeys = new Set<string>()
  for (let i = 0; i < previous.length; i += 3) previousKeys.add(voxelKey(previous[i]!, previous[i + 1]!, previous[i + 2]!, size))

  const currentKeys = new Set<string>()
  const added: number[] = []
  for (let i = 0; i < current.length; i += 3) {
    const x = current[i]!, y = current[i + 1]!, z = current[i + 2]!
    const key = voxelKey(x, y, z, size)
    currentKeys.add(key)
    if (!previousKeys.has(key)) added.push(x, y, z)
  }
  let removedCount = 0
  for (const key of previousKeys) if (!currentKeys.has(key)) removedCount++
  return { added: new Float32Array(added), removedCount }
}

export async function loadSjkChangeSample(profile: SceneProfile, signal: AbortSignal): Promise<SjkChangeSample> {
  const [run, frames, firstPoints, secondPoints] = await Promise.all([
    readJson<RawRun>('run.json', signal),
    readJson<RawFrame[]>('frames.json', signal),
    readPly('rev1-16.99s.ply', signal),
    readPly('rev2-18.53s.ply', signal),
  ])

  if (run.run_id !== EXPECTED_RUN_ID || run.scene_id !== profile.scene_id || run.plant_id !== profile.plant_id) {
    throw new Error('样例运行与当前双江口场景不匹配。')
  }
  if (run.coordinate_frame_id !== profile.coordinate_frame_id) {
    throw new Error('样例坐标参考与当前场景不匹配，未叠加显示。')
  }
  if (frames.length !== 2 || frames[0]?.revision !== 1 || frames[1]?.revision !== 2) {
    throw new Error('样例帧信息不完整。')
  }

  const [firstMeta, secondMeta] = frames
  if (firstMeta.voxel_size_m !== secondMeta.voxel_size_m || firstMeta.voxel_size_m !== 4) {
    throw new Error('样例并非同一组 4 m 体素数据。')
  }
  if (firstPoints.length / 3 !== firstMeta.voxel_count || secondPoints.length / 3 !== secondMeta.voxel_count) {
    throw new Error('点云数量与帧信息记录不一致。')
  }

  const difference = buildDifference(firstPoints, secondPoints, firstMeta.voxel_size_m)
  return {
    runId: run.run_id,
    coordinateFrameId: run.coordinate_frame_id,
    first: { ...firstMeta, xyz: firstPoints },
    second: { ...secondMeta, xyz: secondPoints },
    added: difference.added,
    removedCount: difference.removedCount,
    netIncrease: secondMeta.voxel_count - firstMeta.voxel_count,
  }
}

# Fire-X 第一轮前端验收

2026-10-09，版本0.1.0。**R1.1 基础功能、硬件 WebGL2 渲染与响应式验收通过。** 长期 GPU/内存、真实移动设备与实地精度仍未验证，不给全项通过结论。

## 本机补充验收（R1.1）

2026-10-09 本机补充验收。以下证据来自用户手动操作、浏览器控制台与截图，由用户与 ChatGPT 核对；非 CodeBuddy 亲自执行的浏览器测试。

### 本机运行环境

Node v22.23.2、npm 10.9.8。`npm ci`（63 包、0 漏洞）、`npm run test:data`（12 项通过，模型 SHA `ee33bc33…7aa37` 保持，34 省份）、`npm run build`（退出 0，2182 模块，3.06s）为 CodeBuddy 此前在本机实际执行，本记录沿用其结果。测试浏览器为用户本机浏览器，控制台报告 WebGL 2.0。

### 验收结果

| 项目/编号 | 结果 | 判定 |
|---|---|---|
| 桌面核心流程 FR-04/05/06/07 | 贵州→织金详情→原始 v4 GLB→旋转/缩放→厂区/全域/重置取景→选择 B01→返回保留选择→重新进入；B01 的 30.00 m 展示假设与 7.30 m 原始预测分别保留 | 通过 |
| 硬件 WebGL2 渲染 FR-05 | 控制台 `webgl2: true`、`contextLost: false`、`version: WebGL 2.0 (OpenGL ES 3.0 Chromium)`、`renderer: ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 4060 Laptop GPU/PCIe/SSE2, OpenGL 4.5.0)`；确认本机硬件 WebGL2 渲染 | 通过 |
| 响应式视口 NFR-03 | Chrome 响应式 390×844 与 768×1024 均经用户操作通过：模型加载、取景、对象选择、信息滚动、返回重进可用，未报告异常横向溢出 | 通过（桌面视口模拟） |
| 边界场景 FR-03 | 北京市无已收录样例时提示正确，无贵州列表残留，不宣称当地没有电厂；四川无三维模型电厂可正常查看详情，未错误进入织金模型 | 通过 |

### 渲染能力与性能分开

- 渲染能力：本机硬件 WebGL2 渲染已确认可用（版本与渲染器见上）。
- 性能：未做量化 FPS 或长期性能测试，不宣称性能通过。
- 响应式为桌面浏览器视口模拟，非真实手机或平板验收。

### 本机待验证项

长期 GPU/内存、真实移动设备、实地/米级精度仍未验证。

## 双江口参考底座接入（R3，本轮）

2026-10-11，分支 `feat/shuangjiangkou-prep`。基于 `FireX_Shuangjiangkou_Resources_20261011` 资源包完成配置解耦与公开 DSM 山地参考底座接入；正式模型仍标注待接入。

### 已完成

- **配置解耦**：新增统一 `SceneProfile`，场景名称、资源路径（模型/对象表/标记）、相机（默认/厂区/全域/全景）、统计（字节/SHA/顶点/三角形）与能力开关（对象选择/参考标记/火区覆盖层）均通过 `scene_profile.json` 读取。织金与双江口各一份 profile，`scene_index.json` 记录 `asset_role` + `profile_uri`。viewer/SceneView/SceneCanvas 不再硬编码织金 ID、38 对象、固定 6.72MB。
- **双江口第 8 厂**：地图参考点取自包内 OSM 坝体多边形质心（101.92362°E, 31.79276°N），标注“公开地图参考，非测量定位”。设计装机 2000 MW（4×500 MW）与“截至 2026-08-31 三台投运（3×500 MW）”分开；`formal_model_status:"awaiting_file"`、`scene_ready:false`。
- **参考底座预览**：接入包内 `terrain_reference.glb`（2,416,736 字节，40,401 顶点 / 80,000 三角形，SHA 已核对），提供“浏览山地参考底座”入口，`scene_id=shuangjiangkou_reference_terrain`、`asset_role=public_reference_terrain`。复用加载进度、失败重试、全景取景与恢复默认视角；未知下载总长不伪造百分比。
- **三个参考标记**：改用包内有来源的 OSM 点（坝体轮廓 / 开关站轮廓 / 周边线路塔位），绑定 `scene_id + asset_version + coordinate_frame_id`，3D 标记与数据级展示一致；旧 SJK-DAM/LINE/MOUNTAIN 无来源坐标已移除。
- **坐标口径**：参考底座 `EPSG:32647 (UTM47N)`，`X=E−E0、Z=N0−N、Y=H_EGM2008−2000`（Y 非 AGL）；正式模型原点/朝向/单位/高程基准仍为空，`formal_model_registration.status="pending_file"`，不套用织金 UTM48N 坐标。
- **检查**：`npm run test:data`（21 项，含 SJK-01..05 边界检查）、`npm run build`（退出 0）、`git diff --check`（退出 0）本机通过。织金 38 对象 / 原 SHA / 根变换 / R2 演示火区回归保留。

### 口径与未验证项

- ~100 km² 为**建议研究区**（`is_proposed:true`，可调整），非已渲染模型面积，也不表示队友模型已覆盖该范围。
- 参考 GLB 为 Copernicus GLO-30 DSM（约 30m，2011–2015 主要采集），非当前大坝/厂区精细模型；颜色仅为高程示意。
- 三个标记的 3D 高度为参考表面 +1m 显示偏移，非设施/杆塔实测高度；线路几何归属待与官方 500 kV 送出工程核实。
- 参考底座可用于加载与坐标流程测试，但不代表正式模型到地理坐标的真实配准。

### 本轮验收结论（2026-10-11，用户本机手动确认）

以下项目由用户本机手动操作确认，证据为用户反馈与已提供截图（非 CodeBuddy 执行的浏览器测试）：

- 双江口入口、详情与公开 DSM 参考底座加载正常；
- 全景、默认视角、旋转、缩放、平移正常；
- 三个参考标记显示且贴近地形；
- 390×844、768×1024 桌面模拟视口无横向溢出；
- 屏蔽模型请求后失败提示正常，解除屏蔽后点击重试恢复正常；
- 顶部“三维场景”导航显示与跳转正常；
- 织金显示“合成火情演示暂不可用”，不能播放，无残留火区或演示告警。

**结论：双江口公开 DSM 参考底座浏览流程通过。**

场景切换及织金其他回归项未完整回传，不写通过。

### 织金合成火情演示覆盖层回归（未通过，本轮暂停入口）

用户实测播放超 50 秒仍未出现火区，覆盖层回归未通过，原因未定位。本轮不修复其渲染、不扩展火势算法；演示入口明确提示“合成火情演示暂不可用”，旧演示时钟停止、运行状态关闭、覆盖层及派生演示告警清空。保留代码、契约与测试，不删除未来可复用的叠加能力，不改写电厂真实监测字段。

**正式模型待接入**；真实配准精度、动态重建、量化性能、真实移动设备仍未验证。约 100 km² 继续保留建议研究区口径。

## 目录迁移 + 开发服务器与浏览器回归（R4，2026-10-24）

分支 `feat/frontend-backend-layout`，HEAD `2de630b`，本轮未提交。前端迁入 `frontend/`，建立 `backend/`、`contracts/`、`runtime-data/` 骨架；本记录为 CodeBuddy 本机实际执行（含 Playwright 自动化），非用户手动操作。

### 工程检查（通过）

- `npm --prefix frontend run test:data`：21 项通过，模型 SHA `ee33bc33…7aa37` 保持、34 省份；证据输出到仓库根 `evidence/`，无 `frontend/evidence`。
- `npm --prefix frontend run build`：退出 0（3.27s）。
- `git diff --check` / `git diff --cached --check`：均退出 0。
- 迁移前后 `public/`（现 `frontend/public/`）42 个静态资源 SHA256 完全一致（见 `evidence/2026-10-24-dev-browser/`）。

### 开发模式（默认受限，polling 可用）

- 默认 `npm --prefix frontend run dev` 本机报 `EMFILE: too many open files, watch …/frontend/vite.config.ts`（`errno -24`）。根因已确认：`fs.inotify.max_user_instances=128` 被占满（用户 `dailen` 实持 147–150 实例），`inotify_init1` 返回 EMFILE；非 watch 数（65536 未满）、非 FD 上限（1048576）、非配置路径错误。
- 处理：`vite.config.ts` 增加显式 `server.watch.usePolling`（仅 `VITE_USE_POLLING=true` 开启，默认保持 inotify），新增 `dev:polling` 脚本；`dev:polling` 启动成功（ready ~170ms）且源文件更新被轮询监听接收（已验证并恢复）。

### 三维交互（Playwright + 系统 Chrome，软件 WebGL，通过）

Playwright 1.64.1 + 系统 Chrome 147（headless + SwiftShader 软件 WebGL，非硬件 GPU）实测：

- 地图/省份入口 → 电厂详情 → 织金三维场景 → 返回：8 厂列表；织金详情“进入三维场景”→ 场景 WebGL 上下文 OK（canvas 889×638），旋转+缩放后仍正常；返回正常。
- 双江口详情 → “浏览山地参考底座” → 返回：场景 WebGL OK，标题“双江口公开 DSM 山地参考底座”，旋转+缩放后正常，返回正常。
- 控制台错误：无；失败请求 / HTTP≥400：无。
- 截图：`evidence/2026-10-24-dev-browser/{01-atlas,02-zhijin-detail,03-zhijin-scene,05-shuangjiangkou-detail,06-shuangjiangkou-scene}.png`。

### 剩余缺项

- 本轮为软件 WebGL（headless SwiftShader）回归，硬件 GPU 视觉质量仍需用户本机确认（R1.1 已确认硬件 WebGL2，本轮不重复硬件渲染判定）。
- 长期 GPU/内存、真实移动设备、实地/米级精度仍待验证；正式模型待接入。

## 云端验收历史（原记录，保留）

### 实际运行环境

Node 24.19.0；npm 11.9.0；Vue3.5.43、Vue Router4.6.4、Vite7.3.7、TypeScript5.9.3、Three.js0.180.0、ECharts6.1.0，锁文件固定。实际测试浏览器为云Chrome，页面视口约1363×936 CSS px。GPU被禁用，控制台报告GL_VENDOR/GL_RENDERER=Disabled，不能创建WebGL context。

### 检查结果

| 项目/编号 | 实際结果 | 判定 |
|---|---|---|
| 构建 NFR-04 | npm run build：类型检查与生产打包退出0 | 通过 |
| 数据/资源 FR-01/NFR-01 | npm run test:data：12项通过；模型原SHA保持 | 通过 |
| 真实省级边界 FR-02 | HTTP200下载42要素；34省级面+8境界线；页面实际渲染 | 通过省级浏览 |
| 地图点选 FR-02 | 点击省级面选中西藏；点击织金点位打开对应详情 | 通过 |
| 筛选与去重 FR-03 | 贵州1、四川6、云南4，全国唯一7 | 通过 |
| 无样例省份 FR-03 | 西藏显示暂无样例数据，不宣称没有电厂 | 通过 |
| 电厂详情 FR-04 | 织金1320 MW；向家坝6400/7750来源差异保留；无模型提示 | 通过 |
| 真GLB加载 FR-05 | 原GLB解析；38唯一mesh/registry映射；画面显示真实地形与设施 | 兼容模式通过 |
| 旋转缩放 FR-06 | 鼠标拖动与滚轮改变视角；厂区/全域取景可用 | 兼容模式通过 |
| 对象证据 FR-06 | select定位B01；实际鼠标点击烟囱匹配CH01；30m与7.30m分别展示 | 通过 |
| 返回 FR-07 | 两轮进入返回，保留贵州/织金；进入场景canvas1、地图canvas0；返回场景0、地图2（ECharts图层） | DOM生命周期通过 |
| GLB失败重试 FR-08 | 暂时移走GLB触发大小不一致（Vite回退HTML），显示错误；恢复后重试加载成功 | 通过 |
| 地图缺失降级 FR-02 | 暂时移走边界；列表/织金入口仍可用；恢复并点击重新读取后地图恢复 | 通过 |
| 事实标签 | 试建、身份未知、无卫星纹理、火情尚未接入、非火险色保留 | 通过 |
| WebGL渲染/显卡性能 | 云GPU禁用；实现存在但此路径未实测 | 待用户本机 |
| 窄屏NFR-03 | CSS断点与相机纵横比适配已实现；未获得真实移动视口运行证据 | 待验收 |
| GPU/长时内存 NFR-02 | 代码释放逻辑与DOM检查；未做GPU内存剖析/长期稳定性 | 未验证 |
| 实地/米级精度 | 未测；底图4490、点位4326未转换，不移模型补119m差异 | 未验证 |

### 验收证据

- evidence/data-checks.json：12项数据与原模型检查。
- evidence/atlas-national.jpg：实际全国地图。
- evidence/scene-compatible.jpg：厂区原GLB兼容显示。
- evidence/object-rotation.jpg：烟囱对象证据与旋转缩放后画面。
- evidence/whole-terrain.jpg：全域地形取景。

截图是运行中的页面，不用静态模型预览图代替模型加载证据。云兼容显示地形粗采样，非完整GPU质量。

### 范围、缺口与下一步

边界文件缺口已补：默认API成功下载，响应meta.date为2025/12/16，记录原哈希/CRS/字段；原交接报告的失败状态保留历史，不代表当前仍缺文件。来源为GeoJSON.CN第三方转换，来源页说明天地图。

模型原字节不变，16km²为试建研究区非电厂本体，原始设施与高度不确定性保留。原manifest的browser_loading_verified等是旧交接状态，未改；本报告单独描述本轮结果。

构建提示Three.js与ECharts分块大于500kB，非构建失败；Three.js随场景路由延迟加载，首轮不为消除提示做无关优化。后续结合本机加载/性能证据决定是否优化。

本轮未启用演示告警、火势、无人机、算法、电网、应急；没有用假火情验证算法。下一项为CodeBuddy本机R1.1复现：WebGL2与390×844/768×1024视口验收，完成再规划演示火区。

附带docs/04-codebuddy-prompt.md作为接手提示词。缺陷修复见docs/05-development-plan.md。

## 省份与电厂地图自动聚焦（FR-02，2026-11-14）

- 通过省份列表选择云南省后，地图自动聚焦并放大云南边界；选择乌东德水电站后，地图进一步以电厂点位为中心放大，详情坐标为 `102.6338, 26.318`（WGS84）。
- 手动滚轮缩放后等待火情状态轮询，地图视角保持；重置取景回到当前选中的省份/电厂。
- 浏览器截图：[省份聚焦](../evidence/2026-11-14-map-province-focus.png)、[电厂聚焦](../evidence/2026-11-14-map-plant-focus.png)、[手动缩放](../evidence/2026-11-14-map-manual-zoom.png)。
- `npm --prefix frontend run test:data`：34 项通过；`npm --prefix frontend run build`：通过（保留既有 >500 kB 分块提示）；`git diff --check`：通过。
- 本次浏览器未启动后端，火情状态请求返回 HTTP 500；地图聚焦与样例浏览正常。GPU与窄屏未在本轮测试。

## 地图自动对焦复测（FR-02，2026-11-21）

- **省份聚焦**：通过云南省选择实际触发路由 `province=530000`，地图放大并以云南边界为主要取景范围；截图见 [云南省聚焦](../evidence/2026-11-21-province-focus.png)。
- **电厂聚焦**：选择乌东德水电站后路由保持云南省并更新为 `plant=GEM_HYDRO_WUDONGDE`，详情显示坐标 `102.6338,26.318`，地图对应放大并突出该电厂点位；截图见 [乌东德电厂聚焦](../evidence/2026-11-21-plant-focus.png)。
- **手动缩放保持**：在电厂聚焦状态进行滚轮缩放，等待约 6 秒的状态轮询后，手动缩放的地图比例与位置保持；裁切截图见 [缩放前](../evidence/2026-11-21-map-manual-zoom-before.png) 与 [缩放后](../evidence/2026-11-21-map-manual-zoom-after.png)。
- **重置取景**：点击“重置地图取景”后，地图恢复到当前电厂选择的聚焦取景；截图见 [重置到当前电厂](../evidence/2026-11-21-map-reset-to-plant.png)。
- `npm --prefix frontend run build` 通过；`npm --prefix frontend run test:data` 36 项通过；`git diff --check` 通过。
- 本轮火情状态接口仍未启动，浏览器控制台持续收到 `/api/v1/atlas/fire-status` HTTP 500，不影响地图聚焦、缩放或重置行为；GPU与真实窄屏未测。

## 双江口厂房与导线建模效果（2026-11-22）

- 在 `sjk_hydropower_sim_v0_1` 的“厂区近景预览”中新增候选厂房群、屋面、门窗和厂区道路；原始 GLB、哈希、根变换和正式模型状态不变。
- 仿真塔线导线在现有局部坐标基础上增加 18 m 视效抬升；塔脚仍贴地形，抬升不作走向、潮流、机械或安全净空依据。
- 浏览器截图：[候选厂房斜视](../evidence/2026-11-22-expanded-factories-oblique.png)、[山坡导线走廊](../evidence/2026-11-22-raised-cables-corridor.png)。
- `npm --prefix frontend run build` 通过；`npm --prefix frontend run test:data` 36 项通过；`git diff --check` 通过。
- 本轮仅完成桌面浏览器可视效果复查，GPU渲染质量、真实窄屏与地理配准未验收。

## 双江口两批 4 m 点云新增与烟雾示意（2026-11-30）

- 从用户提供的联调样例包原样接入两批 PLY 与 `frames.json` / `run.json`。按 4 m 体素坐标键计算集合差：A 批（16.9863 s）12,890 个唯一位置，B 批（18.5300 s）15,270 个唯一位置；B−A 新增 2,380 个，A−B 移除 0 个，点数净增 2,380。界面分别显示“坐标差集新增”和“点数净增”。
- 双江口三维页增加固定样例批次切换和独立“烟雾示意”开关。批次/烟雾切换不重置镜头；“定位现场”可一次性把火区与现有厂区放入视野。烟羽是半透明炭灰色上升粒子效果，不代表经过校准的烟气模拟；橙色网格明确标为 4 m PLY 火区体素。
- 界面时间取自 `simulation_time_s`，样例没有独立图像曝光时间字段，故标为“帧时间”。场景和样例声明的坐标参考 ID 一致，但模型仍未配准；该演示不证明真实地理落点准确。
- 固定视角 WebM 与四张状态截图见 [本轮证据目录](../evidence/2026-11-30-sjk-change-smoke/README.md)；视频为 10.6 秒，先展示 A→B 新增，再展示烟雾开/关。
- 本地 Chrome Headless/SwiftShader WebGL2 页面已实际加载并录制；未测独显渲染质量、移动端或大体量 PLY 性能。后续大样本到手后再做性能检查。
- `npm run build` 未通过，报仓库现有 `ProvinceMap.vue` grid/province 类型比较与 `AtlasView.vue` query 类型错误；本轮新增模块未出现在错误列表。Vite 开发服务器可正常打开本轮演示页。

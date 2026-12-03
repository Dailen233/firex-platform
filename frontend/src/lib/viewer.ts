import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { ActiveFirePatch, FireLevel, FireRing, ReferenceMarker, SceneObject, SceneProfile } from './types'
import { assetUrl, readJson, resolveResource } from './data'
import { sampleHeightOnTerrain } from './terrain-sampling'
import type { BackendFlameEstimate } from './backend-contract'
import { buildSjkCorridor,SJK_CORRIDOR_TERRAIN,supportsSjkCorridor,type GridSummary } from './sjk-grid'
import { makeSjkGridLayer } from './sjk-grid-render'
import { makePlantPreviewLayer } from './sjk-plant-preview'
import { SoftwareRenderer } from './software-renderer'
import { buildVoxelShell, type VoxelLayerMode } from './voxel-shell'
import { CONTROL_POINTS, TERRAIN_MESH_NAME, UNITY_WORLD_TO_GLB, type LocalRegistrationPointResult } from './dev/sjk-local-registration'

export type FrameKind = 'default' | 'plant' | 'whole_terrain' | 'panorama'
export interface ViewerCallbacks {progress:(percent:number,message:string)=>void;loaded:(profile:SceneProfile,objects:SceneObject[],markers:ReferenceMarker[])=>void;selected:(object:SceneObject|null)=>void;mode:(mode:'webgl'|'software')=>void;overlayIssue?:(message:string|null)=>void}
function releaseModel(root:THREE.Object3D){
 const geometries=new Set<THREE.BufferGeometry>(),materials=new Set<THREE.Material>(),textures=new Set<THREE.Texture>()
 root.traverse(o=>{if(o instanceof THREE.Mesh){geometries.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])materials.add(m)}})
 for(const m of materials){for(const v of Object.values(m))if(v instanceof THREE.Texture)textures.add(v);m.dispose()}
 for(const t of textures)t.dispose();for(const g of geometries)g.dispose()
}
function fireColor(level:FireLevel,intensity:number){
 const base=new THREE.Color(level==='critical'?0xff2d1f:level==='warning'?0xff6a1a:0xff9a3c)
 return base.multiplyScalar(0.6+0.4*Math.min(1,Math.max(0,intensity)))
}
export class ModelViewer {
 private renderer:THREE.WebGLRenderer|SoftwareRenderer;private scene=new THREE.Scene();private camera=new THREE.PerspectiveCamera(45,1,1,20000)
 private controls:OrbitControls;private resizeObserver:ResizeObserver;private abort=new AbortController()
 private rafId=0;private disposed=false;private root:THREE.Group|null=null;private objects:SceneObject[]=[]
 private meshes:THREE.Mesh[]=[];private selectedBox:THREE.BoxHelper|null=null;private profile:SceneProfile|null=null
 private previousCameraPosition=new THREE.Vector3();private hasPreviousCameraPosition=false
 private fireOverlay:THREE.Group|null=null
 private flameMesh:THREE.Mesh<THREE.BufferGeometry,THREE.MeshBasicMaterial>|null=null
 private flameCapturePosition:THREE.Vector3|null=null
 private referenceMarkers:THREE.Group|null=null
 private gridLayer:ReturnType<typeof makeSjkGridLayer>|null=null
 private plantPreviewLayer:ReturnType<typeof makePlantPreviewLayer>|null=null
 private voxelLayer:THREE.Points<THREE.BufferGeometry,THREE.PointsMaterial>|
  THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>|null=null
 private growthLayer:THREE.Group|null=null
 private growthBaseline:Float32Array|null=null;private growthAdded:Float32Array|null=null
 private growthVoxelSize=4;private growthShowAdded=false;private growthSmokeEnabled=false;private growthFireParticlesEnabled=false
 private smokePoints:THREE.Points<THREE.BufferGeometry,THREE.PointsMaterial>|null=null
 private smokeStartedAt=0;private smokeAnchors=new Float32Array();private smokePhases=new Float32Array();private smokeDrifts=new Float32Array()
 private smokeBaseY=0;private smokeMaxRise=36
 private fireTemperatureMesh:THREE.InstancedMesh<THREE.CylinderGeometry,THREE.MeshBasicMaterial>|null=null
 private fireParticleSystems:Array<{points:THREE.Points<THREE.BufferGeometry,THREE.PointsMaterial>;anchors:Float32Array;phases:Float32Array;drifts:Float32Array;rise:number;speed:number}>=[]
 private fireParticlesStartedAt=0
 private terrainMesh:THREE.Mesh|null=null;private pendingFirePatches:ActiveFirePatch[]|null=null
 private pointerStart={x:0,y:0};private pointer=new THREE.Vector2();private raycaster=new THREE.Raycaster()
 constructor(private host:HTMLElement,private callback:ViewerCallbacks){
  // A disabled cloud GPU must remain visible as a limitation, not a false GLB failure.
  const probe=document.createElement('canvas').getContext('webgl2')
  if(probe){probe.getExtension('WEBGL_lose_context')?.loseContext();try{this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:false});callback.mode('webgl')}catch{this.renderer=new SoftwareRenderer();callback.mode('software')}}
  else{this.renderer=new SoftwareRenderer();callback.mode('software')}
  this.renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.5));this.renderer.setClearColor('#0c1927')
  this.renderer.outputColorSpace=THREE.SRGBColorSpace;this.renderer.toneMapping=THREE.ACESFilmicToneMapping;this.renderer.toneMappingExposure=1.15
  this.renderer.domElement.setAttribute('aria-label','三维模型：拖动旋转、滚轮缩放、右键平移')
  this.host.appendChild(this.renderer.domElement)
  this.scene.add(new THREE.HemisphereLight(0xe0efff,0x9a9981,2.5))
  const sun=new THREE.DirectionalLight(0xfff4df,2.6);sun.position.set(2000,4000,2500);this.scene.add(sun)
  this.controls=new OrbitControls(this.camera,this.renderer.domElement)
  this.controls.enableDamping=true;this.controls.dampingFactor=0.12;this.controls.minDistance=20;this.controls.maxDistance=14000
  this.controls.maxPolarAngle=Math.PI*0.49;this.controls.addEventListener('change',this.requestRender)
  this.renderer.domElement.addEventListener('pointerdown',this.onPointerDown)
  this.renderer.domElement.addEventListener('pointerup',this.onPointerUp)
  this.resizeObserver=new ResizeObserver(this.resize);this.resizeObserver.observe(host)
  this.resize()
 }
 private resize=()=>{
  if(this.disposed)return
  const w=this.host.clientWidth,h=this.host.clientHeight;if(!w||!h)return
  this.camera.aspect=w/h;this.camera.updateProjectionMatrix();this.renderer.setSize(w,h,false);this.requestRender()
 }
 private requestRender=()=>{if(!this.disposed&&!this.rafId)this.rafId=requestAnimationFrame(this.render)}
 private render=()=>{
  this.rafId=0;if(this.disposed)return
  this.controls.update();this.resolveCameraCollision()
  if(this.smokePoints)this.updateSmokePositions()
  if(this.fireParticleSystems.length)this.updateFireParticlePositions()
  this.renderer.render(this.scene,this.camera)
  if((this.growthSmokeEnabled&&this.smokePoints)||(this.growthFireParticlesEnabled&&this.fireParticleSystems.length))this.requestRender()
 }
 /** Sweep the camera from its previous position to the proposed position. Stop just before
  * the first scene mesh so orbit, zoom and pan cannot move the viewpoint through geometry. */
 private resolveCameraCollision(){
  const current=this.camera.position
  if(!this.hasPreviousCameraPosition){this.previousCameraPosition.copy(current);this.hasPreviousCameraPosition=true;return}
  const movement=current.clone().sub(this.previousCameraPosition)
  const distance=movement.length()
  if(distance>1e-4){
   this.raycaster.set(this.previousCameraPosition,movement.multiplyScalar(1/distance))
   this.raycaster.near=0;this.raycaster.far=distance
   const hit=this.raycaster.intersectObjects(this.meshes,false)[0]
   if(hit?.face){
    const normal=hit.face.normal.clone().applyMatrix3(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize()
    const direction=current.clone().sub(this.previousCameraPosition).normalize()
    if(normal.dot(direction)>0)normal.negate()
    const clearance=Math.max(2,this.camera.near*2)
    current.copy(hit.point).addScaledVector(normal,clearance)
   }
  }
  this.previousCameraPosition.copy(current)
 }
 private onPointerDown=(event:PointerEvent)=>{this.pointerStart={x:event.clientX,y:event.clientY}}
 private onPointerUp=(event:PointerEvent)=>{
  if(this.disposed||event.button!==0||Math.hypot(event.clientX-this.pointerStart.x,event.clientY-this.pointerStart.y)>5)return
  if(!this.profile?.capabilities.object_selection){this.select(null);return}
  const rect=this.renderer.domElement.getBoundingClientRect();this.pointer.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1)
  this.raycaster.setFromCamera(this.pointer,this.camera)
  const hit=this.raycaster.intersectObjects(this.meshes,false)[0]
  if(!hit){this.select(null);return}
  // Name mapping is valid only after this asset's SHA and unique nodes are checked.
  const record=this.objects.find(o=>o.glb_node_name===hit.object.name)
  this.select(record?.object_id??null)
 }
 async load(profileUrl:string){
  const signal=this.abort.signal
  this.callback.progress(0,'读取场景配置')
  const profile=await readJson<SceneProfile>(profileUrl,signal)
  if(!profile.scene_id||!profile.model_uri)throw new Error('场景配置缺少 scene_id 或 model_uri')
  // 对象表：必需对象表却缺失 → 加载失败；未声明对象表 → 可浏览但无对象选择。
  let registryObjects:SceneObject[]=[]
  if(profile.object_registry_required){
   if(!profile.object_registry_uri)throw new Error('场景声明必需对象表，但未提供对象表路径')
   const registry=await readJson<{objects:SceneObject[]}>(resolveResource(profile.object_registry_uri,profileUrl),signal)
   registryObjects=registry.objects
  }else if(profile.object_registry_uri){
   try{registryObjects=(await readJson<{objects:SceneObject[]}>(resolveResource(profile.object_registry_uri,profileUrl),signal)).objects}catch{registryObjects=[]}
  }
  // 参考标记（仅当能力开关开启且绑定本场景）。
  let markers:ReferenceMarker[]=[]
  if(profile.capabilities.reference_markers&&profile.overlay_markers_uri){
   try{
    const data=await readJson<{markers:ReferenceMarker[]}>(assetUrl(profile.overlay_markers_uri),signal)
    markers=data.markers.filter(m=>m.scene_id===profile.scene_id&&m.asset_version===profile.asset_version)
   }catch{markers=[]}
  }
  const modelLabel=profile.display_name??profile.scene_id
  this.callback.progress(5,`下载模型（${modelLabel}）`)
  const response=await fetch(resolveResource(profile.model_uri,profileUrl),{signal:AbortSignal.any([signal,AbortSignal.timeout(45000)])})
  if(!response.ok)throw new Error(`模型读取失败（HTTP ${response.status}）`)
  const parts:Uint8Array[]=[];let size=0
  const totalBytes=profile.asset?.bytes
  if(response.body){const reader=response.body.getReader();while(true){const part=await reader.read();if(part.done)break;parts.push(part.value);size+=part.value.length;if(totalBytes)this.callback.progress(5+Math.min(75,size/totalBytes*75),`下载模型（${modelLabel}）`);else this.callback.progress(5,`下载模型 ${(size/1048576).toFixed(1)} MB`)}}
  else{const bytes=new Uint8Array(await response.arrayBuffer());parts.push(bytes);size=bytes.length}
  const buffer=new Uint8Array(size);let offset=0;for(const part of parts){buffer.set(part,offset);offset+=part.length}
  if(totalBytes&&size!==totalBytes)throw new Error('模型文件大小与交接记录不一致')
  // crypto.subtle is available on HTTPS and localhost. Byte/node checks still apply on plain HTTP LAN previews.
  if(profile.asset?.sha256&&globalThis.crypto?.subtle){
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buffer))).map(b=>b.toString(16).padStart(2,'0')).join('')
   if(hash!==profile.asset.sha256)throw new Error('模型文件哈希与交接记录不一致')
  }
  if(this.disposed)return
  this.callback.progress(85,'解析几何并核对对象')
  const gltf=await new GLTFLoader().parseAsync(buffer.buffer,new URL('.',profileUrl).href)
  if(this.disposed){releaseModel(gltf.scene);return}
  this.root=gltf.scene;this.objects=registryObjects;this.profile=profile
  this.meshes=[];this.root.traverse(o=>{if(o instanceof THREE.Mesh)this.meshes.push(o)})
  this.terrainMesh=profile.terrain_mesh_name?this.meshes.find(o=>o.name===profile.terrain_mesh_name)??null:null
  // 对象表一致性仅在声明必需对象表时校验，不强制其他场景有织金对象表。
  if(profile.object_registry_required){
   const names=this.meshes.map(o=>o.name)
   const objectMeshes=profile.asset?.object_meshes??null
   if(objectMeshes!=null&&(this.meshes.length!==objectMeshes||new Set(names).size!==names.length||registryObjects.length!==objectMeshes||registryObjects.some(o=>!names.includes(o.glb_node_name))))throw new Error('对象表与 GLB 节点未能完整对应')
  }
  // Preserve the handed-off local coordinate frame. Fit the camera, never the model.
  if(!this.root.position.equals(new THREE.Vector3())||!this.root.scale.equals(new THREE.Vector3(1,1,1))||!this.root.quaternion.equals(new THREE.Quaternion()))throw new Error('模型根变换不符合局部坐标约定')
  this.scene.add(this.root)
  this.applyCameraLimits(profile)
  this.frame('default')
  this.renderer.domElement.setAttribute('aria-label',`${modelLabel}：拖动旋转、滚轮缩放、右键平移`)
  this.callback.progress(100,'模型已加载');this.callback.loaded(profile,registryObjects,markers)
  this.setReferenceMarkers(markers)
  if(this.pendingFirePatches){const p=this.pendingFirePatches;this.pendingFirePatches=null;this.setFirePatches(p)}
  this.requestRender()
 }
 private applyCameraLimits(p:SceneProfile){
  this.camera.fov=p.cameras.vertical_fov_degrees;this.camera.near=p.camera_limits.near;this.camera.far=p.camera_limits.far
  this.controls.minDistance=p.camera_limits.min_distance;this.controls.maxDistance=p.camera_limits.max_distance
  this.camera.updateProjectionMatrix()
 }
 private applyCamera(cam:{position:[number,number,number];target:[number,number,number]},adaptAspect=true){
  const target=new THREE.Vector3(...cam.target);let position=new THREE.Vector3(...cam.position)
  // Adapt preset to the viewport's limiting FOV, including a narrow portrait canvas.
  const ratio=adaptAspect?Math.max(1,1/this.camera.aspect):1
  position=target.clone().add(position.sub(target).multiplyScalar(ratio))
  this.camera.position.copy(position);this.controls.target.copy(target);this.camera.updateProjectionMatrix();this.controls.update();this.requestRender()
 }
 frame(kind:FrameKind){
  if(!this.profile)return
  const c=this.profile.cameras
  if(kind==='panorama'){this.frameBounds(c.panorama.padding_factor);return}
  const cam=kind==='plant'?c.plant:kind==='whole_terrain'?c.whole_terrain:c.default
  if(cam)this.applyCamera(cam)
 }
 private frameBounds(padding:number){
  const box=new THREE.Box3()
  if(this.profile?.bounds_local_m){box.set(new THREE.Vector3(...this.profile.bounds_local_m.min),new THREE.Vector3(...this.profile.bounds_local_m.max))}
  else{for(const m of this.meshes)box.expandByObject(m)}
  if(box.isEmpty())return
  const center=box.getCenter(new THREE.Vector3())
  const radius=box.getBoundingSphere(new THREE.Sphere()).radius
  const fov=this.camera.fov*Math.PI/180
  const dist=(radius/Math.sin(fov/2))*padding*Math.max(1,1/this.camera.aspect)
  const dir=new THREE.Vector3(1,0.65,1).normalize()
  this.camera.position.copy(center.clone().addScaledVector(dir,dist))
  this.controls.target.copy(center);this.camera.updateProjectionMatrix();this.controls.update();this.requestRender()
 }
 setSjkGridVisible(visible:boolean):GridSummary|null{
  if(this.disposed)return null
  if(!this.gridLayer&&visible){
   if(!this.profile||!supportsSjkCorridor(this.profile)||!(this.renderer instanceof THREE.WebGLRenderer))return null
   const terrain=this.meshes.find(m=>m.name===SJK_CORRIDOR_TERRAIN)
   if(!terrain)throw new Error('未找到仿真走廊绑定的地形网格。')
   terrain.updateWorldMatrix(true,false)
   if(!terrain.matrixWorld.equals(new THREE.Matrix4()))throw new Error('仿真走廊与地形坐标不一致。')
   const pos=terrain.geometry.getAttribute('position') as THREE.BufferAttribute
   const index=terrain.geometry.index?.array??null
   this.gridLayer=makeSjkGridLayer(buildSjkCorridor(this.profile,this.objects,(x,z)=>
    sampleHeightOnTerrain(x,z,pos.array,index)))
   this.scene.add(this.gridLayer.group)
  }
  if(!this.gridLayer)return null
  this.gridLayer.group.visible=visible
  this.requestRender()
  return this.gridLayer.summary
 }
 frameSjkGrid(view:'station'|'corridor'){
  if(!this.gridLayer?.group.visible)return
  const box=view==='station'?this.gridLayer.stationBounds:this.gridLayer.bounds
  const {center,radius}=box.getBoundingSphere(new THREE.Sphere())
  const dist=radius/Math.sin(THREE.MathUtils.degToRad(this.camera.fov/2))*1.18*Math.max(1,1/this.camera.aspect)
  const direction=view==='station'?new THREE.Vector3(-0.18,1.65,-0.72):new THREE.Vector3(0.1,1.05,-0.85)
  const position=center.clone().addScaledVector(direction.normalize(),dist)
  this.hasPreviousCameraPosition=false
  this.applyCamera({position:position.toArray(),target:center.toArray()},false)
  }
  /** 厂区近景预览层：叠加「参考公开资料的仿真布局」并隐藏会误读的地面主厂房与露天主变。
  *  关闭时恢复原场景节点可见性，不改动原模型几何、哈希或坐标。 */
  setPlantPreviewVisible(visible:boolean):boolean{
  if(this.disposed||this.profile?.scene_id!=='sjk_hydropower_sim_v0_1')return false
  if(!(this.renderer instanceof THREE.WebGLRenderer))return false
  if(visible){
    if(!this.plantPreviewLayer){
      this.plantPreviewLayer=makePlantPreviewLayer()
      this.scene.add(this.plantPreviewLayer.group)
    }
    this.plantPreviewLayer.group.visible=true
    this.setNodesVisible(['powerhouse','transformer_yard'],false)
  }else{
    if(this.plantPreviewLayer)this.plantPreviewLayer.group.visible=false
    this.setNodesVisible(['powerhouse','transformer_yard'],true)
  }
  this.requestRender()
  return true
  }
  private setNodesVisible(objectIds:string[],visible:boolean){
  for(const id of objectIds){
    const object=this.objects.find(o=>o.object_id===id)
    if(!object)continue
    const mesh=this.meshes.find(m=>m.name===object.glb_node_name)
    if(mesh)mesh.visible=visible
  }
  }
  framePlantPreview(view:'oblique'|'top'){
  if(!this.plantPreviewLayer?.group.visible)return
  const {center,radius}=this.plantPreviewLayer.bounds.getBoundingSphere(new THREE.Sphere())
  const dist=radius/Math.sin(THREE.MathUtils.degToRad(this.camera.fov/2))*1.25*Math.max(1,1/this.camera.aspect)
  const direction=view==='top'?new THREE.Vector3(0.08,1,0.16):new THREE.Vector3(0.45,0.85,0.9)
  const position=center.clone().addScaledVector(direction.normalize(),dist)
  this.hasPreviousCameraPosition=false
  this.applyCamera({position:position.toArray(),target:center.toArray()},false)
  }
  /** Show the same candidate frame as points or its occupied cube surfaces.
   * Display mode never changes the source, coordinates, or camera. */
 setVoxelLayer(points:Float32Array|null,voxelSizeM:number,mode:VoxelLayerMode='points'):VoxelLayerMode|null{
  this.disposeVoxelLayer()
  if(!points||points.length<3||!(this.renderer instanceof THREE.WebGLRenderer)){
   this.requestRender()
   return null
  }
  const shell=mode==='shell'?buildVoxelShell(points,voxelSizeM):null
  if(shell){
   const geometry=new THREE.BufferGeometry()
   geometry.setAttribute('position',new THREE.BufferAttribute(shell.positions,3))
   geometry.setAttribute('normal',new THREE.BufferAttribute(shell.normals,3))
   const material=new THREE.MeshStandardMaterial({color:0xf57228,emissive:0x722404,emissiveIntensity:0.3,roughness:0.85})
   const layer=new THREE.Mesh(geometry,material)
   layer.name='reconstruction-voxel-shell'
   this.voxelLayer=layer
   this.scene.add(layer)
  }else{
   const geometry=new THREE.BufferGeometry()
   geometry.setAttribute('position',new THREE.BufferAttribute(points,3))
   const material=new THREE.PointsMaterial({color:0xff9a3c,size:Math.max(1.5,voxelSizeM*0.55),sizeAttenuation:true,transparent:true,opacity:0.7,depthWrite:false})
   const layer=new THREE.Points(geometry,material)
   layer.name='offline-reconstruction-voxels'
   this.voxelLayer=layer
   this.scene.add(layer)
  }
  this.requestRender()
  return shell?'shell':'points'
 }
 frameVoxelLayer(){
  if(!this.voxelLayer)return
  const box=new THREE.Box3().setFromObject(this.voxelLayer)
  if(box.isEmpty())return
  const {center,radius}=box.getBoundingSphere(new THREE.Sphere())
  if(!Number.isFinite(radius))return
  const dist=Math.max(8,radius)/Math.sin(THREE.MathUtils.degToRad(this.camera.fov/2))*1.35*Math.max(1,1/this.camera.aspect)
  const direction=new THREE.Vector3(0.35,1.35,0.9).normalize()
  const position=center.clone().addScaledVector(direction,dist)
  this.hasPreviousCameraPosition=false
  this.applyCamera({position:position.toArray(),target:center.toArray()},false)
 }
 private disposeVoxelLayer(){
  if(!this.voxelLayer)return
  this.scene.remove(this.voxelLayer)
  this.voxelLayer.geometry.dispose();this.voxelLayer.material.dispose()
  this.voxelLayer=null
 }
 /** Use the sample coordinates to anchor illustrative flame particles without drawing voxels. */
 setGrowthSample(baseline:Float32Array|null,added:Float32Array|null,voxelSizeM:number,showAdded:boolean,fireParticles=false):boolean{
  if(this.disposed||!(this.renderer instanceof THREE.WebGLRenderer))return false
  this.disposeGrowthLayers()
  this.growthBaseline=baseline?.length?baseline:null
  this.growthAdded=added?.length?added:null
  this.growthVoxelSize=voxelSizeM;this.growthShowAdded=showAdded;this.growthFireParticlesEnabled=fireParticles
  if(!this.growthBaseline||voxelSizeM<=0){this.requestRender();return true}
  const group=new THREE.Group();group.name='sjk-change-effects'
  this.growthLayer=group;this.scene.add(group)
  if(this.growthSmokeEnabled)this.createSmokeLayer()
  if(this.growthFireParticlesEnabled)this.createFireParticleLayer()
  this.requestRender()
  return true
 }
 setGrowthSmokeEnabled(enabled:boolean):boolean{
  if(this.disposed||!(this.renderer instanceof THREE.WebGLRenderer)||enabled&&(!this.growthBaseline||!this.growthLayer))return false
  this.growthSmokeEnabled=enabled
  if(enabled)this.createSmokeLayer()
  else this.disposeSmokeLayer()
  this.requestRender()
  return true
 }
 setGrowthFireParticlesEnabled(enabled:boolean):boolean{
  if(this.disposed||!(this.renderer instanceof THREE.WebGLRenderer)||enabled&&(!this.growthBaseline||!this.growthLayer))return false
  this.growthFireParticlesEnabled=enabled
  if(enabled)this.createFireParticleLayer()
  else this.disposeFireParticleLayer()
  this.requestRender()
  return true
 }
 private createFireParticleLayer(){
  this.disposeFireParticleLayer()
  if(!this.growthBaseline||!this.growthLayer||!this.growthFireParticlesEnabled)return
  const source=this.growthShowAdded&&this.growthAdded?.length
   ? Float32Array.from([...this.growthBaseline,...this.growthAdded])
   : this.growthBaseline
  const sourceCount=Math.floor(source.length/3)
  if(!sourceCount)return
  const columns=new Map<string,{x:number;z:number;count:number;minY:number;maxY:number}>()
  for(let i=0;i<source.length;i+=3){
   const x=source[i]!,y=source[i+1]!,z=source[i+2]!
   const key=`${Math.round(x/this.growthVoxelSize)}:${Math.round(z/this.growthVoxelSize)}`
   const column=columns.get(key)
   if(column){column.x+=x;column.z+=z;column.count++;column.minY=Math.min(column.minY,y);column.maxY=Math.max(column.maxY,y)}
   else columns.set(key,{x,z,count:1,minY:y,maxY:y})
  }
  const columnGeometry=new THREE.CylinderGeometry(0.28,0.42,1,7,1,true)
  const columnMaterial=new THREE.MeshBasicMaterial({color:0xff5418,transparent:true,opacity:0.14,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,toneMapped:false})
  const temperatureColumns=new THREE.InstancedMesh(columnGeometry,columnMaterial,columns.size)
  temperatureColumns.name='sjk-fire-temperature-fill';temperatureColumns.frustumCulled=false;temperatureColumns.renderOrder=1
  const matrix=new THREE.Matrix4(),position=new THREE.Vector3(),scale=new THREE.Vector3(),rotation=new THREE.Quaternion()
  let columnIndex=0
  for(const column of columns.values()){
   const height=column.maxY-column.minY+this.growthVoxelSize
   position.set(column.x/column.count,(column.maxY+column.minY)/2,column.z/column.count)
   scale.set(this.growthVoxelSize*0.42,height,this.growthVoxelSize*0.42)
   matrix.compose(position,rotation,scale);temperatureColumns.setMatrixAt(columnIndex++,matrix)
  }
  temperatureColumns.instanceMatrix.needsUpdate=true
  this.fireTemperatureMesh=temperatureColumns;this.growthLayer.add(temperatureColumns)
  let seed=0xf17e
  const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296}
  const makeTexture=(flame:boolean)=>{
   const canvas=document.createElement('canvas');canvas.width=canvas.height=64
   const context=canvas.getContext('2d')
   if(context&&flame){
    context.save();context.translate(32,32);context.scale(0.78,1.2);context.translate(-32,-32)
    const shape=context.createRadialGradient(32,40,0,32,40,27)
    shape.addColorStop(0,'rgba(255,255,226,1)')
    shape.addColorStop(0.22,'rgba(255,231,123,1)')
    shape.addColorStop(0.52,'rgba(255,155,30,0.98)')
    shape.addColorStop(0.82,'rgba(245,63,12,0.72)')
    shape.addColorStop(1,'rgba(255,56,8,0)')
    context.fillStyle=shape;context.fillRect(0,0,64,64);context.restore()
    context.save();context.beginPath()
    context.moveTo(32,62);context.bezierCurveTo(8,51,17,34,24,25)
    context.bezierCurveTo(20,16,27,9,34,2);context.bezierCurveTo(34,17,49,21,48,39)
    context.bezierCurveTo(48,52,40,59,32,62);context.closePath()
    context.globalCompositeOperation='destination-in';context.fillStyle='#fff';context.fill();context.restore()
   }else if(context){
    const gradient=context.createRadialGradient(32,32,0,32,32,31)
    gradient.addColorStop(0,'rgba(255,255,232,1)')
    gradient.addColorStop(0.28,'rgba(255,221,111,0.98)')
    gradient.addColorStop(0.62,'rgba(255,126,25,0.68)')
    gradient.addColorStop(1,'rgba(255,76,10,0)')
    context.fillStyle=gradient;context.fillRect(0,0,64,64)
   }
   const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace
   return texture
  }
  const addSystem=(count:number,size:number,rise:number,speed:number,texture:THREE.Texture,flame:boolean,tint:number,opacity:number,allVoxels=false)=>{
   const anchors=new Float32Array(count*3),phases=new Float32Array(count),drifts=new Float32Array(count*2)
   for(let i=0;i<count;i++){
    const sourceIndex=(allVoxels?i:Math.floor(random()*sourceCount))*3
    const x=source[sourceIndex]!+(random()-0.5)*this.growthVoxelSize*0.16
    const z=source[sourceIndex+2]!+(random()-0.5)*this.growthVoxelSize*0.16
    anchors[i*3]=x
    anchors[i*3+1]=source[sourceIndex+1]!-this.growthVoxelSize*(flame?0.18:0)
    anchors[i*3+2]=z
    phases[i]=random()
    drifts[i*2]=allVoxels?0:(random()-0.5)*this.growthVoxelSize*(flame?0.14:0.24)
    drifts[i*2+1]=allVoxels?0:(random()-0.5)*this.growthVoxelSize*(flame?0.14:0.24)
   }
   const geometry=new THREE.BufferGeometry()
   geometry.setAttribute('position',new THREE.BufferAttribute(anchors.slice(),3))
   const material=new THREE.PointsMaterial({color:tint,size,sizeAttenuation:false,map:texture,transparent:true,opacity,alphaTest:0.012,depthWrite:false,depthTest:true,toneMapped:false,blending:THREE.AdditiveBlending})
   const points=new THREE.Points(geometry,material)
   points.name=flame?'sjk-flame-billboards':'sjk-flame-sparks';points.frustumCulled=false;points.renderOrder=2
   this.growthLayer!.add(points)
   this.fireParticleSystems.push({points,anchors,phases,drifts,rise,speed})
  }
  const flameCount=sourceCount
  const tongueCount=Math.min(3200,Math.ceil(sourceCount*0.18))
  const sparkCount=Math.min(2600,Math.ceil(sourceCount*0.12))
  const flameTexture=makeTexture(true),sparkTexture=makeTexture(false)
  addSystem(flameCount,10,0,0.55,flameTexture,true,0xff7a19,0.34,true)
  addSystem(tongueCount,12,this.growthVoxelSize*0.24,0.76,flameTexture,true,0xffb532,0.48)
  addSystem(sparkCount,3,this.growthVoxelSize*0.32,0.92,sparkTexture,false,0xffffb8,0.58)
  this.fireParticlesStartedAt=performance.now();this.updateFireParticlePositions()
 }
 private updateFireParticlePositions(){
  if(!this.fireParticleSystems.length)return
  const elapsed=(performance.now()-this.fireParticlesStartedAt)/1000
  for(const system of this.fireParticleSystems){
   const positions=system.points.geometry.getAttribute('position') as THREE.BufferAttribute
   for(let i=0;i<system.phases.length;i++){
    const cycle=(elapsed*system.speed+system.phases[i]!)%1
    const flicker=0.76+0.24*Math.sin(elapsed*9+i*2.7)
    positions.setXYZ(i,
     system.anchors[i*3]!+system.drifts[i*2]!*Math.sin(elapsed*3.6+i),
     system.anchors[i*3+1]!+cycle*system.rise*flicker,
     system.anchors[i*3+2]!+system.drifts[i*2+1]!*Math.cos(elapsed*3.1+i*0.7))
   }
   positions.needsUpdate=true
  }
 }
 private disposeFireParticleLayer(){
  const textures=new Set<THREE.Texture>()
  if(this.fireTemperatureMesh){
   this.fireTemperatureMesh.parent?.remove(this.fireTemperatureMesh)
   this.fireTemperatureMesh.geometry.dispose();this.fireTemperatureMesh.material.dispose()
   this.fireTemperatureMesh=null
  }
  for(const system of this.fireParticleSystems){
   system.points.parent?.remove(system.points)
   system.points.geometry.dispose()
   if(system.points.material.map)textures.add(system.points.material.map)
   system.points.material.dispose()
  }
  for(const texture of textures)texture.dispose()
  this.fireParticleSystems=[]
 }
 private createSmokeLayer(){
  this.disposeSmokeLayer()
  if(!this.growthBaseline||!this.growthLayer||!this.growthSmokeEnabled)return
  const points=this.growthShowAdded&&this.growthAdded
   ? Float32Array.from([...this.growthBaseline,...this.growthAdded])
   : this.growthBaseline
  const count=Math.min(520,Math.max(360,Math.ceil(points.length/3*0.03)))
  let topY=-Infinity,minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity,minY=Infinity
  for(let i=0;i<points.length;i+=3){
   const px=points[i]!,py=points[i+1]!,pz=points[i+2]!
   topY=Math.max(topY,py);minY=Math.min(minY,py)
   minX=Math.min(minX,px);maxX=Math.max(maxX,px);minZ=Math.min(minZ,pz);maxZ=Math.max(maxZ,pz)
  }
  const sourceCount=points.length/3
  let seed=0x51a7
  const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/4294967296}
  const positions=new Float32Array(count*3),anchors=new Float32Array(count*3),phases=new Float32Array(count),drifts=new Float32Array(count*2)
  const driftX=Math.max(this.growthVoxelSize*5,(maxX-minX)*0.85)
  const driftZ=Math.max(this.growthVoxelSize*5,(maxZ-minZ)*0.85)
  for(let i=0;i<count;i++){
   const sourceIndex=Math.floor(random()*sourceCount)*3
   anchors[i*3]=points[sourceIndex]!
   anchors[i*3+1]=topY+this.growthVoxelSize
   anchors[i*3+2]=points[sourceIndex+2]!
   positions[i*3]=anchors[i*3]!
   positions[i*3+1]=anchors[i*3+1]!
   positions[i*3+2]=anchors[i*3+2]!
   phases[i]=random();drifts[i*2]=(random()-0.5)*driftX;drifts[i*2+1]=(random()-0.5)*driftZ
  }
  const geometry=new THREE.BufferGeometry()
  geometry.setAttribute('position',new THREE.BufferAttribute(positions,3))
  const textureCanvas=document.createElement('canvas');textureCanvas.width=textureCanvas.height=32
  const textureContext=textureCanvas.getContext('2d')
  if(textureContext){
   const gradient=textureContext.createRadialGradient(16,16,1,16,16,16)
   gradient.addColorStop(0,'rgba(255,255,255,0.68)');gradient.addColorStop(0.42,'rgba(255,255,255,0.31)');gradient.addColorStop(0.82,'rgba(255,255,255,0.04)');gradient.addColorStop(1,'rgba(255,255,255,0)')
   textureContext.fillStyle=gradient;textureContext.fillRect(0,0,32,32)
  }
  const texture=new THREE.CanvasTexture(textureCanvas)
  const material=new THREE.PointsMaterial({color:0x484b50,size:76,sizeAttenuation:false,map:texture,transparent:true,opacity:0.14,alphaTest:0.012,depthWrite:false,depthTest:true,toneMapped:false})
  const smoke=new THREE.Points(geometry,material);smoke.name='sjk-smoke-demo';smoke.frustumCulled=false
  this.smokePoints=smoke;this.smokeAnchors=anchors;this.smokePhases=phases;this.smokeDrifts=drifts;this.smokeBaseY=topY+this.growthVoxelSize;this.smokeMaxRise=Math.max(80,topY-minY+56);this.smokeStartedAt=performance.now();this.growthLayer.add(smoke)
  this.updateSmokePositions()
 }
 private updateSmokePositions(){
  const smoke=this.smokePoints
  if(!smoke)return
  const positions=smoke.geometry.getAttribute('position') as THREE.BufferAttribute
  const elapsed=(performance.now()-this.smokeStartedAt)/1000,count=this.smokePhases.length
  for(let i=0;i<count;i++){
   const rise=(elapsed*0.55+this.smokePhases[i]!*this.smokeMaxRise)%this.smokeMaxRise
   const spread=0.12+rise/this.smokeMaxRise*0.9
   positions.setXYZ(i,this.smokeAnchors[i*3]!+this.smokeDrifts[i*2]!*spread,this.smokeBaseY+rise,this.smokeAnchors[i*3+2]!+this.smokeDrifts[i*2+1]!*spread)
  }
  positions.needsUpdate=true
 }
 private disposeSmokeLayer(){
  if(!this.smokePoints)return
  this.smokePoints.parent?.remove(this.smokePoints);this.smokePoints.geometry.dispose();this.smokePoints.material.map?.dispose();this.smokePoints.material.dispose();this.smokePoints=null
  this.smokeAnchors=new Float32Array();this.smokePhases=new Float32Array();this.smokeDrifts=new Float32Array()
 }
 private disposeGrowthLayers(){
  this.disposeSmokeLayer()
  this.disposeFireParticleLayer()
  if(this.growthLayer){
   this.scene.remove(this.growthLayer);this.growthLayer=null
  }
 }
 clearGrowthSample(){
  this.growthSmokeEnabled=false;this.growthFireParticlesEnabled=false;this.disposeGrowthLayers();this.growthBaseline=null;this.growthAdded=null;this.growthShowAdded=false;this.requestRender()
 }
 frameGrowthSample(){
  if(!this.growthBaseline)return
  const box=new THREE.Box3()
  const points=this.growthShowAdded&&this.growthAdded?Float32Array.from([...this.growthBaseline,...this.growthAdded]):this.growthBaseline
  for(let i=0;i<points.length;i+=3)box.expandByPoint(new THREE.Vector3(points[i]!,points[i+1]!,points[i+2]!))
  // Include the plant camera's target so the close-up keeps both the fire area
  // and the existing facility in view; no model or root transform is changed.
  const plantCamera=this.profile?.cameras.plant
  if(plantCamera)box.expandByPoint(new THREE.Vector3(...plantCamera.target))
  if(box.isEmpty())return
  const center=box.getCenter(new THREE.Vector3()),radius=box.getBoundingSphere(new THREE.Sphere()).radius
  const dist=Math.max(20,radius)/Math.sin(THREE.MathUtils.degToRad(this.camera.fov/2))*1.32*Math.max(1,1/this.camera.aspect)
  const direction=plantCamera
   ? new THREE.Vector3(...plantCamera.position).sub(new THREE.Vector3(...plantCamera.target)).normalize()
   : new THREE.Vector3(0.38,0.95,0.9).normalize()
  this.hasPreviousCameraPosition=false
  this.applyCamera({position:center.clone().addScaledVector(direction,dist).toArray(),target:center.toArray()},false)
 }
 /** Focus the observed surface from the capture side, so a ridge is less likely
  * to hide it. An explicit focus may relocate the camera past the orbit sweep. */
 frameFlame(){
  if(!this.flameMesh||!this.flameCapturePosition)return
  const box=new THREE.Box3().setFromObject(this.flameMesh)
  const center=box.getCenter(new THREE.Vector3())
  const offset=this.flameCapturePosition.clone().sub(center)
  const radius=box.getBoundingSphere(new THREE.Sphere()).radius
  const dist=radius/Math.sin(THREE.MathUtils.degToRad(this.camera.fov/2))*1.25*Math.max(1,1/this.camera.aspect)
  if(offset.lengthSq()===0)return
  this.camera.position.copy(center).add(offset.setLength(Math.min(offset.length(),dist)))
  this.controls.target.copy(center)
  this.hasPreviousCameraPosition=false
  this.controls.update();this.requestRender()
 }
 setFlameEstimate(estimate:BackendFlameEstimate|null){
  this.disposeFlameEstimate()
  if(estimate&&this.profile?.asset?.sha256===estimate.glb_sha256&&this.renderer instanceof THREE.WebGLRenderer){
   const geometry=new THREE.BufferGeometry()
   geometry.setAttribute('position',new THREE.Float32BufferAttribute(estimate.vertices.flat(),3))
   geometry.setIndex(estimate.triangles.flat())
   geometry.setAttribute('uv',new THREE.Float32BufferAttribute(estimate.uv.flat(),2))
   const material=new THREE.MeshBasicMaterial({side:THREE.DoubleSide,transparent:true,opacity:0.96,depthWrite:false,toneMapped:false})
   const mesh=new THREE.Mesh(geometry,material)
   mesh.name='observed-flame-section'
   mesh.visible=false
   this.flameMesh=mesh
   this.flameCapturePosition=new THREE.Vector3(...estimate.camera_xyz_m)
   this.scene.add(mesh)
   const texture=new THREE.TextureLoader().load(`data:image/png;base64,${estimate.texture_png_base64}`,()=>{
    if(this.flameMesh!==mesh)return // a newer observation or unmount disposed it
    mesh.visible=true
    this.requestRender()
   },undefined,()=>{
    if(this.flameMesh!==mesh)return
    // The solid color still follows the same derived outline if decoding fails.
    material.map=null;texture.dispose();material.color.setHex(0xff912d);material.needsUpdate=true
    mesh.visible=true;this.requestRender()
   })
   texture.colorSpace=THREE.SRGBColorSpace
   material.map=texture
  }
  this.requestRender()
 }
 private disposeFlameEstimate(){
  if(!this.flameMesh)return
  this.scene.remove(this.flameMesh)
  this.flameMesh.geometry.dispose()
  this.flameMesh.material.map?.dispose()
  this.flameMesh.material.dispose()
  this.flameMesh=null;this.flameCapturePosition=null
 }
 /** 相机对准当前火区覆盖层（不改动几何坐标，仅取景）。 */
 frameFire(){
  if(!this.fireOverlay)return
  const box=new THREE.Box3().setFromObject(this.fireOverlay)
  if(box.isEmpty())return
  const size=box.getSize(new THREE.Vector3())
  box.expandByScalar(Math.max(size.length()*0.2,40))
  const center=box.getCenter(new THREE.Vector3())
  const radius=box.getBoundingSphere(new THREE.Sphere()).radius
  const fov=this.camera.fov*Math.PI/180
  const dist=(radius/Math.sin(fov/2))*1.25*Math.max(1,1/this.camera.aspect)
  const dir=new THREE.Vector3(0.5,0.85,1).normalize()
  this.camera.position.copy(center.clone().addScaledVector(dir,dist))
  this.controls.target.copy(center);this.camera.updateProjectionMatrix();this.controls.update();this.requestRender()
 }
 /** E3.1 开发态本地落点核验：按 unity_world_to_glb 转 P5/P6，只对地形网格做垂直射线检测。
 *  不改变模型、不叠火区；仅返回转换点/命中点/残差供开发界面展示。 */
runLocalRegistrationCheck(): LocalRegistrationPointResult[] {
  const terrain = this.meshes.find((m) => m.name === TERRAIN_MESH_NAME)
  if (!terrain) return []
  const m = UNITY_WORLD_TO_GLB.flat()
  const matrix = new THREE.Matrix4().set(
    m[0], m[1], m[2], m[3],
    m[4], m[5], m[6], m[7],
    m[8], m[9], m[10], m[11],
    m[12], m[13], m[14], m[15],
  )
  const raycaster = new THREE.Raycaster()
  const down = new THREE.Vector3(0, -1, 0)
  const results: LocalRegistrationPointResult[] = []
  for (const cp of CONTROL_POINTS) {
    const glb = new THREE.Vector3(...cp.unity_world_xyz).applyMatrix4(matrix)
    const expected = new THREE.Vector3(...cp.expected_glb_xyz)
    const origin = new THREE.Vector3(glb.x, glb.y + 4000, glb.z)
    raycaster.set(origin, down)
    raycaster.far = 8000
    const hit = raycaster.intersectObject(terrain, false)[0] ?? null
    const xReversed: boolean | null =
      cp.id === 'P6' ? Math.abs(glb.x - (-cp.unity_mesh_local_xyz[0])) < 1e-6 : null
    results.push({
      id: cp.id,
      unity_world_xyz: cp.unity_world_xyz,
      converted_glb_xyz: [glb.x, glb.y, glb.z],
      expected_glb_xyz: cp.expected_glb_xyz,
      matrix_residual_m: glb.distanceTo(expected),
      hit_glb_xyz: hit ? [hit.point.x, hit.point.y, hit.point.z] : null,
      raycast_residual_m: hit ? glb.distanceTo(hit.point) : null,
      x_axis_reversed: xReversed,
    })
  }
  return results
}
select(id:string|null,focus=false){
  if(this.selectedBox){this.scene.remove(this.selectedBox);this.selectedBox.geometry.dispose();(this.selectedBox.material as THREE.Material).dispose();this.selectedBox=null}
  const object=this.objects.find(o=>o.object_id===id)??null
  if(object){const mesh=this.meshes.find(o=>o.name===object.glb_node_name)
   if(mesh&&object.object_id!=='terrain'){this.selectedBox=new THREE.BoxHelper(mesh,0x6affd2);this.scene.add(this.selectedBox)}
   if(focus){if(object.object_id==='terrain')this.frame('whole_terrain');else{
    const target=new THREE.Vector3(...object.focus_local_xyz_m),bounds=new THREE.Box3(new THREE.Vector3(...object.bounds_local_xyz_m[0]),new THREE.Vector3(...object.bounds_local_xyz_m[1]))
    const length=Math.max(bounds.getSize(new THREE.Vector3()).length()*1.8,180)*Math.max(1,1/this.camera.aspect)
    this.camera.position.copy(target.clone().add(new THREE.Vector3(1,0.7,1).normalize().multiplyScalar(length)));this.controls.target.copy(target);this.controls.update()
   }}
  }
  this.callback.selected(object);this.requestRender()
 }
 setReferenceMarkers(markers:ReferenceMarker[]){
  this.disposeReferenceMarkers()
  if(!markers.length||!this.profile?.capabilities.reference_markers)return
  this.referenceMarkers=new THREE.Group();this.referenceMarkers.name='reference-markers'
  const color=0x6affd2
  for(const m of markers){
   const [x,y,z]=m.local_xyz_m
   const sphere=new THREE.Mesh(new THREE.SphereGeometry(22,16,16),new THREE.MeshBasicMaterial({color}))
   sphere.position.set(x,y,z);this.referenceMarkers.add(sphere)
   const lineGeo=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x,m.surface_y_m,z),new THREE.Vector3(x,y,z)])
   const line=new THREE.Line(lineGeo,new THREE.LineBasicMaterial({color,transparent:true,opacity:0.6}))
   this.referenceMarkers.add(line)
  }
  this.scene.add(this.referenceMarkers);this.requestRender()
 }
 private disposeReferenceMarkers(){
  if(this.referenceMarkers){
   this.referenceMarkers.traverse(o=>{if(o instanceof THREE.Mesh||o instanceof THREE.Line){o.geometry.dispose();for(const m of Array.isArray(o.material)?o.material:[o.material])m.dispose()}})
   this.scene.remove(this.referenceMarkers);this.referenceMarkers=null
  }
 }
 /** 实际三角面高度采样：按地形网格真实索引/三角面做重心插值，而非角点双线性。
  * 采样失败或超出地形范围返回 null，绝不静默用 y=0 代替。 */
 private sampleTerrainHeight(x:number,z:number):number|null{
  const mesh=this.terrainMesh
  if(!mesh)return null
  const pos=mesh.geometry.getAttribute('position') as THREE.BufferAttribute
  const positions=pos.array as ArrayLike<number>
  const indices=mesh.geometry.index?mesh.geometry.index.array as ArrayLike<number>:null
  return sampleHeightOnTerrain(x,z,positions,indices)
 }
 /** 沿地形采样的闭合轮廓（线环）。任一点采样失败则整环返回 null，交由上层提示。 */
 private buildFireOutline(ring:FireRing,offset:number,color:THREE.Color):THREE.Line|null{
  const pts=ring.ring_xz,points:THREE.Vector3[]=[]
  const MAX_SEG=25
  for(let i=0;i<pts.length-1;i++){
   const [x1,z1]=pts[i]!,[x2,z2]=pts[i+1]!
   const steps=Math.max(1,Math.ceil(Math.hypot(x2-x1,z2-z1)/MAX_SEG))
   for(let s=0;s<steps;s++){
    const t=s/steps,x=x1+(x2-x1)*t,z=z1+(z2-z1)*t
    const y=this.sampleTerrainHeight(x,z)
    if(y===null)return null
    points.push(new THREE.Vector3(x,y+offset,z))
   }
  }
  const [fx,fz]=pts[0]!,fy=this.sampleTerrainHeight(fx,fz)
  if(fy===null)return null
  points.push(new THREE.Vector3(fx,fy+offset,fz))
  const geo=new THREE.BufferGeometry().setFromPoints(points)
  return new THREE.Line(geo,new THREE.LineBasicMaterial({color,transparent:true,opacity:0.95}))
 }
 /** 贴地火区覆盖层：闭合轮廓沿实际地形三角面采样（本轮停用不准确的质心透明填充）。
   * 绝不改写原几何/根变换；清空/替换/失败均安排重绘，成功或清空后清除失效的 overlayIssue。 */
 setFirePatches(patches:ActiveFirePatch[]){
  if(this.disposed)return
  if(!this.profile?.capabilities.fire_patch_overlay){this.pendingFirePatches=null;return}
  if(!this.terrainMesh){this.pendingFirePatches=patches.length?patches:null;return}
  this.pendingFirePatches=null
  this.disposeFireOverlay()
  this.requestRender() // 场景内容已变（覆盖层被移除），立即重绘
  if(patches.length===0){this.callback.overlayIssue?.(null);return}
  const group=new THREE.Group();group.name='fire-overlay'
  const issues:string[]=[]
  for(const p of patches){
   const color=fireColor(p.level,p.intensity)
   for(const ring of p.rings){
    const line=this.buildFireOutline(ring,ring.ground_offset_m??0.5,color)
    if(line)group.add(line);else issues.push(`patch ${p.patch_id} 轮廓采样失败或超出地形范围`)
   }
  }
  if(group.children.length===0){
   this.callback.overlayIssue?.(issues.length?issues.join('；'):'火区覆盖层无可显示轮廓')
   return
  }
  this.fireOverlay=group
  this.scene.add(this.fireOverlay)
  this.callback.overlayIssue?.(issues.length?issues.join('；'):null)
  this.requestRender()
 }
 private disposeFireOverlay(){
  if(this.fireOverlay){
   this.fireOverlay.traverse(o=>{if(o instanceof THREE.Mesh||o instanceof THREE.Line){o.geometry.dispose();const m=o.material;if(Array.isArray(m))m.forEach(x=>x.dispose());else m.dispose()}})
   this.scene.remove(this.fireOverlay);this.fireOverlay=null
  }
 }
 dispose(){
  if(this.disposed)return;this.disposed=true;this.abort.abort();cancelAnimationFrame(this.rafId)
  this.resizeObserver.disconnect();this.controls.removeEventListener('change',this.requestRender);this.controls.dispose()
  this.renderer.domElement.removeEventListener('pointerdown',this.onPointerDown);this.renderer.domElement.removeEventListener('pointerup',this.onPointerUp)
  if(this.selectedBox){this.selectedBox.geometry.dispose();(this.selectedBox.material as THREE.Material).dispose()}
  if(this.gridLayer){this.scene.remove(this.gridLayer.group);this.gridLayer.dispose();this.gridLayer=null}
  if(this.plantPreviewLayer){this.scene.remove(this.plantPreviewLayer.group);this.plantPreviewLayer.dispose();this.plantPreviewLayer=null}
  this.disposeGrowthLayers()
  if(this.root)releaseModel(this.root)
  this.disposeFireOverlay();this.disposeFlameEstimate();this.disposeVoxelLayer();this.disposeReferenceMarkers();this.terrainMesh=null;this.pendingFirePatches=null
  this.renderer.dispose();this.renderer.forceContextLoss();this.renderer.domElement.remove();this.meshes=[];this.objects=[];this.root=null;this.profile=null
 }
}

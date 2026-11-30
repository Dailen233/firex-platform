import { writeFile, stat, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const cdpBase = 'http://127.0.0.1:9332'
const outDir = path.resolve('evidence/2026-11-30-sjk-change-smoke')
const pageTarget = (await fetch(`${cdpBase}/json`).then(r => r.json())).find(x => x.type === 'page')
if (!pageTarget) throw new Error('本机预览页没有打开。')
const browserInfo = await fetch(`${cdpBase}/json/version`).then(r => r.json())
function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  return new Promise((resolve, reject) => {
    ws.onopen = () => {
      let seq = 0
      const pending = new Map()
      ws.onmessage = e => {
        const m = JSON.parse(e.data)
        if (m.id && pending.has(m.id)) {
          const p = pending.get(m.id); pending.delete(m.id)
          m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result)
        }
      }
      resolve({
        ws,
        call(method, params = {}) {
          const id = ++seq
          return new Promise((res, rej) => { pending.set(id, {resolve: res, reject: rej}); ws.send(JSON.stringify({id, method, params})) })
        },
      })
    }
    ws.onerror = reject
  })
}
const page = await connect(pageTarget.webSocketDebuggerUrl)
const browser = await connect(browserInfo.webSocketDebuggerUrl)
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function evaluate(expression) {
  const r = await page.call('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true, userGesture: true})
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result?.value
}
async function capture() {
  return (await page.call('Page.captureScreenshot', {format: 'jpeg', quality: 82, fromSurface: true})).data
}
async function waitFor(expr, label) {
  const until = Date.now() + 45000
  while (Date.now() < until) {
    if (await evaluate(expr)) return
    await sleep(300)
  }
  throw new Error(`等待页面状态超时：${label}`)
}
await page.call('Page.enable')
await page.call('Runtime.enable')
await page.call('Page.navigate', {url: 'http://127.0.0.1:4179/#/scene/sjk_hydropower_sim_v0_1?province=510000&plant=GEM_HYDRO_SHUANGJIANGKOU'})
await waitFor(`document.querySelector('.change-panel .focus-action') && document.querySelector('.revision-switch button')`, '样例加载')
const samples = []
async function captureBlock(count) {
  for (let i = 0; i < count; i++) {
    const image = await capture()
    samples.push(image)
    await sleep(200)
  }
}
await evaluate(`document.querySelector('.change-panel .focus-action').click()`)
await sleep(1000)
const shotA = await capture(); await writeFile(path.join(outDir, 'state-a-16.99s.jpg'), Buffer.from(shotA, 'base64'))
await captureBlock(11)
await evaluate(`document.querySelectorAll('.revision-switch button')[1].click()`)
await waitFor(`document.body.innerText.includes('15,270') && document.body.innerText.includes('2,380')`, '第二批差集')
await sleep(500)
const shotB = await capture(); await writeFile(path.join(outDir, 'state-b-18.53s.jpg'), Buffer.from(shotB, 'base64'))
await captureBlock(14)
await evaluate(`document.querySelector('.smoke-action').click()`)
await waitFor(`document.querySelector('.smoke-action')?.getAttribute('aria-pressed')==='true'`, '烟雾开启')
await sleep(500)
const shotSmokeOn = await capture(); await writeFile(path.join(outDir, 'state-smoke-on.jpg'), Buffer.from(shotSmokeOn, 'base64'))
await captureBlock(19)
await evaluate(`document.querySelector('.smoke-action').click()`)
await waitFor(`document.querySelector('.smoke-action')?.getAttribute('aria-pressed')==='false'`, '烟雾关闭')
await sleep(300)
const shotSmokeOff = await capture(); await writeFile(path.join(outDir, 'state-smoke-off.jpg'), Buffer.from(shotSmokeOff, 'base64'))
await captureBlock(9)
const pageSummary = await evaluate(`({text:document.querySelector('.change-panel')?.innerText,canvas:[...document.querySelectorAll('canvas')].map(c=>[c.width,c.height])})`)

try { await unlink(path.join(outDir, 'FireX-双江口批次新增与烟雾示意.webm')) } catch {}
await browser.call('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: outDir, eventsEnabled: true})
const htmlPath = path.join(outDir, '_recording.html')
const imageData = samples.map(x => `data:image/jpeg;base64,${x}`)
const html = `<!doctype html><meta charset="utf-8"><title>Fire-X local recording</title><canvas id="c" width="1600" height="900"></canvas><script>
const frames=${JSON.stringify(imageData)};
window.recordDemo=async()=>{
 const c=document.querySelector('#c'),ctx=c.getContext('2d');
 const imgs=await Promise.all(frames.map(src=>new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=reject;i.src=src})));
 const stream=c.captureStream(5);
 const mime=MediaRecorder.isTypeSupported('video/webm;codecs=vp9')?'video/webm;codecs=vp9':'video/webm;codecs=vp8';
 const recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:2500000});
 const chunks=[];recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
 const stopped=new Promise(resolve=>recorder.onstop=resolve);recorder.start();
 for(const img of imgs){ctx.drawImage(img,0,0,c.width,c.height);await new Promise(r=>setTimeout(r,200))}
 recorder.stop();await stopped;stream.getTracks().forEach(t=>t.stop());
 const blob=new Blob(chunks,{type:mime});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='FireX-双江口批次新增与烟雾示意.webm';document.body.appendChild(a);a.click();a.remove();
 window.recordResult={frames:imgs.length,mime,size:blob.size,durationSeconds:imgs.length/5};return window.recordResult;
};</script>`
await writeFile(htmlPath, html, 'utf8')
await page.call('Page.navigate', {url: pathToFileURL(htmlPath).href})
await waitFor(`document.readyState==='complete' && !!window.recordDemo`, '录屏编码页面')
const result = await evaluate(`recordDemo()`)
const videoPath = path.join(outDir, 'FireX-双江口批次新增与烟雾示意.webm')
let downloaded = false
for (let i = 0; i < 80; i++) { if (existsSync(videoPath)) { const s = await stat(videoPath); if (s.size > 10000) { downloaded = true; break } } await sleep(250) }
if (!downloaded) throw new Error(`浏览器未完成视频下载。编码结果：${JSON.stringify(result)}`)
await unlink(htmlPath)
console.log(JSON.stringify({pageSummary, recording: result, downloaded: videoPath, fileBytes: (await stat(videoPath)).size}, null, 2))
page.ws.close();browser.ws.close()

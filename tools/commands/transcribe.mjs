// transcribe —— 「鱼的耳朵」：把视频的**声音**转成她能读的字
//
// 用法: node transcribe.mjs <BV> [--model small] [--out 目录] [--print 30] [--keep-wav]
//
// 流程: 找到那条视频的 mp4（没找到就提示先 watch-video）→ ffmpeg 抽 16k 单声道 wav
//       → 本地 faster-whisper（small，int8，CPU）→ 文本落盘 + 打印前 N 行
//
// 缓存: <out>/<BV>-audio.txt 已存在且比 mp4 新 → 直接复用（不重复跑）
// 依赖: D:\养鱼\tools\whisper-env（python）+ hf-cache（small 模型），全本地、0 元
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { dshPath } from '../lib/paths.mjs'

const argv = process.argv.slice(2)
const bvid = argv.find((a) => /^BV[0-9A-Za-z]+$/.test(a)) || argv.find((a) => !a.startsWith('--'))
if (!bvid) {
  console.error('用法: node transcribe.mjs <BV> [--model small] [--out 目录] [--print 30]')
  process.exit(2)
}
const opt = {}
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith('--')) opt[argv[i].slice(2)] = argv[i + 1]?.startsWith('--') ? true : argv[++i] ?? true
}

const FFMPEG = dshPath('bili-whale', 'bin', 'ffmpeg.exe')
const HOME = process.env.USERPROFILE || process.env.HOME || '/'
const VENV_PY = 'D:/养鱼/tools/whisper-env/Scripts/python.exe'
const WHISPER_PY = 'D:/养鱼/tools/whisper-cli.py'
const HF_HOME = 'D:/养鱼/tools/hf-cache'
const VIDEO_DIR = dshPath('shots', 'video')
// 2026-12-21：~/.dsh/shots/text 写不进去（沙箱 ACL），改写到工作区下
const OUT_DIR = typeof opt.out === 'string' ? opt.out : 'D:/养鱼/transcripts'
const MODEL = typeof opt.model === 'string' ? opt.model : 'small'
const PRINT_LINES = Math.max(1, Number(opt.print) || 30)

function die(msg, code = 2) { console.error(msg); process.exit(code) }

// 1) 找 mp4
if (!fs.existsSync(VIDEO_DIR)) die('还没有下载过视频（先跑 watch-video ' + bvid + '）')
const mp4 = fs.readdirSync(VIDEO_DIR)
  .filter((f) => f.startsWith(bvid) && f.toLowerCase().endsWith('.mp4'))
  .map((f) => path.join(VIDEO_DIR, f))
  .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
if (!mp4) die('没找到 ' + bvid + ' 的 mp4（先跑 watch-video ' + bvid + '）')

fs.mkdirSync(OUT_DIR, { recursive: true })
const txt = path.join(OUT_DIR, bvid + '-audio.txt')
const wav = path.join(OUT_DIR, bvid + '-audio.wav')

// 2) 缓存：比视频新就直接用
if (fs.existsSync(txt) && fs.statSync(txt).mtimeMs >= fs.statSync(mp4).mtimeMs && !opt.force) {
  const t = fs.readFileSync(txt, 'utf8').trim()
  if (t) {
    console.log(`（复用上一次的转写：${bvid}，${t.length} 字）`)
    console.log(t.split('\n').slice(0, PRINT_LINES).join('\n'))
    process.exit(0)
  }
}

// 3) 抽音轨
const ff = spawnSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', mp4, '-vn', '-ac', '1', '-ar', '16000', wav], { encoding: 'utf8', timeout: 300000 })
if (ff.status !== 0 || !fs.existsSync(wav)) {
  die('抽音轨失败：' + String(ff.stderr || ff.error?.message || '').slice(0, 300), 3)
}

// 4) 转写
const env = { ...process.env, HF_HOME, HF_ENDPOINT: 'https://hf-mirror.com', PYTHONIOENCODING: 'utf-8' }
const py = spawnSync(VENV_PY, [WHISPER_PY, wav, txt, MODEL, 'zh'], { encoding: 'utf8', timeout: 1800000, env })
if (py.status !== 0) {
  die('转写失败（退出 ' + py.status + '）：' + String(py.stderr || py.stdout || '').slice(-400), 3)
}
let info = null
try { info = JSON.parse(String(py.stdout || '').trim().split('\n').pop()) } catch {}

if (!opt['keep-wav']) { try { fs.rmSync(wav, { force: true }) } catch {} }

const text = fs.existsSync(txt) ? fs.readFileSync(txt, 'utf8').trim() : ''
if (!text) die('转写结果为空（这条大概只有音乐/噪音，或者没声音）', 1)

console.log(`已转写 ${bvid}：${text.length} 字` + (info?.audio_sec ? `（音频 ${info.audio_sec} 秒）` : '') + ` → ${txt}`)
console.log('---')
console.log(text.split('\n').slice(0, PRINT_LINES).join('\n'))

<script setup>
import { ref, reactive, nextTick, onBeforeUnmount, onMounted } from 'vue'
import { Game } from './game/Game.js'
import { planetTextureSet } from './game/PlanetTextures.js'
import Hud from './components/Hud.vue'
import DialogueBox from './components/DialogueBox.vue'
import IntroScreen from './components/IntroScreen.vue'
import PauseMenu from './components/PauseMenu.vue'
import EndScreen from './components/EndScreen.vue'

const canvas = ref(null)
const screen = ref('intro')
let game = null

const state = reactive({
  hull: 100,
  heat: 34,
  fuel: 100,
  radiation: 0,
  speed: 0,
  speedKms: 0,
  throttle: 0,
  assist: true,
  boosting: false,
  angularSpeed: 0,
  distAU: 0,
  cme: 0,
  objective: '系统重启中',
  objectiveSub: '正在恢复姿态控制供电…',
  progress: { n: 0, total: 3 },
  markers: [],
  alerts: [],
  orbitMap: null,
  starMap: null,
  aim: null,
  flash: 0,
  dialogueSeq: 0,
  log: [],
  camMode: 'chase',
  locked: false,
  mouseMode: 'hover',
  lockFailed: false,
  finished: false,
  result: '',
  missionDays: 0,
  mapT: 0,
  mapMode: 'local',
  cruise: false,
  dev: false,
    ore: 0,
  warp: { phase: 'idle', charge: 0, cooldown: 0, target: '', targetHip: '', targetSky: '', targetRealLy: 0, targetLy: 0, range: 535, ready: true },
  nearestStar: null,
  visited: 0,
  totalStars: 22,
  jumps: 0,
  skirmish: { active: false },
  skirmishKills: 0,
  heading: null,
  mining: null,
  starSystem: null,
  sector: null,
  lastFlare: null,
  cmeActive: false,
  velScreen: null
})

const dlg = reactive({ speaker: 'ORPHEUS', text: '', seq: 0 })

async function startGame () {
  screen.value = 'playing'
  await nextTick()
  // 让按钮失焦：否则空格会被浏览器当成"再次点击开始"，一按跃迁就把游戏重置
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur()
  if (game) {
    game.restart()
    game.resume()
    return
  }
  game = new Game(canvas.value, state, {
    onDialogue: (speaker, text, seq) => {
      dlg.speaker = speaker
      dlg.text = text
      dlg.seq = seq
    },
    onPause: () => {
      if (screen.value === 'playing') {
        screen.value = 'paused'
        game.pause()
      } else if (screen.value === 'paused') {
        resume()
      }
    },
    onFinish: (type) => {
      setTimeout(() => {
        if (screen.value === 'ending') return
        screen.value = 'ending'
        if (game) game.pause()
      }, 1500)
    }
  })
  game.start()
  if (typeof window !== 'undefined') window.__game = game
}

function resume () {
  if (!game) return
  screen.value = 'playing'
  game.resume()
}

function restart () {
  if (!game) return
  screen.value = 'playing'
  dlg.text = ''
  dlg.seq++
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur()
  game.restart()
  game.resume()
}

onMounted(() => {
  // 介绍页展示期间就把行星纹理烘出来，避免点「开始」时卡住
  const warm = () => { try { planetTextureSet() } catch (e) { console.warn(e) } }
  if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout: 900 })
  else setTimeout(warm, 260)
})

onBeforeUnmount(() => {
  if (game) game.dispose()
})
</script>

<template>
  <div class="app">
    <canvas ref="canvas" class="scene"></canvas>
    <div class="vignette"></div>
    <div class="flash-overlay" :style="{ opacity: state.flash * 0.55 }"></div>

    <template v-if="screen !== 'intro'">
      <Hud v-if="screen === 'playing' || screen === 'paused'" :s="state"
         @pick-star="(st) => game && game.setHeadingFromMap(st)"
         @map-jump="() => game && game.starMapJump()"
         @map-close="() => game && game.closeMap()" />
      <DialogueBox
        v-if="screen === 'playing' || screen === 'paused'"
        :speaker="dlg.speaker"
        :text="dlg.text"
        :seq="dlg.seq"
      />
    </template>

    <IntroScreen v-if="screen === 'intro'" @start="startGame" />
    <PauseMenu v-if="screen === 'paused'" @resume="resume" @restart="restart" />
    <EndScreen v-if="screen === 'ending'" :result="state.result" @restart="restart" />
  </div>
</template>
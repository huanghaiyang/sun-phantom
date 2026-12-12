<script setup>
import { ref } from 'vue'

const emit = defineEmits(['start'])
const loading = ref(false)

function begin () {
  loading.value = true
  setTimeout(() => emit('start'), 260)
}
</script>

<template>
  <div class="screen">
    <div class="screen-inner">
      <div class="kicker">Helios Program · Mission 07</div>
      <h1 class="title">日冕幽灵</h1>
      <div class="title-en">S U N &nbsp; P H A N T O M</div>

      <p class="crawl">
        2147 年，深空漫游第 320 天。<br />
        测绘船<b>「珀耳塞福涅号」</b>在银河盘面上漂流，主计算机只剩三分之一。<br />
        三百二十天前，太阳从所有星图上<span class="em">消失了</span> —— 不是熄灭，是没了。
        黄道还在，行星还在，中心是空的。<br />
        可每个夜班，舷窗外都有一颗太阳。它没有视差，不随时间移动，<b>它跟着你</b>。<br />
        你有整整一个星系可以开。按住空格把船扔到下一颗恒星，或者关掉引擎，看着星带从舷窗外流过。
      </p>

      <div class="meta-row">
        <span>真实开普勒轨道</span>
        <span>银河系自由漫游</span>
        <span>跃迁 / 巡航推进</span>
      </div>

      <div class="divider"></div>

      <button class="btn" @click="begin" :disabled="loading">
        {{ loading ? '正在唤醒…' : '进入深空' }}
      </button>

      <div class="meta-row" style="margin-top: 34px; margin-bottom: 0; font-size: 9.5px;">
        <span>WASD / 鼠标 操控</span>
        <span>C 巡航 · SPACE 跃迁</span>
        <span>M 星图 · ESC 暂停</span>
      </div>
    </div>
  </div>
</template>
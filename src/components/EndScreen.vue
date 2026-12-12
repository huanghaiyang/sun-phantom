<script setup>
import { computed } from 'vue'

const props = defineProps({
  result: { type: String, default: 'returned' }
})
const emit = defineEmits(['restart'])

const title = computed(() => ({
  returned: 'TRANSMISSION SENT',
  embraced: 'SIGNAL MERGED',
  lost: 'SIGNAL LOST'
}[props.result] || 'TRANSMISSION SENT'))

const head = computed(() => ({
  returned: '空白星图',
  embraced: '日冕之内',
  lost: '无声'
}[props.result] || '空白星图'))

const lines = computed(() => ({
  returned: [
    ['你一直飞到信标的覆盖范围之外才回头。幻象还停在那里，变小，变淡，最后成了星空里一个不该有的亮斑。', false],
    ['记录发出去的时候，地面站只回了三个字：已收到。', false],
    ['他们没有问太阳去哪了。也许他们早就知道。', false],
    ['你说：它还在跟着我。', true]
  ],
  embraced: [
    ['你转向它。温度读数一路爬到不存在的位置，船体完好，结构应力为零。', false],
    ['光从舷窗的每一条缝隙里进来。你听见 11 分 07 秒的潮声，很近，像在自己胸腔里。', false],
    ['通讯日志的最后一条是你的声音：这里的太阳是暖的。', false],
    ['然后频道里只剩下那个周期。', true]
  ],
  lost: [
    ['推进剂在深空耗尽。船停成一颗粒子，成了这一带唯一的参照物。', false],
    ['幻象绕着你转了一圈，又一圈。它有的是时间。', false],
    ['没有人知道太阳里有什么，因为没有人回来过。', true]
  ]
}[props.result] || []))
</script>

<template>
  <div class="screen end-screen">
    <div class="screen-inner">
      <div class="end-title">{{ title }}</div>

      <h2 class="end-head">{{ head }}</h2>

      <div class="end-lines">
        <p v-for="(l, i) in lines" :key="i" :class="{ hi: l[1] }"
           :style="{ animationDelay: (0.5 + i * 0.9) + 's' }">{{ l[0] }}</p>
      </div>

      <div class="divider" style="margin-top: 40px;"></div>

      <div class="chapter">第一章 · 完</div>

      <div class="end-actions">
        <button class="btn" @click="emit('restart')">重新开始</button>
      </div>

      <div class="meta-row" style="margin-top: 36px; margin-bottom: 0; font-size: 9px;">
        <span>基于真实轨道根数</span>
        <span>太阳活动模拟</span>
        <span>Vue + Three.js</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.end-screen { background: #010208; }
.end-screen::before { opacity: 0.22; }
.end-head {
  font-size: clamp(28px, 4vw, 44px);
  font-weight: 200;
  letter-spacing: 0.3em;
  margin-bottom: 40px;
  color: #fff;
  margin-left: 0.3em;
}
.end-lines { max-width: 620px; margin: 0 auto; }
.end-lines p {
  opacity: 0;
  animation: fadeUp 1.1s ease forwards;
}
@keyframes fadeUp {
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: none; }
}
.chapter {
  font-family: var(--mono);
  font-size: 11px;
  letter-spacing: 0.6em;
  color: rgba(255, 177, 78, 0.8);
  margin-bottom: 34px;
}
.end-actions { display: flex; justify-content: center; }
</style>
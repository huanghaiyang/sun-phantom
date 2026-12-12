<script setup>
const emit = defineEmits(['resume', 'restart'])
</script>

<template>
  <div class="screen pause-screen">
    <div class="screen-inner">
      <div class="kicker">System · Standby</div>
      <h2 class="pause-title">任务暂停</h2>

      <div class="controls">
        <div class="ctl"><b>W / S</b><span>节流阀 增 / 减</span></div>
        <div class="ctl"><b>鼠标</b><span>锁定 → FPS 瞄准 / 未锁定可拖动或悬停</span></div>
        <div class="ctl"><b>↑ ↓ ← →</b><span>俯仰 / 横滚</span></div>
        <div class="ctl"><b>Q / E</b><span>横滚</span></div>
        <div class="ctl"><b>SHIFT</b><span>加力燃烧</span></div>
        <div class="ctl"><b>C</b><span>巡航推进（2600 u/s）</span></div>
        <div class="ctl"><b>SPACE</b><span>按住充能，松开前完成跃迁</span></div>
        <div class="ctl"><b>M</b><span>黄道 / 银河星图</span></div>
        <div class="ctl"><b>X</b><span>RCS 反推制动</span></div>
        <div class="ctl"><b>F</b><span>姿态辅助 / 牛顿模式</span></div>
        <div class="ctl"><b>TAB</b><span>外部 / 驾驶舱视角</span></div>
        <div class="ctl"><b>ESC</b><span>暂停</span></div>
      </div>

      <div class="pause-actions">
        <button class="btn" @click="emit('resume')">继续任务</button>
        <button class="btn ghost" @click="emit('restart')">重新开始</button>
      </div>

      <p class="pause-note">
        提示：跃迁会锁定视锥正前方 26° 内最居中的恒星，一次 10% 推进剂；没有锁定目标时是 0.46 光年的自由跃迁。
      </p>
    </div>
  </div>
</template>

<style scoped>
.pause-screen {
  background: rgba(1, 3, 8, 0.82);
  backdrop-filter: blur(10px);
}
.pause-screen::before { opacity: 0.35; }
.pause-title {
  font-size: clamp(30px, 4vw, 48px);
  font-weight: 200;
  letter-spacing: 0.34em;
  margin-bottom: 40px;
  color: #fff;
  margin-left: 0.34em;
}
.controls {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px 40px;
  max-width: 560px;
  margin: 0 auto 42px;
  text-align: left;
}
.ctl { display: flex; gap: 14px; align-items: baseline; font-size: 12.5px; }
.ctl b {
  font-family: var(--mono);
  font-size: 10px;
  letter-spacing: 0.1em;
  color: var(--cyan);
  border: 1px solid rgba(111, 227, 255, 0.25);
  padding: 3px 8px;
  min-width: 82px;
  text-align: center;
}
.ctl span { color: rgba(200, 225, 238, 0.7); }
.pause-actions { display: flex; gap: 16px; justify-content: center; }
.pause-note {
  margin-top: 38px;
  font-size: 11.5px;
  color: rgba(150, 195, 215, 0.5);
  letter-spacing: 0.05em;
}
</style>
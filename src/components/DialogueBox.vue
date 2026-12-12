<script setup>
import { ref, watch, onBeforeUnmount } from 'vue'

const props = defineProps({
  speaker: { type: String, default: '' },
  text: { type: String, default: '' },
  seq: { type: Number, default: 0 }
})

const shown = ref('')
const visible = ref(false)
let typer = null
let hider = null

watch(() => props.seq, () => {
  const full = props.text || ''
  if (!full) {
    visible.value = false
    shown.value = ''
    return
  }
  clearInterval(typer)
  clearTimeout(hider)
  shown.value = ''
  visible.value = true
  let i = 0
  typer = setInterval(() => {
    i += 1
    shown.value = full.slice(0, i)
    if (i >= full.length) {
      clearInterval(typer)
      hider = setTimeout(() => { visible.value = false }, 5600)
    }
  }, 24)
})

onBeforeUnmount(() => {
  clearInterval(typer)
  clearTimeout(hider)
})
</script>

<template>
  <div class="dialogue" :class="{ fade: !visible }">
    <div class="who">{{ speaker || 'ORPHEUS' }}</div>
    <div class="txt">
      {{ shown }}<span class="caret" v-if="visible"></span>
    </div>
  </div>
</template>
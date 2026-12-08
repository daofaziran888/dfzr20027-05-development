import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import SizeSubstitutionView from '@/views/SizeSubstitutionView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    // 尺码替用签认专用看板（静态路径优先于 :moduleKey）
    { path: '/size-substitution', name: 'size-substitution-board', component: SizeSubstitutionView },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router

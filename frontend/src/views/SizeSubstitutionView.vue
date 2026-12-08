<template>
  <section class="page size-board" data-testid="size-board">
    <header class="page-head">
      <div>
        <h2>尺码替用签认</h2>
        <p class="page-desc">
          移动领货核对儿童救生衣调用：儿童 S 缺口以实际发出的儿童 M 签认，签认上限＝已核对缺口；
          成人 M 不得抵儿童 S 缺口，同箱同轮只保一张已实发签认。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn" data-testid="recheck-signoff" type="button" @click="recheck">重新核对签认</button>
        <button class="btn ghost" data-testid="reset-scenario" type="button" @click="resetScenario">重置情景数据</button>
      </div>
    </header>

    <div v-if="notice" class="notice" :class="notice.ok ? 'notice-ok' : 'notice-err'" data-testid="notice">
      {{ notice.text }}
    </div>

    <div class="stat-row">
      <article class="stat-card">
        <span class="stat-label">儿童S缺口 / 签认上限</span>
        <strong class="stat-value">{{ board?.gapQuantity ?? 4 }} / {{ board?.cap ?? 4 }} 件</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">替用签认单据</span>
        <strong class="stat-value">{{ board?.stats.signoffCount ?? 0 }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">已实发儿童 M 签认</span>
        <strong class="stat-value">{{ board?.stats.issuedCount ?? 0 }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">本批待领 / 改期小组</span>
        <strong class="stat-value">{{ board?.stats.pendingCount ?? 0 }} / {{ board?.stats.rescheduledCount ?? 0 }}</strong>
      </article>
    </div>

    <!-- 同箱冲突裁定 -->
    <section class="panel" data-testid="conflict-panel" :data-conflict="Boolean(board?.conflict)">
      <h3>同一箱儿童 M 冲突裁定（{{ board?.conflict?.boxNo ?? SCENARIO.boxNo }} · {{ board?.conflict?.round || SCENARIO.round }}）</h3>
      <p class="panel-hint">
        批次 {{ board?.batchId || SCENARIO.batchId }}｜安置点 {{ SCENARIO.site }}｜原交货人 {{ SCENARIO.deliverer }}。
        仓库此前批准两组使用同一箱，并允许未实际领取前调整预留；来办两组均符合儿童尺码使用标准。
      </p>
      <div v-if="board?.conflict" class="claim-grid">
        <article
          v-for="claim in (board?.conflict?.claims ?? []).filter((c) => c.kind !== 'document')"
          :key="claim.claimId"
          class="claim-card"
          :data-testid="`claim-${claim.kind}`"
        >
          <header>
            <span class="tag" :class="claim.kind === 'substitution' ? 'tag-brand' : 'tag-warn'">
              {{ claim.kind === 'substitution' ? '现场替用组' : '下一转移小组预留' }}
            </span>
            <span class="claim-id">{{ claim.claimId }}</span>
          </header>
          <dl>
            <dt>办理小组</dt><dd>{{ claim.group || '—' }}</dd>
            <dt>需求规格</dt><dd>{{ claim.spec.label || claim.spec.raw }} × {{ claim.quantity }}</dd>
            <dt>单据状态</dt><dd>{{ claim.row.status }}<template v-if="claim.confirmed">（已确认）</template><template v-else>（未确认）</template></dd>
          </dl>
        </article>
      </div>
      <div v-else class="resolved-box" data-testid="conflict-resolved">
        本箱本轮冲突已裁定：{{ primarySignoff?.['冲突处理'] || '暂无未决冲突' }}
        <span v-if="primarySignoff?.['原预留去向']" class="destination">去向：{{ primarySignoff['原预留去向'] }}</span>
      </div>

      <div class="decision-bar">
        <label class="dest-choice">
          替用组取货后，原预留安排：
          <select v-model="destMode" data-testid="destination-mode">
            <option value="reassign">改配至备选箱 {{ SCENARIO.alternateBoxNo }}</option>
            <option value="reschedule">改期领取</option>
          </select>
          <input
            v-if="destMode === 'reschedule'"
            v-model="rescheduleDate"
            type="date"
            data-testid="destination-date"
          />
        </label>
        <button
          class="btn primary"
          data-testid="adjudicate-substitution"
          type="button"
          :disabled="busy === 'adjudicate'"
          @click="chooseSubstitutionTakes"
        >
          让现场替用组拿走并重新安排预留
        </button>
        <button
          class="btn"
          data-testid="adjudicate-keep"
          type="button"
          :disabled="busy === 'adjudicate'"
          @click="chooseKeepReservation"
        >
          继续保第一份已发/已登记的预留
        </button>
      </div>
      <p class="rule-line">裁定后原预留回执不会删除，去向（改配箱号或改期日期）会写入台账并在本批持续可查。</p>
    </section>

    <!-- 签认核对明细 -->
    <section class="panel" data-testid="signoff-panel">
      <h3>尺码替用签认核对（{{ primarySignoff?.['签认编号'] || SCENARIO.signoffId }}）</h3>
      <div class="field-grid">
        <div><span>缺口规格</span><strong>{{ primarySignoff?.['缺口规格'] || SCENARIO.gapSpec }}</strong></div>
        <div><span>已核对缺口</span><strong>{{ primarySignoff?.['已核对缺口'] || SCENARIO.gapQuantity }} 件</strong></div>
        <div><span>实际发出规格（采购标准）</span><strong class="ok-text">{{ primarySignoff?.['实发采购标准'] || SCENARIO.issuedSpec }}</strong></div>
        <div><span>签认数量 / 上限</span><strong>{{ primarySignoff?.['签认数量'] || SCENARIO.signQuantity }} / {{ primarySignoff?.['签认上限'] || SCENARIO.gapQuantity }}</strong></div>
        <div><span>箱号 / 原交货人</span><strong>{{ primarySignoff?.['箱号'] || SCENARIO.boxNo }} / {{ primarySignoff?.['原交货人'] || SCENARIO.deliverer }}</strong></div>
        <div><span>领用小组</span><strong>{{ primarySignoff?.['替用小组'] || SCENARIO.substitutionGroup }}</strong></div>
        <div><span>儿童尺码标准</span><strong>{{ primarySignoff?.['符合儿童尺码标准'] || '是' }}</strong></div>
        <div><span>配发条件</span><strong>{{ primarySignoff?.['配发条件'] || '已满足' }}</strong></div>
        <div><span>签认状态</span><strong>{{ primarySignoff?.status || '待实发' }}</strong></div>
        <div><span>交回核对</span><strong>{{ primarySignoff?.['交回核对'] || '待交回' }}</strong></div>
      </div>
    </section>

    <!-- 归还登记交回核对 -->
    <section class="panel" data-testid="return-panel">
      <h3>从归还登记办理实际交回核对</h3>
      <p class="panel-hint">用签认核对由哪一组按儿童 M 交回；成人 M 不能作为这四件儿童 S 缺口的补领。</p>
      <form class="return-form" data-testid="return-form" @submit.prevent="submitReturn">
        <label>交回小组/归还人
          <input v-model="returnForm.returningGroup" data-testid="return-group" required />
        </label>
        <label>归还规格
          <input v-model="returnForm.returnSpec" data-testid="return-spec" required placeholder="儿童M" />
        </label>
        <label>归还数量
          <input v-model.number="returnForm.returnQuantity" type="number" min="1" data-testid="return-qty" required />
        </label>
        <label>损耗数量
          <input v-model.number="returnForm.lostQuantity" type="number" min="0" data-testid="return-lost" />
        </label>
        <label>归还日期
          <input v-model="returnForm.returnDate" type="date" data-testid="return-date" required />
        </label>
        <label>接收人
          <input v-model="returnForm.receiver" data-testid="return-receiver" />
        </label>
        <label class="wide">备注
          <input v-model="returnForm.remark" data-testid="return-remark" placeholder="例如：由育苗小学儿童转移一组按儿童M交回4件" />
        </label>
        <div class="form-actions">
          <button class="btn primary" data-testid="return-submit" type="submit" :disabled="busy === 'return'">
            {{ busy === 'return' ? '核对中…' : '办理交回并核对签认' }}
          </button>
        </div>
      </form>
      <div v-if="returnResult" class="notice" :class="returnResult.ok ? 'notice-ok' : 'notice-err'" data-testid="return-result">
        {{ returnResult.message }}
        <div v-if="returnResult.verification && !returnResult.verification.ok" class="verify-detail">
          <p>交回组：{{ returnResult.verification.returningGroup || '—' }}（与签认组一致：{{ returnResult.verification.groupMatched ? '是' : '否' }}）</p>
          <p>交回规格：{{ returnResult.verification.actualSpec.raw || '—' }}（儿童 M 一致：{{ returnResult.verification.specMatched ? '是' : '否' }}；成人 M 拦截：{{ returnResult.verification.adultRejected ? '是' : '否' }}）</p>
        </div>
      </div>
    </section>

    <!-- 按原交货人 + 箱号查询已实发儿童 M -->
    <section class="panel" data-testid="query-panel">
      <h3>查询已经实发的儿童 M</h3>
      <form class="filter-bar inline-form" data-testid="query-form" @submit.prevent="runQuery">
        <label class="filter-item"><span>原交货人</span>
          <input v-model="queryDeliverer" data-testid="query-deliverer" placeholder="原交货人" />
        </label>
        <label class="filter-item"><span>箱号</span>
          <input v-model="queryBox" data-testid="query-box" placeholder="箱号" />
        </label>
        <button class="btn primary" data-testid="query-submit" type="submit">按交货人+箱号查询</button>
      </form>
      <div class="table-scroll">
        <table class="data-table" data-testid="query-table">
          <thead>
            <tr><th>签认编号</th><th>原交货人</th><th>箱号</th><th>实发规格</th><th>数量</th><th>领用小组</th><th>状态</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in queryResults ?? []" :key="String(row.id)" :data-testid="`query-row-${row.id}`">
              <td>{{ row['签认编号'] }}</td>
              <td>{{ row['原交货人'] }}</td>
              <td>{{ row['箱号'] }}</td>
              <td>{{ row['实发采购标准'] || row['实发规格'] }}</td>
              <td>{{ row['签认数量'] }}</td>
              <td>{{ row['替用小组'] }}</td>
              <td>{{ row.status }}</td>
            </tr>
            <tr v-if="queryRan && !(queryResults && queryResults.length)">
              <td colspan="7" class="empty-state">没有匹配的已实发儿童 M 签认（成人 M 不会出现在该查询中）</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 本批待领 / 改期（手机返回后仍可查看） -->
    <section class="panel" data-testid="batch-panel">
      <div class="panel-head-row">
        <h3>本批待领 / 改期（手机返回后仍可查看）</h3>
        <button class="btn" data-testid="phone-sync" type="button" :disabled="busy === 'sync'" @click="syncPhone">
          {{ board?.phoneReturned ? '重新回传手机本批' : '手机返回并同步本批' }}
        </button>
      </div>
      <p class="panel-hint" data-testid="phone-status">手机状态：{{ phoneStatusText }}</p>
      <div class="pending-list">
        <article v-for="item in board?.pending ?? []" :key="item.claimId" class="pending-card" :data-testid="`pending-${item.claimId}`">
          <div class="pending-main">
            <strong>{{ item.group || item.claimId }}</strong>
            <span>{{ item.documentType }}｜{{ item.claimId }}｜{{ item.specLabel }} × {{ item.quantity }}｜箱 {{ item.boxNo }}</span>
            <span class="tag" :class="item.status === '已改期' ? 'tag-warn' : 'tag-brand'">{{ item.status }}</span>
          </div>
          <p v-if="item.destination" class="destination">去向：{{ item.destination }}</p>
          <div class="reschedule-row">
            <input v-model="rescheduleDates[item.claimId]" type="date" :data-testid="`reschedule-date-${item.claimId}`" />
            <button class="btn" :data-testid="`reschedule-btn-${item.claimId}`" type="button" @click="rescheduleOne(item.claimId)">改期</button>
          </div>
        </article>
        <p v-if="!(board?.pending ?? []).length" class="empty-state">本批没有待领或改期小组。</p>
      </div>
    </section>

    <!-- 台账留痕 -->
    <section class="panel">
      <h3>本批台账（含原预留回执去向）</h3>
      <div class="table-scroll">
        <table class="data-table" data-testid="ledger-table">
          <thead>
            <tr><th>id</th><th>单据类型</th><th>编号</th><th>小组</th><th>规格/数量</th><th>箱号/交货人</th><th>状态</th><th>去向/核对</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in board?.rows ?? []" :key="String(row.id)" :data-testid="`ledger-row-${row.id}`">
              <td>{{ row.id }}</td>
              <td>{{ row['单据类型'] || '—' }}</td>
              <td>{{ row['签认编号'] || row['预留回执号'] || '—' }}</td>
              <td>{{ row['替用小组'] || row['经办人'] || '—' }}</td>
              <td>{{ row['缺口规格'] || row['实发规格'] || '—' }} / {{ row['缺口数量'] ?? row['签认数量'] ?? '—' }}</td>
              <td>{{ row['箱号'] || '—' }} / {{ row['原交货人'] || '—' }}</td>
              <td>{{ row.status }}</td>
              <td class="trail-cell">{{ row['原预留去向'] || row['交回核对'] || row['备注'] || '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'

import type { EntryRow } from '@/data/types'
import { SCENARIO } from '@/domain/size-substitution'
import {
  adjudicateSignoff,
  loadBatchBoard,
  queryIssuedByDelivererAndBox,
  registerSubstitutionReturn,
  resetScenarioLedger,
  reschedulePending,
  syncPhoneReturn,
  recheckSignoff,
  type RegisterReturnResult,
} from '@/api/size-substitution-service'
import type { BatchBoard } from '@/domain/size-substitution'

const board = ref<BatchBoard | null>(null)
const notice = ref<{ ok: boolean; text: string } | null>(null)
const busy = ref<string>('')

const queryDeliverer = ref(SCENARIO.deliverer)
const queryBox = ref(SCENARIO.boxNo)
const queryResults = ref<EntryRow[] | null>(null)
const queryRan = ref(false)

const destMode = ref<'reassign' | 'reschedule'>('reassign')
const rescheduleDate = ref('2026-12-09')
const rescheduleDates = reactive<Record<string, string>>({})

const returnResult = ref<RegisterReturnResult | null>(null)
const returnForm = reactive({
  signoffId: SCENARIO.signoffId,
  returningGroup: SCENARIO.substitutionGroup,
  returnSpec: SCENARIO.issuedSpec,
  returnQuantity: SCENARIO.signQuantity,
  lostQuantity: 0,
  returnDate: SCENARIO.today,
  receiver: SCENARIO.deliverer,
  remark: '',
})

const primarySignoff = computed<EntryRow | undefined>(() => {
  const rows = board.value?.signoffs ?? []
  return rows.find((row) => String(row['签认编号'] ?? '') === SCENARIO.signoffId) ?? rows[0]
})

const phoneStatusText = computed(() => {
  const batchDoc = board.value?.rows.find((row) => row['单据类型'] === '批次')
  return String(batchDoc?.['手机状态'] ?? (board.value?.phoneReturned ? '已返回' : '未返回'))
})

function showNotice(ok: boolean, text: string) {
  notice.value = { ok, text }
}

async function reload() {
  board.value = loadBatchBoard()
  // 让待领卡片的改期日期有默认值
  for (const item of board.value.pending) {
    if (!rescheduleDates[item.claimId]) rescheduleDates[item.claimId] = item.rescheduleDate || '2026-12-09'
  }
}

function recheck() {
  busy.value = 'recheck'
  try {
    const result = recheckSignoff(SCENARIO.signoffId)
    showNotice(result.ok, result.message)
  } catch (error) {
    showNotice(false, error instanceof Error ? error.message : '核对失败')
  } finally {
    busy.value = ''
  }
}

function resetScenario() {
  resetScenarioLedger()
  returnResult.value = null
  queryResults.value = null
  queryRan.value = false
  showNotice(true, '已恢复任务情景初始数据：冲突待裁定、签认待实发、归还待办理。')
  void reload()
}

function chooseSubstitutionTakes() {
  busy.value = 'adjudicate'
  try {
    const destination =
      destMode.value === 'reschedule'
        ? { mode: 'reschedule' as const, date: rescheduleDate.value }
        : { mode: 'reassign-box' as const, boxNo: SCENARIO.alternateBoxNo }
    const result = adjudicateSignoff(SCENARIO.signoffId, 'substitution-takes', destination, '现场值班员')
    showNotice(result.ok, result.message)
    if (result.ok) {
      returnForm.signoffId = SCENARIO.signoffId
      returnForm.returningGroup = SCENARIO.substitutionGroup
      returnForm.returnSpec = SCENARIO.issuedSpec
      returnForm.returnQuantity = SCENARIO.signQuantity
    }
    void reload()
    if (queryRan.value) runQuery()
  } catch (error) {
    showNotice(false, error instanceof Error ? error.message : '冲突裁定失败')
  } finally {
    busy.value = ''
  }
}

function chooseKeepReservation() {
  busy.value = 'adjudicate'
  try {
    const result = adjudicateSignoff(SCENARIO.signoffId, 'keep-reservation', undefined, '现场值班员')
    showNotice(result.ok, result.message)
    void reload()
  } catch (error) {
    showNotice(false, error instanceof Error ? error.message : '冲突裁定失败')
  } finally {
    busy.value = ''
  }
}

function submitReturn() {
  busy.value = 'return'
  try {
    const result = registerSubstitutionReturn({
      signoffId: returnForm.signoffId,
      returningGroup: returnForm.returningGroup.trim(),
      returnSpec: returnForm.returnSpec.trim(),
      returnQuantity: Number(returnForm.returnQuantity),
      lostQuantity: Number(returnForm.lostQuantity || 0),
      returnDate: returnForm.returnDate,
      receiver: returnForm.receiver.trim(),
      remark: returnForm.remark.trim(),
    })
    returnResult.value = result
    showNotice(result.ok, result.message)
    void reload()
    if (queryRan.value) runQuery()
  } catch (error) {
    showNotice(false, error instanceof Error ? error.message : '交回核对失败')
  } finally {
    busy.value = ''
  }
}

function runQuery() {
  queryRan.value = true
  queryResults.value = queryIssuedByDelivererAndBox(queryDeliverer.value, queryBox.value)
}

function rescheduleOne(claimId: string) {
  const date = rescheduleDates[claimId]
  if (!date) {
    showNotice(false, '请先选择改期日期')
    return
  }
  const result = reschedulePending(claimId, { date, operator: '现场值班员' })
  showNotice(result.ok, result.message)
  void reload()
}

function syncPhone() {
  busy.value = 'sync'
  try {
    const result = syncPhoneReturn(SCENARIO.batchId, '手机端')
    showNotice(result.ok, result.message)
    void reload()
  } catch (error) {
    showNotice(false, error instanceof Error ? error.message : '手机同步失败')
  } finally {
    busy.value = ''
  }
}

onMounted(reload)
</script>

<style scoped>
.size-board { gap: 0; }
.notice {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 14px;
  margin: 10px 0 14px;
  font-size: 13px;
  background: #fff;
}
.notice-ok { border-color: #8fc7a3; background: #eef8f1; color: #1d6b43; }
.notice-err { border-color: #e3a39c; background: #fdf0ee; color: #b42318; }
.verify-detail { margin-top: 6px; font-size: 12px; }
.panel {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px 18px;
  margin: 14px 0;
}
.panel h3 { margin: 0 0 8px; font-size: 17px; color: #163e32; }
.panel-hint { margin: 0 0 12px; font-size: 13px; color: var(--muted); line-height: 1.7; }
.panel-head-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.claim-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; }
.claim-card { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; background: #fafcf9; }
.claim-card header { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.claim-id { font-family: ui-monospace, monospace; font-size: 12px; color: var(--muted); }
.claim-card dl { display: grid; grid-template-columns: 5.5em 1fr; gap: 4px 10px; margin: 0; font-size: 13px; }
.claim-card dt { color: var(--muted); }
.claim-card dd { margin: 0; font-weight: 600; }
.tag { display: inline-block; border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 700; }
.tag-brand { background: #dce9cc; color: #163e32; }
.tag-warn { background: #fbe7cf; color: #8a4b12; }
.resolved-box { font-size: 13px; color: #1d6b43; background: #eef8f1; border: 1px dashed #8fc7a3; border-radius: 8px; padding: 10px 12px; }
.destination { color: #8a4b12; font-size: 12px; margin: 6px 0 0; }
.decision-bar { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; margin-top: 14px; }
.dest-choice { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); flex-wrap: wrap; }
.dest-choice select, .dest-choice input, .return-form input, .reschedule-row input {
  font: inherit; padding: 8px 10px; border: 1px solid #9eafa4; border-radius: 6px; background: #fff;
}
.rule-line { font-size: 12px; color: var(--muted); margin: 10px 0 0; }
.field-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 18px; }
.field-grid div { display: flex; flex-direction: column; gap: 2px; border-bottom: 1px dashed var(--border); padding-bottom: 6px; }
.field-grid span { font-size: 12px; color: var(--muted); }
.field-grid strong { font-size: 14px; }
.ok-text { color: #1d6b43; }
.return-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px 14px; }
.return-form label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.return-form .wide { grid-column: 1 / -1; }
.form-actions { grid-column: 1 / -1; display: flex; justify-content: flex-end; }
.inline-form { margin: 0 0 12px; background: transparent; border: 0; padding: 0; }
.pending-list { display: flex; flex-direction: column; gap: 10px; }
.pending-card { border: 1px solid var(--border); border-radius: 10px; padding: 10px 14px; background: #fafcf9; }
.pending-main { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 13px; }
.pending-main strong { font-size: 14px; }
.reschedule-row { display: flex; gap: 8px; margin-top: 8px; align-items: center; }
.trail-cell { max-width: 320px; font-size: 12px; color: var(--muted); }
@media (max-width: 720px) {
  .decision-bar .btn { width: 100%; }
  .form-actions .btn { width: 100%; }
}
</style>

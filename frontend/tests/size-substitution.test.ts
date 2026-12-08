/**
 * 尺码替用签认（移动领货 · 儿童救生衣装备调用核对）业务规则测试
 * 对应任务情景：东湖安置点同一箱儿童 M 上的「儿童S四件缺口替用」与
 * 「下一转移小组已登记未确认 M 预留」冲突，以及归还交回核对、查询与本批待领/改期。
 */
import { describe, expect, it } from 'vitest'
import type { EntryRow } from '../src/data/types'
import * as sub from '../src/domain/size-substitution'
import * as shimSignoff from '../src/domain/size-signoff'
import * as shimSubstitution from '../src/domain/substitution'
import * as lifejacket from '../src/domain/lifejacket'
import { listRows } from '../src/data/local-store'
import * as service from '../src/api/size-substitution-service'

const BATCH = 'PC-20261208-DHADZ'
const ROUND = '第1轮'
const BOX = 'CM-M-07'
const ALT_BOX = 'CM-M-09'
const DELIVERER = '王强'
const GROUP_A = '育苗小学儿童转移一组'
const GROUP_B = '东湖三小下一转移小组'
const TS_NO = 'TS-20261208-01'
const RSV_NO = 'RSV-20261208-02'

function scenarioRows(): EntryRow[] {
  return [
    {
      id: 2, status: '待实发', pending: true, abnormal: false,
      单据类型: '尺码替用签认', 签认编号: TS_NO, 批次编号: BATCH, 轮次: ROUND,
      安置点: '东湖街道安置点', 替用小组: GROUP_A, 经办人: '林晓',
      缺口规格: '儿童S', 缺口数量: 4, 已核对缺口: 4, 缺口核对状态: '已核对',
      实发规格: '儿童M', 实发采购标准: '儿童M', 签认数量: 4, 签认上限: 4,
      箱号: BOX, 原交货人: DELIVERER, 符合儿童尺码标准: '是', 配发条件: '已满足',
      箱内数量: 12, 箱内规格: '儿童M', 冲突回执: RSV_NO, 交回核对: '待交回',
    },
    {
      id: 3, status: '已登记未确认', pending: true, abnormal: false,
      单据类型: '预留回执', 预留回执号: RSV_NO, 批次编号: BATCH, 轮次: ROUND,
      安置点: '东湖街道安置点', 替用小组: GROUP_B, 经办人: '赵磊',
      缺口规格: '儿童M', 缺口数量: 4, 已核对缺口: 4, 缺口核对状态: '已登记',
      实发规格: '儿童M', 签认数量: 4, 签认上限: 4,
      箱号: BOX, 原交货人: DELIVERER, 符合儿童尺码标准: '是', 配发条件: '已满足',
      确认状态: '未确认', 调剂箱号: ALT_BOX,
    },
    {
      id: 4, status: '已确认', pending: false, abnormal: false,
      单据类型: '箱号台账', 箱号: BOX, 批次编号: BATCH, 轮次: ROUND,
      规格型号: '儿童M（HYJ-03-M）', 箱内数量: 12, 原交货人: DELIVERER,
      仓库批准同箱: '是', 允许领取前调整预留: '是',
    },
  ]
}

function givebackRow(overrides: Record<string, unknown> = {}): EntryRow {
  return {
    id: 10, status: '已确认', pending: false, abnormal: false,
    调用编号: TS_NO, 签认编号: TS_NO,
    归还数量: 4, 损耗数量: 0, 归还日期: '2026-12-08',
    归还人: GROUP_A, 交回小组: GROUP_A, 归还规格: '儿童M', 接收人: DELIVERER,
    备注: '由替用组按儿童M交回四件',
    ...overrides,
  } as EntryRow
}

describe('尺码解析与儿童范围', () => {
  it('识别儿童/成人规格与码数，兼容空格写法', () => {
    expect(sub.parseSizeSpec('儿童M').label).toBe('儿童M')
    expect(sub.parseSizeSpec('儿童 M').code).toBe('M')
    expect(sub.parseSizeSpec('儿童S').inChildRange).toBe(true)
    expect(sub.parseSizeSpec('成人M').isAdult).toBe(true)
    expect(sub.parseSizeSpec('成人标准型HYJ-01').category).toBe('成人')
  })

  it('儿童 S→儿童 M 是范围内替用；成人 M 永远不能抵儿童 S 缺口', () => {
    expect(sub.canSubstituteSize('儿童S', '儿童M')).toBe(true)
    expect(sub.canSubstituteSize('儿童S', '成人M')).toBe(false)
    expect(sub.adultSizeCannotOffsetChildGap('儿童S', '成人M')).toBe(true)
    expect(sub.adultSizeCannotOffsetChildGap('儿童S', '儿童M')).toBe(false)
    expect(sub.inChildSizeRange('儿童L')).toBe(true)
    expect(sub.inChildSizeRange('成人S')).toBe(false)
  })
})

describe('尺码替用签认核对规则', () => {
  it('标准情景核对通过：标准以实际发出儿童M为准，上限=已核对缺口4', () => {
    const evaluation = sub.evaluateSizeSubstitution(scenarioRows()[0])
    expect(evaluation.ok).toBe(true)
    expect(evaluation.recognized).toBe(true)
    expect(evaluation.errors).toEqual([])
    expect(evaluation.cap).toBe(4)
    expect(evaluation.signQuantity).toBe(4)
    expect(evaluation.actualProcurementStandard).toBe('儿童M')
    expect(evaluation.crossSize).toBe(true)
    expect(sub.validateSizeSubstitution(scenarioRows()[0])).toEqual([])
  })

  it('支持英文/结构化字段入参', () => {
    const evaluation = sub.evaluateSizeSubstitution({
      gapSpec: '儿童S', gapQuantity: 4, verifiedGapQuantity: 4,
      issuedSpec: '儿童M', signQuantity: 4, eligible: true, distributionReady: true,
      boxNo: BOX, deliverer: DELIVERER, group: GROUP_A, batchId: BATCH, round: ROUND,
    })
    expect(evaluation.ok).toBe(true)
    expect(evaluation.cap).toBe(4)
  })

  it('签认数量超过已核对缺口上限必须拒绝', () => {
    const row = { ...scenarioRows()[0], 签认数量: 5 }
    const evaluation = sub.evaluateSizeSubstitution(row)
    expect(evaluation.ok).toBe(false)
    expect(evaluation.errors.some((e) => e.includes('超过') && e.includes('上限') && e.includes('4'))).toBe(true)
    expect(sub.canRecognizeSubstitution(row)).toBe(false)
  })

  it('已核对缺口小于申报缺口时，上限以已核对数为准', () => {
    const row = { ...scenarioRows()[0], 缺口数量: 10, 已核对缺口: 4, 签认数量: 4 }
    expect(sub.evaluateSizeSubstitution(row).cap).toBe(4)
    const over = { ...row, 签认数量: 5 }
    expect(sub.evaluateSizeSubstitution(over).ok).toBe(false)
  })

  it('实发为成人 M 时硬性拒绝并说明成人M不能补儿童S的四件', () => {
    const row = { ...scenarioRows()[0], 实发规格: '成人M', 实发采购标准: '成人M' }
    const evaluation = sub.evaluateSizeSubstitution(row)
    expect(evaluation.ok).toBe(false)
    expect(evaluation.issued.isAdult).toBe(true)
    expect(evaluation.errors.some((e) => /成人\s*M/.test(e) && e.includes('儿童') && e.includes('不能'))).toBe(true)
  })

  it('缺口规格不在儿童范围时拒绝', () => {
    const row = { ...scenarioRows()[0], 缺口规格: '成人S' }
    const evaluation = sub.evaluateSizeSubstitution(row)
    expect(evaluation.ok).toBe(false)
    expect(evaluation.errors.some((e) => e.includes('儿童尺码范围'))).toBe(true)
  })

  it('来办人不符合儿童尺码使用标准或配发条件不满足时不认可', () => {
    const ineligible = { ...scenarioRows()[0], 符合儿童尺码标准: '否' }
    expect(sub.evaluateSizeSubstitution(ineligible).recognized).toBe(false)
    expect(sub.evaluateSizeSubstitution(ineligible).errors.some((e) => /儿童尺码.*使用标准/.test(e))).toBe(true)

    const noDistribution = { ...scenarioRows()[0], 配发条件: '不满足' }
    expect(sub.evaluateSizeSubstitution(noDistribution).ok).toBe(false)
    expect(sub.evaluateSizeSubstitution(noDistribution).errors.some((e) => e.includes('配发条件'))).toBe(true)
  })

  it('箱内儿童M库存不足时拒绝实发', () => {
    const row = { ...scenarioRows()[0], 箱内数量: 3 }
    expect(sub.evaluateSizeSubstitution(row).ok).toBe(false)
    expect(sub.evaluateSizeSubstitution(row).errors.some((e) => e.includes('库存') && e.includes('不足'))).toBe(true)
  })

  it('模块元数据、validate 与 actionTarget 与工作台约定一致', () => {
    expect(sub.MODULE).toBe('size-substitution')
    expect(sub.ENTITY).toBe('尺码替用签认')
    expect(sub.actionTarget('实发签认')).toBe('已实发签认')
    const missing = sub.validate({ 签认编号: '', 缺口规格: '儿童S', 实发规格: '儿童M', 签认数量: '4', 箱号: BOX, 原交货人: DELIVERER, 替用小组: GROUP_A, 批次编号: BATCH })
    expect(missing.some((m) => m.includes('签认编号'))).toBe(true)
    const snapshot = sub.domainSnapshot(scenarioRows())
    expect(snapshot.module).toBe('size-substitution')
    expect(snapshot.signoffCount).toBe(1)
  })

  it('兼容入口与救生衣领域转出同一套规则', () => {
    expect(shimSignoff.evaluateSizeSubstitution).toBe(sub.evaluateSizeSubstitution)
    expect(shimSubstitution.canSubstituteSize).toBe(sub.canSubstituteSize)
    expect(lifejacket.adjudicateBoxConflict).toBe(sub.adjudicateBoxConflict)
    expect(lifejacket.verifySubstitutionReturn).toBe(sub.verifySubstitutionReturn)
    // 救生衣自身的常规 validate 仍然是必填校验，未被替用模块覆盖
    expect(lifejacket.validate({ 仓库编号: 'WH-001', 规格型号: '成人M', 现有数量: '10' })).toEqual([])
  })
})

describe('同一箱同一轮冲突检测', () => {
  it('识别替用签认与未确认预留在 CM-M-07 第1轮上的冲突', () => {
    const conflict = sub.detectBoxConflict(scenarioRows())
    expect(conflict).not.toBeNull()
    expect(conflict?.boxNo).toBe(BOX)
    expect(conflict?.round).toBe(ROUND)
    expect(conflict?.specLabel).toBe('儿童M')
    expect(conflict?.substitutionClaim?.claimId).toBe(TS_NO)
    expect(conflict?.reservationClaim?.claimId).toBe(RSV_NO)
    expect(conflict?.warehouseApprovedSharedBox).toBe(true)
    expect(conflict?.adjustmentAllowedBeforePickup).toBe(true)
  })

  it('normalizeDecision 兼容中英文与口语决定', () => {
    expect(sub.normalizeDecision('substitution-takes')).toBe('substitution-takes')
    expect(sub.normalizeDecision('现场替用组拿走')).toBe('substitution-takes')
    expect(sub.normalizeDecision('让现场替用组拿走并重新安排预留')).toBe('substitution-takes')
    expect(sub.normalizeDecision('keep-reservation')).toBe('keep-reservation')
    expect(sub.normalizeDecision('继续保第一份已发的预留')).toBe('keep-reservation')
    expect(sub.normalizeDecision('unknown')).toBeNull()
  })
})

describe('冲突裁定：现场替用组拿走并重排预留', () => {
  it('签认落为唯一已实发签认，原预留回执保留去向（改配 CM-M-09）且不删除', () => {
    const result = sub.adjudicateBoxConflict({
      rows: scenarioRows(),
      signoffId: TS_NO,
      decision: 'substitution-takes',
      destination: { mode: 'reassign-box', boxNo: ALT_BOX },
      operator: '值班员',
    })
    expect(result.ok).toBe(true)
    expect(result.decision).toBe('substitution-takes')

    const signoff = sub.findSignoff(result.rows, TS_NO)!
    const reservation = sub.findSignoff?.(result.rows, RSV_NO) ?? result.rows.find((r) => String(r['预留回执号']) === RSV_NO)!
    expect(signoff.status).toBe('已实发签认')
    expect(sub.isIssuedSignoff(signoff)).toBe(true)
    expect(String(signoff['冲突处理'])).toContain('替用组拿走')

    // 原预留回执仍在台账中，去向可追溯
    expect(reservation.id).toBe(3)
    expect(String(reservation['预留回执号'])).toBe(RSV_NO)
    expect(reservation.status).toBe('已改配')
    expect(String(reservation['原预留去向'])).toContain(RSV_NO)
    expect(String(reservation['原预留去向'])).toContain(ALT_BOX)
    expect(String(reservation['回执保留'])).toBe('是')
    expect(result.rows).toHaveLength(3)
  })

  it('同一箱同一轮只能保一张已实发签认', () => {
    const resolved = sub.adjudicateBoxConflict({
      rows: scenarioRows(), signoffId: TS_NO, decision: 'substitution-takes',
      destination: { mode: 'reassign-box', boxNo: ALT_BOX },
    })
    const check = sub.assertSingleIssuedSignoff(resolved.rows, BOX, ROUND)
    expect(check.ok).toBe(true)
    expect(check.existing).toHaveLength(1)
    expect(String(check.existing[0]['签认编号'])).toBe(TS_NO)

    // 再来一张同箱同轮的已实发签认 → 唯一性失败
    const duplicate: EntryRow = {
      id: 9, status: '已实发签认', pending: false, abnormal: false,
      单据类型: '尺码替用签认', 签认编号: 'TS-20261208-09', 批次编号: BATCH, 轮次: ROUND,
      替用小组: '其他小组', 缺口规格: '儿童S', 缺口数量: 2, 已核对缺口: 2,
      实发规格: '儿童M', 签认数量: 2, 箱号: BOX, 原交货人: DELIVERER,
    }
    const dupCheck = sub.assertSingleIssuedSignoff([...resolved.rows, duplicate], BOX, ROUND)
    expect(dupCheck.ok).toBe(false)
    expect(dupCheck.errors[0]).toContain('同一箱同一轮只能保一张已实发签认')

    // 对另一张新签认做裁定，而本箱本轮已有 TS-01 这张已实发签认 → 必须被唯一约束拦截
    const newSignoff: EntryRow = {
      id: 9, status: '待实发', pending: true, abnormal: false,
      单据类型: '尺码替用签认', 签认编号: 'TS-20261208-09', 批次编号: BATCH, 轮次: ROUND,
      替用小组: '其他小组', 缺口规格: '儿童S', 缺口数量: 2, 已核对缺口: 2, 缺口核对状态: '已核对',
      实发规格: '儿童M', 实发采购标准: '儿童M', 签认数量: 2, 签认上限: 2,
      箱号: BOX, 原交货人: DELIVERER, 符合儿童尺码标准: '是', 配发条件: '已满足',
    }
    const blocked = sub.adjudicateBoxConflict({
      rows: [...resolved.rows, newSignoff], signoffId: 'TS-20261208-09', decision: 'substitution-takes',
    })
    expect(blocked.ok).toBe(false)
    expect(blocked.errors.some((e) => e.includes('同一箱同一轮只能保一张已实发签认'))).toBe(true)
  })

  it('已实发儿童M按原交货人和箱号可查', () => {
    const resolved = sub.adjudicateBoxConflict({
      rows: scenarioRows(), signoffId: TS_NO, decision: 'substitution-takes',
      destination: { mode: 'reassign-box', boxNo: ALT_BOX },
    })
    const byBox = sub.findIssuedByDelivererAndBox(resolved.rows, DELIVERER, BOX)
    expect(byBox).toHaveLength(1)
    expect(byBox[0]['签认编号']).toBe(TS_NO)
    expect(String(byBox[0]['实发采购标准'])).toBe('儿童M')

    expect(sub.findIssuedByDelivererAndBox(resolved.rows, '其他人', BOX)).toHaveLength(0)
    expect(sub.findIssuedByDelivererAndBox(resolved.rows, DELIVERER, 'CM-M-99')).toHaveLength(0)
  })

  it('替用组取货 + 改期去向也成立，预留进入已改期待领', () => {
    const result = sub.resolveBoxConflict(scenarioRows(), '现场替用组拿走', {
      signoffId: TS_NO,
      destination: { mode: 'reschedule', date: '2026-12-09' },
    })
    expect(result.ok).toBe(true)
    const reservation = result.rows.find((r) => String(r['预留回执号']) === RSV_NO)!
    expect(reservation.status).toBe('已改期')
    expect(String(reservation['改期日期'])).toBe('2026-12-09')
    expect(String(reservation['待领状态'])).toBe('待领')
  })

  it('仓库未批准同箱时裁定被拒绝', () => {
    const rows = scenarioRows().map((r) => r.id === 4 ? { ...r, 仓库批准同箱: '否' } : r)
    const result = sub.adjudicateBoxConflict({ rows, signoffId: TS_NO, decision: 'substitution-takes' })
    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.includes('仓库未批准'))).toBe(true)
  })
})

describe('冲突裁定：继续保第一份预留', () => {
  it('签认尚未实发时保留原预留于原箱，替用签认不在本箱本轮实发', () => {
    const result = sub.adjudicateBoxConflict({
      rows: scenarioRows(), signoffId: TS_NO, decision: 'keep-reservation',
    })
    expect(result.ok).toBe(true)
    const reservation = result.rows.find((r) => String(r['预留回执号']) === RSV_NO)!
    const signoff = sub.findSignoff(result.rows, TS_NO)!
    expect(reservation.status).toBe('待领')
    expect(String(reservation['原预留去向'])).toContain(BOX)
    expect(signoff.status).toBe('待实发')
    expect(sub.queryIssuedChildrenM(result.rows)).toHaveLength(0)
  })

  it('第一份签认已实发时，继续保该已发签认并重排冲突预留', () => {
    const rows = scenarioRows().map((r) => r.id === 2 ? { ...r, status: '已实发签认', pending: false } : r)
    const result = sub.adjudicateBoxConflict({ rows, signoffId: TS_NO, decision: 'keep-reservation' })
    expect(result.ok).toBe(true)
    const signoff = sub.findSignoff(result.rows, TS_NO)!
    const reservation = result.rows.find((r) => String(r['预留回执号']) === RSV_NO)!
    expect(signoff.status).toBe('已实发签认')
    expect(reservation.status).toBe('已改配')
    expect(String(reservation['原预留去向'])).toContain(RSV_NO)
    expect(sub.findIssuedByDelivererAndBox(result.rows, DELIVERER, BOX)).toHaveLength(1)
  })
})

describe('归还登记 → 替用签认交回核对', () => {
  async function issuedLedger() {
    const result = sub.adjudicateBoxConflict({
      rows: scenarioRows(), signoffId: TS_NO, decision: 'substitution-takes',
      destination: { mode: 'reassign-box', boxNo: ALT_BOX },
    })
    expect(result.ok).toBe(true)
    return result.rows
  }

  it('由签认领用组按儿童M交回4件：核对通过并推进签认为已交回核对', async () => {
    const rows = await issuedLedger()
    const signoff = sub.findSignoff(rows, TS_NO)!
    const verification = sub.verifySubstitutionReturn(signoff, givebackRow())
    expect(verification.ok).toBe(true)
    expect(verification.groupMatched).toBe(true)
    expect(verification.specMatched).toBe(true)
    expect(verification.adultRejected).toBe(false)
    expect(verification.fullyReturned).toBe(true)
    expect(verification.returningGroup).toBe(GROUP_A)
    expect(verification.actualSpec.label).toBe('儿童M')

    const next = sub.applyReturnVerification(rows, verification)
    const updated = sub.findSignoff(next, TS_NO)!
    expect(updated.status).toBe('已交回核对')
    expect(String(updated['交回核对'])).toContain(GROUP_A)
    expect(String(updated['交回核对'])).toContain('儿童M')

    const linked = sub.verifyGivebackReturns(next, [givebackRow()])
    expect(linked).toHaveLength(1)
    expect(linked[0].verification.ok).toBe(true)
  })

  it('成人 M 交回必须核对不通过（不能作这四件的补领）', async () => {
    const rows = await issuedLedger()
    const signoff = sub.findSignoff(rows, TS_NO)!
    const verification = sub.verifySubstitutionReturn(signoff, givebackRow({ 归还规格: '成人M' }))
    expect(verification.ok).toBe(false)
    expect(verification.adultRejected).toBe(true)
    expect(verification.specMatched).toBe(false)
    expect(verification.errors.some((e) => /成人\s*M/.test(e) && e.includes('儿童 S'))).toBe(true)
    // 失败核对不得推进签认状态
    const next = sub.applyReturnVerification(rows, verification)
    expect(sub.findSignoff(next, TS_NO)!.status).toBe('已实发签认')
  })

  it('非领用小组交回（如下一转移小组）组核对失败并指出两组', async () => {
    const rows = await issuedLedger()
    const signoff = sub.findSignoff(rows, TS_NO)!
    const verification = sub.verifySubstitutionReturn(
      signoff,
      givebackRow({ 归还人: GROUP_B, 交回小组: GROUP_B }),
    )
    expect(verification.ok).toBe(false)
    expect(verification.groupMatched).toBe(false)
    expect(verification.returningGroup).toBe(GROUP_B)
    expect(verification.errors.some((e) => e.includes(GROUP_B) && e.includes(GROUP_A))).toBe(true)
  })

  it('按儿童S或数量超签认交回均不通过', async () => {
    const rows = await issuedLedger()
    const signoff = sub.findSignoff(rows, TS_NO)!
    expect(sub.verifySubstitutionReturn(signoff, givebackRow({ 归还规格: '儿童S' })).ok).toBe(false)
    const overQty = sub.verifySubstitutionReturn(signoff, givebackRow({ 归还数量: 5 }))
    expect(overQty.ok).toBe(false)
    expect(overQty.quantityOk).toBe(false)
  })

  it('签认未实发时不能办理交回核对', () => {
    const signoff = scenarioRows()[0]
    const verification = sub.verifySubstitutionReturn(signoff, givebackRow())
    expect(verification.ok).toBe(false)
    expect(verification.errors.some((e) => e.includes('尚未实发'))).toBe(true)
  })
})

describe('本批看板：待领 / 改期 / 手机返回', () => {
  it('裁定后未拿到货的预留小组仍在本批待领列表，可改期并保留去向', () => {
    const resolved = sub.adjudicateBoxConflict({
      rows: scenarioRows(), signoffId: TS_NO, decision: 'substitution-takes',
      destination: { mode: 'reassign-box', boxNo: ALT_BOX },
    })
    const board = sub.buildBatchBoard(resolved.rows, BATCH)
    const pendingIds = board.pending.map((p) => p.claimId)
    expect(pendingIds).toContain(RSV_NO)
    const reservation = board.pending.find((p) => p.claimId === RSV_NO)!
    expect(reservation.status).toBe('已改配')
    expect(reservation.destination).toContain(ALT_BOX)

    const rescheduled = sub.rescheduleReservation(resolved.rows, RSV_NO, { date: '2026-12-09', reason: '转移路线调整' })
    expect(rescheduled.ok).toBe(true)
    const board2 = sub.buildBatchBoard(rescheduled.rows, BATCH)
    expect(board2.rescheduled.map((p) => p.claimId)).toContain(RSV_NO)
    expect(board2.pending.find((p) => p.claimId === RSV_NO)?.rescheduleDate).toBe('2026-12-09')
  })

  it('手机返回同步后本批标记已返回，待领记录不受影响', () => {
    const rows = scenarioRows()
    const before = sub.buildBatchBoard(rows, BATCH)
    expect(before.phoneReturned).toBe(false)
    const synced = sub.markPhoneReturned(rows, BATCH)
    expect(synced.ok).toBe(true)
    const after = sub.buildBatchBoard(synced.rows, BATCH)
    expect(after.phoneReturned).toBe(true)
    expect(after.pending.some((p) => p.claimId === RSV_NO)).toBe(true)
  })

  it('createSignoffRecord 生成带上限与采购标准的签认行', () => {
    const record = sub.createSignoffRecord(
      {
        签认编号: 'TS-NEW-01', 批次编号: BATCH, 轮次: ROUND, 替用小组: '测试小组',
        缺口规格: '儿童S', 缺口数量: 4, 已核对缺口: 4, 实发规格: '儿童M',
        签认数量: 4, 箱号: BOX, 原交货人: DELIVERER, 符合儿童尺码标准: '是', 配发条件: '已满足',
      },
      77,
    )
    expect(record.id).toBe(77)
    expect(record.status).toBe('待实发')
    expect(record['签认上限']).toBe(4)
    expect(record['实发采购标准']).toBe('儿童M')
  })
})

describe('本地服务端到端（localStorage 数据层在 node 下回退种子）', () => {
  it('重置情景→裁定替用取货→归还核对落盘→按交货人箱号查询→改期→手机同步', () => {
    service.resetScenarioLedger()
    expect(service.loadLedger().some((r) => String(r['签认编号']) === TS_NO)).toBe(true)

    const adj = service.adjudicateSignoff(TS_NO, 'substitution-takes', { mode: 'reassign-box', boxNo: ALT_BOX })
    expect(adj.ok).toBe(true)

    const ret = service.registerSubstitutionReturn({
      signoffId: TS_NO,
      returningGroup: GROUP_A,
      returnSpec: '儿童M',
      returnQuantity: 4,
      lostQuantity: 0,
      returnDate: '2026-12-08',
      receiver: DELIVERER,
    })
    expect(ret.ok).toBe(true)
    expect(ret.verification?.groupMatched).toBe(true)
    expect(ret.verification?.specMatched).toBe(true)

    // 归还登记确实写入 giveback 模块
    const givebacks = listRows('giveback')
    expect(givebacks.some((r) => String(r['签认编号']) === TS_NO && r['归还规格'] === '儿童M' && Number(r['归还数量']) === 4)).toBe(true)

    // 已实发儿童 M 按原交货人 + 箱号查询，状态已推进到交回核对
    const issued = service.queryIssuedByDelivererAndBox(DELIVERER, BOX)
    expect(issued).toHaveLength(1)
    expect(String(issued[0].status)).toBe('已交回核对')

    // 成人 M 归还走服务也被拒绝且不落归还记录
    const bad = service.registerSubstitutionReturn({
      signoffId: TS_NO, returningGroup: GROUP_A, returnSpec: '成人M', returnQuantity: 4,
      returnDate: '2026-12-08', receiver: DELIVERER,
    })
    expect(bad.ok).toBe(false)
    expect(bad.verification?.adultRejected).toBe(true)

    // 未到货小组改期 + 手机返回
    expect(service.reschedulePending(RSV_NO, { date: '2026-12-09' }).ok).toBe(true)
    expect(service.syncPhoneReturn(BATCH).ok).toBe(true)
    const board = service.loadBatchBoard()
    expect(board.phoneReturned).toBe(true)
    expect(board.pending.some((p) => p.claimId === RSV_NO && p.status === '已改期')).toBe(true)
  })
})

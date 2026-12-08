/**
 * 尺码替用签认本地服务：把纯领域规则接到 localStorage 数据层。
 * 工作台专用看板与移动端都通过这里读写 size-substitution / giveback 台账。
 */
import { listRows, resetRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  SCENARIO,
  adjudicateBoxConflict,
  applyReturnVerification,
  buildBatchBoard,
  evaluateSizeSubstitution,
  findSignoff,
  markPhoneReturned,
  queryIssuedChildrenM,
  rescheduleReservation,
  verifySubstitutionReturn,
  type AdjudicationResult,
  type BatchBoard,
  type ReturnVerification,
} from '@/domain/size-substitution'

export const SUBSTITUTION_KEY = 'size-substitution'
export const GIVEBACK_KEY = 'giveback'

export interface ReturnForm {
  signoffId: string | number
  returningGroup: string
  returnSpec: string
  returnQuantity: number
  lostQuantity?: number
  returnDate: string
  receiver: string
  remark?: string
}

export interface RegisterReturnResult {
  ok: boolean
  message: string
  verification?: ReturnVerification
  giveback?: EntryRow
  signoff?: EntryRow
}

export function loadLedger(): EntryRow[] {
  return listRows(SUBSTITUTION_KEY)
}

export function saveLedger(rows: EntryRow[]): void {
  saveRows(SUBSTITUTION_KEY, rows)
}

export function loadBatchBoard(batchId: string = SCENARIO.batchId): BatchBoard {
  return buildBatchBoard(loadLedger(), batchId)
}

export function resetScenarioLedger(): EntryRow[] {
  return resetRows(SUBSTITUTION_KEY)
}

/** 对指定签认重新跑一次核对，返回评估结果。 */
export function recheckSignoff(signoffId: string | number) {
  const rows = loadLedger()
  const signoff = findSignoff(rows, signoffId)
  if (!signoff) return { ok: false as const, message: `没有找到签认 ${String(signoffId)}` }
  const evaluation = evaluateSizeSubstitution(signoff)
  return { ok: evaluation.ok, message: evaluation.ok ? evaluation.recognized ? '核对通过，认可尺码替用' : '核对无硬错误，但资格/条件未明确满足' : evaluation.errors.join('；'), evaluation }
}

/** 裁定同箱冲突并落盘。decision：substitution-takes（替用组取货）/ keep-reservation（保原预留）。 */
export function adjudicateSignoff(
  signoffId: string | number,
  decision: 'substitution-takes' | 'keep-reservation',
  destination?: { mode?: 'reassign-box' | 'reschedule' | 'keep-box'; boxNo?: string; date?: string; batchId?: string; note?: string },
  operator?: string,
): AdjudicationResult {
  const rows = loadLedger()
  const result = adjudicateBoxConflict({ rows, signoffId, decision, destination, operator })
  if (result.ok) saveLedger(result.rows)
  return result
}

/** 按原交货人 + 箱号查询已实发儿童 M。 */
export function queryIssuedByDelivererAndBox(deliverer: string, boxNo: string): EntryRow[] {
  return queryIssuedChildrenM(loadLedger(), { deliverer: deliverer.trim(), boxNo: boxNo.trim() })
}

/** 从归还登记办理实际交回：先落归还记录，再用签认核对并推进签认状态。 */
export function registerSubstitutionReturn(form: ReturnForm): RegisterReturnResult {
  const ledger = loadLedger()
  const signoff = findSignoff(ledger, form.signoffId)
  if (!signoff) return { ok: false, message: `没有找到签认 ${String(form.signoffId)}` }

  const givebackRows = listRows(GIVEBACK_KEY)
  const givebackId = Math.max(0, ...givebackRows.map((row) => Number(row.id) || 0)) + 1
  const giveback: EntryRow = {
    id: givebackId,
    status: '已确认',
    pending: false,
    abnormal: false,
    调用编号: String(signoff['签认编号'] ?? form.signoffId),
    签认编号: String(signoff['签认编号'] ?? form.signoffId),
    归还数量: Number(form.returnQuantity) || 0,
    损耗数量: Number(form.lostQuantity) || 0,
    归还日期: form.returnDate || SCENARIO.today,
    归还人: form.returningGroup,
    交回小组: form.returningGroup,
    归还规格: form.returnSpec,
    接收人: form.receiver,
    备注: form.remark || `尺码替用签认 ${String(signoff['签认编号'] ?? form.signoffId)} 的实际交回核对`,
  }

  const verification = verifySubstitutionReturn(signoff, giveback)
  if (!verification.ok) {
    return { ok: false, message: verification.message, verification, giveback }
  }

  // 核对通过：归还登记落盘 + 签认台账推进到「已交回核对」。
  saveRows(GIVEBACK_KEY, [...givebackRows, giveback])
  const nextLedger = applyReturnVerification(ledger, verification)
  saveLedger(nextLedger)
  const updatedSignoff = findSignoff(nextLedger, form.signoffId)
  return { ok: true, message: verification.message, verification, giveback, signoff: updatedSignoff }
}

/** 未到货小组改期，保留原预留回执去向。 */
export function reschedulePending(
  reservationId: string | number,
  options: { date?: string; batchId?: string; reason?: string; operator?: string } = {},
): { ok: boolean; message: string } {
  const result = rescheduleReservation(loadLedger(), reservationId, options)
  if (result.ok) saveLedger(result.rows)
  return { ok: result.ok, message: result.message }
}

/** 手机返回后回传本批。 */
export function syncPhoneReturn(batchId: string = SCENARIO.batchId, operator?: string): { ok: boolean; message: string } {
  const result = markPhoneReturned(loadLedger(), batchId, operator)
  if (result.ok) saveLedger(result.rows)
  return { ok: result.ok, message: result.message }
}

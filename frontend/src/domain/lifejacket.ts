import type { EntryRow } from '@/data/types'

export const MODULE = 'lifejacket'
export const ENTITY = '救生衣'
export const NAME = '救生衣管理'
export const OPERATION_TERM = "提交确认"
export const FIELDS = ["仓库编号", "规格型号", "现有数量", "完好数量", "生产日期", "有效期", "检查日期"]
export const REQUIRED_FIELDS = ["仓库编号", "规格型号", "现有数量"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交确认": "待确认", "提交救生衣": "已确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

// 救生衣管理新增「移动领货 · 尺码替用签认」能力，规则实现集中在 size-substitution，
// 这里显式转出不与本模块同名的领域函数，便于从救生衣领域入口直接调用核对/裁定/交回核对。
export {
  SCENARIO,
  CHILD_SIZE_RANGE,
  parseSizeSpec,
  normalizeSizeSpec,
  isChildSize,
  isAdultSize,
  inChildSizeRange,
  isSameChildSize,
  canSubstituteSize,
  adultSizeCannotOffsetChildGap,
  evaluateSizeSubstitution,
  validateSizeSubstitution,
  validateSubstitution,
  validateSignoff,
  canRecognizeSubstitution,
  isSubstitutionAllowed,
  approveSubstitution,
  signoffCap,
  actualProcurementStandard,
  checkRecipientEligible,
  isSignoffRow,
  isReservationRow,
  isIssuedSignoff,
  findSignoff,
  queryIssuedChildrenM,
  findIssuedByDelivererAndBox,
  queryIssuedByDelivererAndBox,
  issuedChildrenMByBox,
  issuedSignoffsForBoxRound,
  assertSingleIssuedSignoff,
  ensureSingleIssuedSignoff,
  checkSingleIssued,
  claimsOnBox,
  detectBoxConflict,
  normalizeDecision,
  adjudicateBoxConflict,
  resolveBoxConflict,
  applyConflictDecision,
  verifySubstitutionReturn,
  verifyGivebackReturns,
  applyReturnVerification,
  listPendingPickups,
  pendingPickupsInBatch,
  buildBatchBoard,
  rescheduleReservation,
  reschedulePendingPickup,
  markPhoneReturned,
  syncPhoneBatch,
  createSignoffRecord,
  checkSizeSubstitution,
  checkSizeSignoff,
  evaluateSizeSignoff,
  isSizeSubstitutionAllowed,
  handleBoxConflict,
  resolveSizeSubstitutionConflict,
  settleBoxConflict,
  checkSubstitutionReturn,
  verifySizeSubstitutionReturn,
  checkReturnAgainstSignoff,
  queryChildrenMByDelivererAndBox,
  getPendingPickups,
  getBatchBoard,
  boardOfBatch,
  rescheduleGroup,
  phoneReturnSync,
  createSizeSignoff,
  createSizeSubstitutionSignoff,
} from './size-substitution'
export type {
  SizeSpec,
  SizeCategory,
  SizeSubstitutionEvaluation,
  BoxClaimView,
  BoxConflict,
  ConflictDecision,
  ReservationDestination,
  AdjudicateInput,
  AdjudicationResult,
  ReturnVerification,
  PendingPickup,
  BatchBoard,
  MutationResult,
} from './size-substitution'

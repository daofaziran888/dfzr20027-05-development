/**
 * 尺码替用签认（移动领货 · 儿童救生衣装备调用核对）
 *
 * 业务规则（与任务情景一一对应）：
 * 1. 只在「儿童尺码范围」内、且符合配发条件与来办人儿童尺码使用标准时，才认可尺码替用；
 *    成人尺码（如成人 M）始终不能替用儿童 S 缺口，也不能作为这四件的补领/交回。
 * 2. 实发采购标准以「实际发出的儿童规格」为准（例如缺口是儿童 S 四件，实际发出儿童 M 四件，
 *    签认标准就是 儿童M）。
 * 3. 签认数量上限 = 已核对的儿童尺码缺口数量（四件缺口最多签认四件，超签一律拒绝）。
 * 4. 同一箱、同一轮只能保留一张「已实发签认」；已实发的儿童 M 按原交货人 + 箱号查询。
 * 5. 同一箱上的替用办理与未确认预留发生冲突时，仓库已批准同箱并允许领取前调整预留：
 *    - substitution-takes：现场替用组取货，签认成为本箱本轮唯一已实发签认，原预留回执保留去向；
 *    - keep-reservation：继续保第一份已发/已登记的预留，替用签认不在本箱本轮实发（改箱或改期）。
 * 6. 替用签认拿到归还登记办理实际交回时，按签认核对「由哪一组、按什么规格、交回多少」：
 *    必须是签认领用组按儿童 M 交回，成人 M 一律核对不通过。
 * 7. 手机返回（同步）后，未拿到货的小组仍能从本批查看待领或改期，原预留回执不删除、去向可追溯。
 *
 * 本模块全部为纯函数/纯数据归约，不依赖 Vue 与 localStorage，可直接被 vitest 与本地服务层复用。
 */
import type { EntryRow } from '@/data/types'

// ---------------------------------------------------------------------------
// 模块元数据（与 src/data/modules.ts 中注册的 size-substitution 模块保持一致）
// ---------------------------------------------------------------------------

export const MODULE = 'size-substitution'
export const ENTITY = '尺码替用签认'
export const NAME = '尺码替用签认'
export const OPERATION_TERM = '核对签认'

export const FIELDS = [
  '签认编号',
  '批次编号',
  '轮次',
  '单据类型',
  '安置点',
  '替用小组',
  '经办人',
  '缺口规格',
  '缺口数量',
  '已核对缺口',
  '缺口核对状态',
  '实发规格',
  '实发采购标准',
  '签认数量',
  '签认上限',
  '箱号',
  '原交货人',
  '符合儿童尺码标准',
  '配发条件',
  '冲突回执',
  '冲突处理',
  '处理决定',
  '原预留去向',
  '交回核对',
  '手机状态',
  '备注',
] as const

export const REQUIRED_FIELDS = [
  '签认编号',
  '批次编号',
  '缺口规格',
  '实发规格',
  '签认数量',
  '箱号',
  '原交货人',
  '替用小组',
]

export const STATUS_PENDING_CHECK = '待核对'
export const STATUS_READY = '待实发'
export const STATUS_ISSUED = '已实发签认'
export const STATUS_RETURNED = '已交回核对'
export const STATUS_REJECTED = '已驳回'
export const STATUS_RESERVED_UNCONFIRMED = '已登记未确认'
export const STATUS_PENDING_PICKUP = '待领'
export const STATUS_REASSIGNED = '已改配'
export const STATUS_RESCHEDULED = '已改期'

export const STATUS_ORDER = [
  STATUS_PENDING_CHECK,
  STATUS_READY,
  STATUS_ISSUED,
  STATUS_RETURNED,
  STATUS_REJECTED,
]

/** 视为「已经实发」的签认状态（交回核对后仍占本箱本轮唯一签认名额）。 */
export const ISSUED_STATUSES = [STATUS_ISSUED, STATUS_RETURNED]

/** 预留/领用方仍可在本批查看的待办状态。 */
export const PENDING_PICKUP_STATUSES = [
  STATUS_RESERVED_UNCONFIRMED,
  '待确认',
  STATUS_PENDING_PICKUP,
  STATUS_REASSIGNED,
  STATUS_RESCHEDULED,
]

export const ACTION_RULES: Record<string, string> = {
  核对签认: STATUS_READY,
  实发签认: STATUS_ISSUED,
  归还核对: STATUS_RETURNED,
  驳回替用: STATUS_REJECTED,
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

// ---------------------------------------------------------------------------
// 情景常量（任务给定的标准办理场景，供视图、移动端与测试复用）
// ---------------------------------------------------------------------------

export const SCENARIO = {
  batchId: 'PC-20261208-DHADZ',
  round: '第1轮',
  site: '东湖街道安置点',
  boxNo: 'CM-M-07',
  alternateBoxNo: 'CM-M-09',
  deliverer: '王强',
  warehouse: 'WH-003',
  gapSpec: '儿童S',
  gapQuantity: 4,
  issuedSpec: '儿童M',
  signQuantity: 4,
  signoffId: 'TS-20261208-01',
  substitutionGroup: '育苗小学儿童转移一组',
  substitutionHandler: '林晓',
  reservationReceiptId: 'RSV-20261208-02',
  transferGroup: '东湖三小下一转移小组',
  boxStock: 12,
  today: '2026-12-08',
} as const

// ---------------------------------------------------------------------------
// 尺码解析：儿童 / 成人 与 S/M/L
// ---------------------------------------------------------------------------

export type SizeCategory = '儿童' | '成人' | '未知'

export interface SizeSpec {
  /** 原始规格文本 */
  raw: string
  /** 人群类别 */
  category: SizeCategory
  /** 规范化尺码码，如 S / M / L / XL；无法识别为空串 */
  code: string
  /** 规范化标签，如 儿童M、成人M；无法规范化时回退原文 */
  label: string
  isChild: boolean
  isAdult: boolean
  inChildRange: boolean
}

/** 儿童尺码范围（本任务核对的范围；S/M/L 为常用儿童码）。 */
export const CHILD_SIZE_RANGE = ['儿童S', '儿童M', '儿童L'] as const
export const CHILD_SIZE_CODES = ['S', 'M', 'L'] as const

const SIZE_LETTER_RE = /(XXXL|XXL|XS|XL|S|M|L)(?![A-Za-z])/i
const SIZE_WORD_RULES: Array<[RegExp, string]> = [
  [/xxxl|3xl/i, 'XXXL'],
  [/xxl|2xl/i, 'XXL'],
  [/xl(?![A-Za-z])/i, 'XL'],
  [/xs(?![A-Za-z])/i, 'XS'],
  [/小码|小号|小童|儿童小/, 'S'],
  [/中码|中号|中童/, 'M'],
  [/大码|大号|大童/, 'L'],
]

export function parseSizeSpec(input: unknown): SizeSpec {
  // 兼容直接传入已解析的 SizeSpec。
  if (input && typeof input === 'object') {
    const maybe = input as Partial<SizeSpec>
    if (typeof maybe.label === 'string' && typeof maybe.category === 'string' && typeof maybe.code === 'string') {
      return maybe as SizeSpec
    }
  }
  const raw = String(input ?? '').trim()
  const hasChild = /儿童|少儿|孩童|小孩|幼童|幼儿|小童|中童|大童|童/.test(raw)
  const hasAdult = /成人|成年|大人/.test(raw)
  const category: SizeCategory =
    hasChild && !hasAdult ? '儿童' : hasAdult && !hasChild ? '成人' : hasChild && hasAdult ? '未知' : '未知'

  let code = ''
  for (const [pattern, mapped] of SIZE_WORD_RULES) {
    if (pattern.test(raw)) {
      code = mapped
      break
    }
  }
  if (!code) {
    const letter = raw.match(SIZE_LETTER_RE)
    if (letter) code = letter[1].toUpperCase()
  }

  const label = category !== '未知' && code ? `${category}${code}` : raw
  return {
    raw,
    category,
    code,
    label,
    isChild: category === '儿童',
    isAdult: category === '成人',
    inChildRange: category === '儿童' && (CHILD_SIZE_CODES as readonly string[]).includes(code),
  }
}

/** 规范化规格标签，如「儿童 M」→「儿童M」；无法识别返回空串。 */
export function normalizeSizeSpec(input: unknown): string {
  const spec = parseSizeSpec(input)
  return spec.category === '未知' || !spec.code ? '' : spec.label
}

export function isChildSize(input: unknown): boolean {
  return parseSizeSpec(input).isChild
}

export function isAdultSize(input: unknown): boolean {
  return parseSizeSpec(input).isAdult
}

/** 是否落在认可的儿童尺码范围内（默认 S/M/L）。 */
export function inChildSizeRange(input: unknown, range: readonly string[] = CHILD_SIZE_RANGE): boolean {
  const spec = parseSizeSpec(input)
  if (!spec.isChild || !spec.code) return false
  const labels = range.map((item) => parseSizeSpec(item).label)
  return labels.includes(spec.label)
}

/** 两个规格是否为同一儿童尺码（如「儿童 M」与「儿童M」）。 */
export function isSameChildSize(a: unknown, b: unknown): boolean {
  const x = parseSizeSpec(a)
  const y = parseSizeSpec(b)
  return x.isChild && y.isChild && x.code !== '' && x.code === y.code
}

/**
 * 尺码替用是否成立：缺口规格与实际发出规格都必须在儿童尺码范围内。
 * 成人规格（哪怕码数相同，如成人 M）永远不能替用儿童缺口。
 */
export function canSubstituteSize(gapSpec: unknown, issuedSpec: unknown): boolean {
  return inChildSizeRange(gapSpec) && inChildSizeRange(issuedSpec)
}

/** 成人规格能否抵儿童缺口：永远 false（任务硬性规则）。 */
export function adultSizeCannotOffsetChildGap(gapSpec: unknown, offeredSpec: unknown): boolean {
  return parseSizeSpec(gapSpec).isChild && parseSizeSpec(offeredSpec).isAdult
}

// ---------------------------------------------------------------------------
// 通用行读取工具：同时兼容中文业务字段、英文别名与结构化入参
// ---------------------------------------------------------------------------

export type RowLike = EntryRow | Record<string, unknown>

function recordOf(row: RowLike): Record<string, any> {
  return row as Record<string, any>
}

/** 按候选字段名顺序取第一个非空值。 */
export function fieldOf(row: RowLike, ...keys: string[]): unknown {
  const rec = recordOf(row)
  for (const key of keys) {
    const value = rec[key]
    if (value !== undefined && value !== null && String(value).trim() !== '') return value
  }
  return undefined
}

export function textOf(row: RowLike, ...keys: string[]): string {
  const value = fieldOf(row, ...keys)
  return value === undefined ? '' : String(value).trim()
}

export function toFiniteNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN
  if (value === undefined || value === null || String(value).trim() === '') return NaN
  const matched = String(value).replace(/[,，\s]/g, '').match(/-?\d+(?:\.\d+)?/)
  return matched ? Number.parseFloat(matched[0]) : NaN
}

/** 宽松相等：忽略空白与全角/半角空格差异。 */
export function looseTextEqual(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => String(v ?? '').replace(/[\s　]/g, '')
  const x = norm(a)
  const y = norm(b)
  return x !== '' && x === y
}

/** 宽松包含：用于「王强」匹配「王强（仓库交货）」之类。 */
export function looseTextIncludes(haystack: unknown, needle: unknown): boolean {
  const norm = (v: unknown) => String(v ?? '').replace(/[\s　]/g, '')
  const h = norm(haystack)
  const n = norm(needle)
  return h !== '' && n !== '' && h.includes(n)
}

const YES_VALUES = new Set(['是', '符合', '已满足', '满足', '已核对', 'true', 'yes', 'y', 'ok', '1'])
const NO_VALUES = new Set(['否', '不符合', '不满足', '未满足', 'false', 'no', 'n', '0'])

/** 识别「是/符合/true/1」等肯定登记；无法判断返回 null。 */
export function readYesNo(value: unknown): boolean | null {
  if (value === true || value === 1) return true
  if (value === false || value === 0) return false
  const s = String(value ?? '').trim().toLowerCase()
  if (!s) return null
  if (YES_VALUES.has(s)) return true
  if (NO_VALUES.has(s)) return false
  if (s.includes('符合') || s.includes('满足') || s.includes('已批准')) return true
  if (s.includes('不') || s.includes('未')) return false
  return null
}

export const FIELD_ALIASES = {
  signoffId: ['签认编号', '签认号', '替用签认编号', 'signoffId', 'signoffNo'],
  batchId: ['批次编号', '批次号', '本批编号', 'batchId', 'batchNo'],
  round: ['轮次', '办理轮次', '本轮', 'round', 'roundNo'],
  site: ['安置点', '安置点名称', '办理地点', 'site', 'resettlementSite'],
  group: ['替用小组', '领用小组', '领用组', '领用单位', '交回小组', '归还小组', '申请小组', '小组', 'group', 'applicantGroup'],
  handler: ['经办人', '领用人', '申请人', '归还人', 'handler', 'applicant'],
  gapSpec: ['缺口规格', '缺口尺码', '原缺口规格', '需求规格', '儿童缺口规格', 'gapSpec', 'gapSize'],
  gapQuantity: ['缺口数量', 'S缺口数量', '缺口件数', '缺口数', 'gapQuantity', 'gapQty'],
  verifiedGap: ['已核对缺口', '已核对缺口数量', '核对缺口数量', '已核对儿童尺码缺口', 'verifiedGap', 'verifiedGapQuantity'],
  gapChecked: ['缺口核对状态', '缺口已核对', '核对状态', 'gapCheckedStatus'],
  issuedSpec: ['实发规格', '实际发出规格', '发出规格', '替用规格', '签认规格', '实发尺码', '实发采购标准', 'issuedSpec', 'actualSpec', 'issuedSize'],
  signQuantity: ['签认数量', '替用数量', '实发数量', '签认件数', '替用件数', 'signQuantity', 'quantity', 'qty'],
  boxNo: ['箱号', '货箱号', '箱编号', 'BOX编号', 'boxNo', 'boxNumber'],
  deliverer: ['原交货人', '交货人', '发货人', '原发货人', 'deliverer', 'delivererName'],
  eligible: ['符合儿童尺码标准', '符合儿童尺码使用标准', '符合儿童标准', '儿童尺码符合', '使用标准符合', '来办人符合标准', 'recipientEligible', 'eligible'],
  distribution: ['配发条件', '符合配发条件', '配发条件满足', '配发是否符合', 'distributionReady', 'distribution'],
  boxStock: ['箱内数量', '箱库存', '箱存数量', '箱内库存', 'boxStock', 'stock'],
  boxSpec: ['箱内规格', '箱规格', '箱装规格', '箱内规格型号', 'boxSpec'],
  receiptNo: ['预留回执号', '回执编号', '原预留回执', '预留回执', 'receiptNo', 'reservationReceipt'],
  reservationStatus: ['预留状态', '确认状态', '预留确认状态', 'reservationStatus'],
  phoneStatus: ['手机状态', '手机同步状态', 'phoneStatus'],
} as const

function readAlias(row: RowLike, key: keyof typeof FIELD_ALIASES): unknown {
  return fieldOf(row, ...(FIELD_ALIASES[key] as readonly string[]))
}

// ---------------------------------------------------------------------------
// 签认核对（核心认可规则）
// ---------------------------------------------------------------------------

export interface SizeSubstitutionEvaluation {
  ok: boolean
  /** 同 ok：核对是否通过（便于不同测试约定使用 valid 命名） */
  valid: boolean
  /** 错误原因（不认可时非空） */
  errors: string[]
  /** 提示（不影响认可） */
  warnings: string[]
  /** 综合是否认可替用（规格范围 + 数量上限 + 明确的资格/条件否定） */
  recognized: boolean
  gap: SizeSpec
  issued: SizeSpec
  gapQuantity: number
  verifiedGapQuantity: number
  /** 签认上限 = 已核对的儿童尺码缺口 */
  cap: number
  signQuantity: number
  /** 实发采购标准：以实际发出的儿童规格为准 */
  actualProcurementStandard: string
  crossSize: boolean
  withinChildRange: boolean
  /** null 表示未登记资格字段；true/false 为明确登记结果 */
  eligible: boolean | null
  distributionOk: boolean | null
  boxStockOk: boolean | null
  signoffId: string
  boxNo: string
  deliverer: string
  group: string
  batchId: string
  round: string
}

function integerOrNaN(value: unknown): number {
  const n = toFiniteNumber(value)
  return Number.isInteger(n) ? n : NaN
}

/**
 * 核对一次尺码替用。入参可以是签认行（EntryRow / 中文键）或结构化对象。
 * 纯函数：不修改入参，不读写存储。
 */
export function evaluateSizeSubstitution(input: RowLike | Record<string, unknown>): SizeSubstitutionEvaluation {
  const row = input as RowLike
  const errors: string[] = []
  const warnings: string[] = []

  const signoffId = textOf(row, ...FIELD_ALIASES.signoffId)
  const batchId = textOf(row, ...FIELD_ALIASES.batchId)
  const round = textOf(row, ...FIELD_ALIASES.round)
  const boxNo = textOf(row, ...FIELD_ALIASES.boxNo)
  const deliverer = textOf(row, ...FIELD_ALIASES.deliverer)
  const group = textOf(row, ...FIELD_ALIASES.group)

  const gapRaw = textOf(row, ...FIELD_ALIASES.gapSpec)
  const issuedRaw = textOf(row, ...FIELD_ALIASES.issuedSpec)
  const gap = parseSizeSpec(gapRaw)
  const issued = parseSizeSpec(issuedRaw)

  // 数量先解析，规格报错文案也需要缺口件数。
  const gapQuantity = integerOrNaN(readAlias(row, 'gapQuantity'))
  const signQuantity = integerOrNaN(readAlias(row, 'signQuantity'))

  if (!gapRaw) {
    errors.push('缺少儿童尺码缺口规格（例如 儿童S），无法确定替用缺口')
  } else if (!inChildSizeRange(gap)) {
    errors.push(
      `缺口规格「${gapRaw}」不在儿童尺码范围（${CHILD_SIZE_RANGE.join('、')}），只能按儿童尺码缺口办理替用签认`,
    )
  }

  if (!issuedRaw) {
    errors.push('缺少实际发出规格；实发采购标准必须以实际发出的儿童规格为准（例如 儿童M）')
  } else if (issued.isAdult) {
    const gapCode = gap.code ? ` ${gap.code}` : ''
    const gapCount = Number.isFinite(gapQuantity) && gapQuantity > 0 ? ` ${gapQuantity} 件` : ''
    errors.push(
      `实际发出规格「${issuedRaw}」属于成人尺码：成人 M 始终不能替用儿童${gapCode} 缺口的${gapCount}，签认只认可儿童尺码范围内的替用`,
    )
  } else if (!inChildSizeRange(issued)) {
    errors.push(`实际发出规格「${issuedRaw}」不在儿童尺码范围（${CHILD_SIZE_RANGE.join('、')}），不能认可替用`)
  }

  if (!Number.isFinite(gapQuantity) || gapQuantity <= 0) {
    errors.push('儿童尺码缺口数量必须是大于 0 的整数')
  }

  // 签认上限取「已核对缺口」；未单独登记核对数时，若缺口已标记核对，则以申报缺口为准。
  let verifiedGapQuantity = integerOrNaN(readAlias(row, 'verifiedGap'))
  if (!Number.isFinite(verifiedGapQuantity) || verifiedGapQuantity <= 0) {
    const checkedStatus = textOf(row, ...FIELD_ALIASES.gapChecked)
    if (checkedStatus && /已核对|核对通过|已核实|核对一致/.test(checkedStatus) && Number.isFinite(gapQuantity)) {
      verifiedGapQuantity = gapQuantity
    } else if (Number.isFinite(gapQuantity) && gapQuantity > 0) {
      // 情景中缺口数即已核对数（四件缺口已现场清点核对）。
      verifiedGapQuantity = gapQuantity
      if (!checkedStatus) warnings.push('未登记「已核对缺口」，暂按申报缺口数量作为签认上限，请补缺口核对记录')
    }
  }
  if (!Number.isFinite(verifiedGapQuantity) || verifiedGapQuantity <= 0) {
    errors.push('缺少已核对的儿童尺码缺口数量，签认上限无法确定')
  }
  const cap = Number.isFinite(verifiedGapQuantity) && verifiedGapQuantity > 0 ? Math.floor(verifiedGapQuantity) : 0

  if (!Number.isFinite(signQuantity) || signQuantity <= 0) {
    errors.push('签认数量必须是大于 0 的整数')
  } else if (cap > 0 && signQuantity > cap) {
    errors.push(
      `签认数量 ${signQuantity} 超过已核对的儿童尺码缺口上限 ${cap}：签认上限为已核对缺口，最多签认 ${cap} 件`,
    )
  }

  const eligibleRaw = readAlias(row, 'eligible')
  const eligible = eligibleRaw === undefined ? null : readYesNo(eligibleRaw)
  if (eligible === false) {
    errors.push('来办人不符合儿童尺码的使用标准，不予认可尺码替用')
  } else if (eligible === null && eligibleRaw !== undefined && String(eligibleRaw).trim() !== '') {
    warnings.push(`「符合儿童尺码标准」登记值「${String(eligibleRaw)}」无法识别，请登记 是/否`)
  }

  const distributionRaw = readAlias(row, 'distribution')
  const distributionOk = distributionRaw === undefined || String(distributionRaw).trim() === '' ? null : readYesNo(distributionRaw)
  if (distributionOk === false) {
    errors.push('不符合配发条件，不予认可尺码替用')
  }

  const boxStock = toFiniteNumber(readAlias(row, 'boxStock'))
  let boxStockOk: boolean | null = null
  if (Number.isFinite(boxStock) && boxStock >= 0 && Number.isFinite(signQuantity) && signQuantity > 0) {
    boxStockOk = boxStock >= signQuantity
    if (!boxStockOk) {
      errors.push(`箱号「${boxNo || '未登记'}」儿童规格库存 ${boxStock} 件，不足本次签认 ${signQuantity} 件`)
    }
  }
  const boxSpecRaw = textOf(row, ...FIELD_ALIASES.boxSpec)
  if (boxSpecRaw && issuedRaw && !isSameChildSize(boxSpecRaw, issuedRaw)) {
    errors.push(`箱内规格「${boxSpecRaw}」与实际发出规格「${issuedRaw}」不一致，不能按该箱实发`)
  }

  const withinChildRange = gap.inChildRange && issued.inChildRange
  const crossSize = Boolean(gap.code && issued.code && gap.code !== issued.code)
  const actualProcurementStandard = issued.label || normalizeSizeSpec(issuedRaw)

  const ok = errors.length === 0
  const recognized = ok && eligible !== false && distributionOk !== false

  return {
    ok,
    valid: ok,
    errors,
    warnings,
    recognized,
    gap,
    issued,
    gapQuantity: Number.isFinite(gapQuantity) ? gapQuantity : 0,
    verifiedGapQuantity: Number.isFinite(verifiedGapQuantity) ? verifiedGapQuantity : 0,
    cap,
    signQuantity: Number.isFinite(signQuantity) ? signQuantity : 0,
    actualProcurementStandard,
    crossSize,
    withinChildRange,
    eligible,
    distributionOk,
    boxStockOk,
    signoffId,
    boxNo,
    deliverer,
    group,
    batchId,
    round,
  }
}

/** 模块表单校验：返回错误消息数组（与其它 domain 模块 validate 风格一致）。 */
export function validate(values: Record<string, string>): string[] {
  const missing = REQUIRED_FIELDS.filter((field) => !String(values[field] ?? '').trim())
  const evaluation = evaluateSizeSubstitution(values as unknown as RowLike)
  return [...missing, ...evaluation.errors]
}

/** 仅返回核对错误消息（不含必填缺失的重复措辞时可直接用）。 */
export function validateSizeSubstitution(input: RowLike | Record<string, unknown>): string[] {
  return evaluateSizeSubstitution(input).errors
}

/** 兼容别名：校验替用签认。 */
export const validateSubstitution = validateSizeSubstitution
export const validateSignoff = validateSizeSubstitution

/** 是否认可本次替用（布尔）。 */
export function canRecognizeSubstitution(input: RowLike | Record<string, unknown>): boolean {
  return evaluateSizeSubstitution(input).recognized
}

export const isSubstitutionAllowed = canRecognizeSubstitution
export const approveSubstitution = canRecognizeSubstitution

/** 签认上限（已核对儿童尺码缺口）。 */
export function signoffCap(input: RowLike | Record<string, unknown>): number {
  return evaluateSizeSubstitution(input).cap
}

/** 实发采购标准（实际发出的儿童规格规范化标签）。 */
export function actualProcurementStandard(input: RowLike | Record<string, unknown>): string {
  return evaluateSizeSubstitution(input).actualProcurementStandard
}

/** 来办人是否符合儿童尺码使用标准（三态：true/false/null 未登记）。 */
export function checkRecipientEligible(input: RowLike | Record<string, unknown>): boolean | null {
  return evaluateSizeSubstitution(input).eligible
}

// ---------------------------------------------------------------------------
// 签认行 / 预留行判定与查询
// ---------------------------------------------------------------------------

export function isSignoffRow(row: RowLike): boolean {
  const docType = textOf(row, '单据类型')
  if (docType === ENTITY || docType === '尺码替用签认') return true
  const no = textOf(row, ...FIELD_ALIASES.signoffId)
  if (!no) return false
  // 缺口核对单也可能登记「签认编号」，但真正的替用签认必须带实发规格或签认数量。
  return Boolean(textOf(row, ...FIELD_ALIASES.issuedSpec) || fieldOf(row, ...FIELD_ALIASES.signQuantity))
}

export function isReservationRow(row: RowLike): boolean {
  const docType = textOf(row, '单据类型')
  if (docType === '预留回执' || docType === 'M预留' || docType === '预留') return true
  if (textOf(row, ...FIELD_ALIASES.receiptNo)) return true
  const status = String((row as EntryRow).status ?? '')
  return PENDING_PICKUP_STATUSES.includes(status) && Boolean(textOf(row, ...FIELD_ALIASES.boxNo)) && !isSignoffRow(row)
}

/** 该签认是否已经实发（含已交回核对）。 */
export function isIssuedSignoff(row: RowLike): boolean {
  if (!isSignoffRow(row)) return false
  const status = String((row as EntryRow).status ?? '')
  if (ISSUED_STATUSES.includes(status)) return true
  return textOf(row, '实发状态') === '已实发'
}

export function findSignoff(rows: EntryRow[], idOrNo: string | number | undefined): EntryRow | undefined {
  if (idOrNo === undefined || idOrNo === '') return undefined
  const target = String(idOrNo)
  return rows.find(
    (row) => String(row.id) === target || textOf(row, ...FIELD_ALIASES.signoffId) === target,
  )
}

export interface IssuedChildrenMQuery {
  deliverer?: string
  boxNo?: string
  spec?: string
  batchId?: string
  round?: string
  group?: string
}

/**
 * 查询已经实发的儿童 M 签认。
 * 默认只返回「已实发 + 实际规格为儿童M」的签认；可按原交货人、箱号等收敛。
 * 任务要求：已经实发的儿童 M 应按原交货人和箱号查询。
 */
export function queryIssuedChildrenM(rows: EntryRow[], query: IssuedChildrenMQuery = {}): EntryRow[] {
  return rows.filter((row) => {
    if (!isIssuedSignoff(row)) return false
    const spec = parseSizeSpec(textOf(row, ...FIELD_ALIASES.issuedSpec) || textOf(row, '规格型号'))
    if (query.spec) {
      const wanted = parseSizeSpec(query.spec)
      if (!(wanted.category === spec.category && wanted.code === spec.code)) return false
    } else if (spec.label !== '儿童M') {
      // 本任务核对的是儿童 M；其它儿童规格不进该查询结果。
      return false
    }
    if (query.deliverer && !looseTextIncludes(textOf(row, ...FIELD_ALIASES.deliverer), query.deliverer)) return false
    if (query.boxNo && !looseTextEqual(textOf(row, ...FIELD_ALIASES.boxNo), query.boxNo)) return false
    if (query.batchId && !looseTextEqual(textOf(row, ...FIELD_ALIASES.batchId), query.batchId)) return false
    if (query.round && !looseTextEqual(textOf(row, ...FIELD_ALIASES.round), query.round)) return false
    if (query.group && !looseTextIncludes(textOf(row, ...FIELD_ALIASES.group), query.group)) return false
    return true
  })
}

/** 按原交货人 + 箱号查询已实发儿童 M（任务指定查询入口）。 */
export function findIssuedByDelivererAndBox(rows: EntryRow[], deliverer: string, boxNo: string): EntryRow[] {
  return queryIssuedChildrenM(rows, { deliverer, boxNo })
}

export const queryIssuedByDelivererAndBox = findIssuedByDelivererAndBox
export const issuedChildrenMByBox = (rows: EntryRow[], boxNo: string, deliverer?: string) =>
  queryIssuedChildrenM(rows, { boxNo, deliverer })

/** 取某箱某轮所有已实发签认。 */
export function issuedSignoffsForBoxRound(rows: EntryRow[], boxNo: string, round?: string): EntryRow[] {
  return rows.filter((row) => {
    if (!isIssuedSignoff(row)) return false
    if (!looseTextEqual(textOf(row, ...FIELD_ALIASES.boxNo), boxNo)) return false
    if (round && !looseTextEqual(textOf(row, ...FIELD_ALIASES.round), round)) return false
    return true
  })
}

export interface SingleIssuedCheck {
  ok: boolean
  errors: string[]
  existing: EntryRow[]
}

/**
 * 同一箱同一轮只能保一张已实发签认（至多一张）。
 * - 不传 excludeId：台账中该箱本轮已实发签认数量必须 ≤ 1；
 * - 传 excludeId（正在落盘的签认）：排除自身后不得再有其它已实发签认。
 */
export function assertSingleIssuedSignoff(
  rows: EntryRow[],
  boxNo: string,
  round?: string,
  excludeId?: string | number,
): SingleIssuedCheck {
  const issued = issuedSignoffsForBoxRound(rows, boxNo, round)
  const others = excludeId === undefined
    ? issued
    : issued.filter((row) => String(row.id) !== String(excludeId) && textOf(row, ...FIELD_ALIASES.signoffId) !== String(excludeId))
  const violating = excludeId === undefined ? others.filter((_, index) => index > 0) : others
  if (violating.length === 0) return { ok: true, errors: [], existing: others }
  const names = violating
    .map((row) => `${textOf(row, ...FIELD_ALIASES.signoffId) || `#${row.id}`}（${textOf(row, ...FIELD_ALIASES.group) || '未知小组'}）`)
    .join('、')
  return {
    ok: false,
    errors: [`箱号「${boxNo}」${round ? `「${round}」` : ''}违反规则「同一箱同一轮只能保一张已实发签认」，冲突签认：${names}`],
    existing: others,
  }
}

export const ensureSingleIssuedSignoff = assertSingleIssuedSignoff
export const checkSingleIssued = assertSingleIssuedSignoff

// ---------------------------------------------------------------------------
// 同箱冲突检测与裁定
// ---------------------------------------------------------------------------

export type ConflictDecision = 'substitution-takes' | 'keep-reservation'

export interface BoxClaimView {
  row: EntryRow
  kind: 'substitution' | 'reservation' | 'document'
  claimId: string
  group: string
  spec: SizeSpec
  quantity: number
  boxNo: string
  round: string
  batchId: string
  active: boolean
  confirmed: boolean
}

export interface BoxConflict {
  boxNo: string
  round: string
  batchId: string
  specLabel: string
  claims: BoxClaimView[]
  substitutionClaim?: BoxClaimView
  reservationClaim?: BoxClaimView
  warehouseApprovedSharedBox: boolean
  adjustmentAllowedBeforePickup: boolean
}

const INACTIVE_STATUSES = ['已撤回', '已作废', '已驳回', '已撤销', '已拒绝']

function claimView(row: EntryRow): BoxClaimView | null {
  const boxNo = textOf(row, ...FIELD_ALIASES.boxNo)
  if (!boxNo) return null
  const status = String(row.status ?? '')
  const active = !INACTIVE_STATUSES.some((s) => status.includes(s))
  const spec = parseSizeSpec(
    textOf(row, ...FIELD_ALIASES.issuedSpec) ||
      textOf(row, '规格型号') ||
      textOf(row, '规格') ||
      textOf(row, ...FIELD_ALIASES.gapSpec),
  )
  const quantity = toFiniteNumber(
    fieldOf(row, ...FIELD_ALIASES.signQuantity, ...FIELD_ALIASES.gapQuantity, '预留数量', '数量'),
  )
  const kind: BoxClaimView['kind'] = isSignoffRow(row)
    ? 'substitution'
    : isReservationRow(row)
      ? 'reservation'
      : 'document'
  const confirmRaw = fieldOf(row, ...FIELD_ALIASES.reservationStatus, '确认状态', '是否确认')
  const confirmed = /已确认|确认$|是/.test(String(confirmRaw ?? '')) || status === '已确认' || status === STATUS_PENDING_PICKUP
  return {
    row,
    kind,
    claimId: textOf(row, ...FIELD_ALIASES.signoffId, ...FIELD_ALIASES.receiptNo) || `#${row.id}`,
    group: textOf(row, ...FIELD_ALIASES.group, '归还人', '申请人'),
    spec,
    quantity: Number.isFinite(quantity) ? quantity : 0,
    boxNo,
    round: textOf(row, ...FIELD_ALIASES.round),
    batchId: textOf(row, ...FIELD_ALIASES.batchId),
    active,
    confirmed,
  }
}

/** 列出某箱（或全部箱）上的有效领用主张。 */
export function claimsOnBox(rows: EntryRow[], boxNo?: string): BoxClaimView[] {
  return rows
    .map(claimView)
    .filter((claim): claim is BoxClaimView => claim !== null)
    .filter((claim) => claim.active)
    .filter((claim) => (boxNo ? looseTextEqual(claim.boxNo, boxNo) : true))
}

function sharedBoxApprovalFlags(rows: EntryRow[], conflict: { boxNo: string; batchId: string }): {
  approved: boolean
  adjustable: boolean
} {
  let approved: boolean | null = null
  let adjustable: boolean | null = null
  for (const row of rows) {
    const sameBox = looseTextEqual(textOf(row, ...FIELD_ALIASES.boxNo), conflict.boxNo)
    const sameBatch = !conflict.batchId || looseTextEqual(textOf(row, ...FIELD_ALIASES.batchId), conflict.batchId)
    if (!sameBox && !sameBatch) continue
    const approvedRaw = fieldOf(row, '仓库批准同箱', '批准两组同箱', '仓库已批准同箱', '允许同箱', 'warehouseApprovedSharedBox')
    if (approvedRaw !== undefined) approved = readYesNo(approvedRaw) ?? approved
    const adjustRaw = fieldOf(row, '允许领取前调整预留', '领取前可调整预留', '允许调整预留', '未领取前可调整', 'adjustmentAllowedBeforePickup')
    if (adjustRaw !== undefined) adjustable = readYesNo(adjustRaw) ?? adjustable
  }
  // 任务情景中仓库已批准同箱并允许领取前调整；登记为「否」时才构成硬约束。
  return { approved: approved !== false, adjustable: adjustable !== false }
}

/**
 * 检测同一箱同一轮上的两份儿童 M 领用冲突（替用签认 + 未确认预留）。
 * 不传 boxNo 时自动找出第一处冲突。
 */
export function detectBoxConflict(rows: EntryRow[], boxNo?: string, round?: string): BoxConflict | null {
  const claims = claimsOnBox(rows, boxNo).filter((c) => !round || looseTextEqual(c.round, round) || !c.round)
  const groups = new Map<string, BoxClaimView[]>()
  for (const claim of claims) {
    const key = `${claim.boxNo}@@${claim.round || '-'}@@${claim.spec.label || claim.spec.raw}`
    const list = groups.get(key) ?? []
    list.push(claim)
    groups.set(key, list)
  }
  for (const list of groups.values()) {
    const meaningful = list.filter((c) => c.kind !== 'document' || c.spec.isChild)
    if (meaningful.length < 2) continue
    const substitution = meaningful.find((c) => c.kind === 'substitution')
    const reservation = meaningful.find((c) => c.kind === 'reservation')
    const first = meaningful[0]
    const flags = sharedBoxApprovalFlags(rows, { boxNo: first.boxNo, batchId: first.batchId })
    return {
      boxNo: first.boxNo,
      round: first.round,
      batchId: first.batchId,
      specLabel: first.spec.label || first.spec.raw,
      claims: meaningful,
      substitutionClaim: substitution,
      reservationClaim: reservation,
      warehouseApprovedSharedBox: flags.approved,
      adjustmentAllowedBeforePickup: flags.adjustable,
    }
  }
  return null
}

export function normalizeDecision(input: unknown): ConflictDecision | null {
  const raw = String(input ?? '').trim()
  const key = raw.toLowerCase().replace(/[\s_]+/g, '-')
  const takes = [
    'substitution-takes',
    'substitution',
    'take-substitution',
    'substitution_takes',
    'substitutiontakes',
    'winner-substitution',
    'b',
  ]
  const keep = [
    'keep-reservation',
    'keep',
    'keep-first',
    'keep-first-reservation',
    'keep_original',
    'keeporiginal',
    'winner-reservation',
    'a',
  ]
  if (takes.includes(key) || /替用组.*(拿走|取货|取)|现场替用组拿走|替用组取货/.test(raw)) return 'substitution-takes'
  if (keep.includes(key) || /保.*第一份.*预留|保留.*预留|继续保.*预留|保留原预留/.test(raw)) return 'keep-reservation'
  return null
}

export interface ReservationDestination {
  /** reassign-box=改配其它箱；reschedule=改期；keep-box=保留原箱 */
  mode?: 'reassign-box' | 'reschedule' | 'keep-box'
  boxNo?: string
  date?: string
  batchId?: string
  note?: string
}

export interface AdjudicateInput {
  rows: EntryRow[]
  /** 替用签认编号或行 id；缺省时取冲突中的替用主张 */
  signoffId?: string | number
  conflict?: BoxConflict | null
  boxNo?: string
  round?: string
  decision: ConflictDecision | string
  destination?: ReservationDestination
  warehouseApprovedSharedBox?: boolean
  adjustmentAllowedBeforePickup?: boolean
  operator?: string
  date?: string
}

export interface AdjudicationResult {
  ok: boolean
  errors: string[]
  message: string
  rows: EntryRow[]
  decision: ConflictDecision | null
  conflict: BoxConflict | null
  signoff?: EntryRow
  reservation?: EntryRow
  destinationText: string
}

function todayText(input?: string): string {
  if (input && input.trim()) return input.trim()
  return new Date().toISOString().slice(0, 10)
}

function appendTrail(row: EntryRow, event: string): EntryRow {
  const previous = textOf(row, '办理轨迹')
  const line = `${todayText()} ${event}`
  return { ...row, 办理轨迹: previous ? `${previous} ｜ ${line}` : line }
}

function destinationDescription(dest: ReservationDestination | undefined, reservation: EntryRow, conflict: BoxConflict): string {
  const mode = dest?.mode ?? 'reassign-box'
  const receipt = textOf(reservation, ...FIELD_ALIASES.receiptNo) || `#${reservation.id}`
  if (mode === 'keep-box') {
    return `原预留回执 ${receipt} 保留在原箱 ${conflict.boxNo}，预留继续有效`
  }
  if (mode === 'reschedule') {
    const date = dest?.date || textOf(reservation, '改期日期') || '下一批次'
    const batch = dest?.batchId || textOf(reservation, ...FIELD_ALIASES.batchId) || conflict.batchId
    return `原预留回执 ${receipt} 保留去向：改期至 ${date}${batch ? `（批次 ${batch}）` : ''}，仍在本批可查待领`
  }
  const newBox =
    dest?.boxNo || textOf(reservation, '调剂箱号', '改配箱号', '备选箱号') || SCENARIO.alternateBoxNo
  const qty = toFiniteNumber(fieldOf(reservation, ...FIELD_ALIASES.signQuantity, ...FIELD_ALIASES.gapQuantity, '预留数量')) || 0
  return `原预留回执 ${receipt} 保留去向：改配至箱号 ${newBox}（儿童M ${qty || ''}件），回执与调整记录留存`
}

/**
 * 裁定同箱冲突并返回归约后的全新行数组（纯函数，不触碰存储）。
 * 两种合法裁定都保证：原预留回执不删除、去向可追溯；本箱本轮最多一张已实发签认。
 */
export function adjudicateBoxConflict(input: AdjudicateInput): AdjudicationResult {
  const decision = normalizeDecision(input.decision)
  const fail = (errors: string[], rows = input.rows): AdjudicationResult => ({
    ok: false,
    errors,
    message: errors.join('；'),
    rows,
    decision,
    conflict: input.conflict ?? null,
    destinationText: '',
  })
  if (!decision) return fail([`无法识别的冲突处理决定：${String(input.decision)}`])

  const conflict = input.conflict ?? detectBoxConflict(input.rows, input.boxNo, input.round)
  if (!conflict) return fail([`未在箱号「${input.boxNo || '全部'}」${input.round ? `「${input.round}」` : ''}上检测到两份领用冲突`])

  const approved = input.warehouseApprovedSharedBox ?? conflict.warehouseApprovedSharedBox
  const adjustable = input.adjustmentAllowedBeforePickup ?? conflict.adjustmentAllowedBeforePickup
  if (approved === false) {
    return fail(['仓库未批准这两组使用同一箱，不能按同箱冲突裁定'])
  }

  let signoff = input.signoffId !== undefined ? findSignoff(input.rows, input.signoffId) : conflict.substitutionClaim?.row
  if (!signoff && conflict.substitutionClaim) signoff = conflict.substitutionClaim.row
  if (!signoff || !isSignoffRow(signoff)) {
    return fail(['冲突中缺少尺码替用签认单据，无法办理替用签认'])
  }
  const reservation = conflict.reservationClaim?.row ??
    input.rows.find((row) => isReservationRow(row) && looseTextEqual(textOf(row, ...FIELD_ALIASES.boxNo), conflict.boxNo))
  if (!reservation) {
    return fail(['冲突中缺少下一转移小组的预留回执，无法保留或重排原预留'])
  }

  // 替用签认自身必须通过核对（儿童范围 + 上限 + 资格/条件）。
  const evaluation = evaluateSizeSubstitution(signoff)
  if (!evaluation.ok) {
    return fail([`替用签认核对不通过：${evaluation.errors.join('；')}`])
  }

  const date = todayText(input.date)
  const receiptNo = textOf(reservation, ...FIELD_ALIASES.receiptNo) || `RSV-#${reservation.id}`
  const destinationText = destinationDescription(input.destination, reservation, conflict)

  // 已存在的本箱本轮已实发签认（排除自身）→ 唯一签认约束。
  const uniqueness = assertSingleIssuedSignoff(input.rows, conflict.boxNo, conflict.round || evaluation.round, signoff.id)
  const alreadyIssuedSelf = isIssuedSignoff(signoff)

  const nextRows = input.rows.map((row) => ({ ...row }))
  const signoffIndex = nextRows.findIndex((row) => row.id === signoff!.id)
  const reservationIndex = nextRows.findIndex((row) => row.id === reservation!.id)
  let nextSignoff = nextRows[signoffIndex]
  let nextReservation = nextRows[reservationIndex]

  const operatorText = input.operator ? `（裁定人 ${input.operator}）` : ''

  if (decision === 'substitution-takes') {
    if (!adjustable && !alreadyIssuedSelf) {
      return fail(['仓库只批准同箱、未允许实际领取前调整预留，不能把预留让出给现场替用组'])
    }
    if (!uniqueness.ok && !alreadyIssuedSelf) {
      return fail(uniqueness.errors)
    }
    // 1) 替用组取货：签认落为「已实发签认」，且是本箱本轮唯一一张。
    nextSignoff = appendTrail(
      {
        ...nextSignoff,
        status: STATUS_ISSUED,
        pending: false,
        abnormal: false,
        实发状态: '已实发',
        实发日期: date,
        实发箱号: conflict.boxNo,
        冲突处理: '现场替用组拿走并重新安排预留',
        处理决定: decision,
        冲突回执: receiptNo,
        原预留去向: destinationText,
      },
      `${date} 冲突裁定：现场替用组（${evaluation.group || textOf(signoff, ...FIELD_ALIASES.group)}）取走箱 ${conflict.boxNo} 的 ${evaluation.actualProcurementStandard} ${evaluation.signQuantity} 件；本箱本轮保留唯一已实发签认 ${textOf(signoff, ...FIELD_ALIASES.signoffId) || `#${signoff.id}`}${operatorText}`,
    )
    // 2) 原预留回执保留，去向落账（改配或改期），单据不删除。
    const mode = input.destination?.mode ?? (input.destination?.date ? 'reschedule' : 'reassign-box')
    nextReservation = appendTrail(
      {
        ...nextReservation,
        冲突处理: '同箱冲突已裁定：替用组取货',
        处理决定: decision,
        原预留去向: destinationText,
        回执保留: '是',
        去向记录时间: date,
        手机状态: textOf(reservation, ...FIELD_ALIASES.phoneStatus) || '待手机返回同步',
      } as EntryRow,
      `${date} 原预留回执 ${receiptNo} 调整：${destinationText}${operatorText}`,
    )
    if (mode === 'reschedule') {
      nextReservation = {
        ...nextReservation,
        status: STATUS_RESCHEDULED,
        pending: true,
        改期日期: input.destination?.date || textOf(reservation, '改期日期') || '',
        待领状态: STATUS_PENDING_PICKUP,
      }
    } else if (mode === 'keep-box') {
      nextReservation = { ...nextReservation, status: STATUS_PENDING_PICKUP, pending: true, 待领状态: STATUS_PENDING_PICKUP }
    } else {
      nextReservation = {
        ...nextReservation,
        status: STATUS_REASSIGNED,
        pending: true,
        改配箱号: input.destination?.boxNo || textOf(reservation, '调剂箱号', '改配箱号', '备选箱号') || SCENARIO.alternateBoxNo,
        待领状态: STATUS_PENDING_PICKUP,
      }
    }
    nextRows[signoffIndex] = nextSignoff
    nextRows[reservationIndex] = nextReservation

    return {
      ok: true,
      errors: [],
      message: `已裁定现场替用组取货：签认 ${textOf(signoff, ...FIELD_ALIASES.signoffId) || `#${signoff.id}`} 按 ${evaluation.actualProcurementStandard} ${evaluation.signQuantity} 件在箱 ${conflict.boxNo}（原交货人 ${evaluation.deliverer || textOf(signoff, ...FIELD_ALIASES.deliverer)}）实发，成为本箱本轮唯一已实发签认；原预留回执 ${receiptNo} 已保留去向（${destinationText}）。`,
      rows: nextRows,
      decision,
      conflict,
      signoff: nextSignoff,
      reservation: nextReservation,
      destinationText,
    }
  }

  // decision === 'keep-reservation'
  if (alreadyIssuedSelf) {
    // 第一份签认已经实发：「继续保第一份已发的预留」= 维持该已实发签认，重排另一张预留。
    if (!adjustable) return fail(['未允许领取前调整预留，无法为已发签认重排冲突预留'])
    if (!uniqueness.ok) return fail(uniqueness.errors)
    nextSignoff = appendTrail(
      {
        ...nextSignoff,
        status: STATUS_ISSUED,
        pending: false,
        冲突处理: '继续保第一份已发的预留（签认维持已实发）',
        处理决定: decision,
        冲突回执: receiptNo,
        原预留去向: destinationText,
      },
      `${date} 冲突裁定：保留第一份已实发签认 ${textOf(signoff, ...FIELD_ALIASES.signoffId) || `#${signoff.id}`}；预留回执 ${receiptNo} 另行重排${operatorText}`,
    )
    nextReservation = appendTrail(
      {
        ...nextReservation,
        status: STATUS_REASSIGNED,
        pending: true,
        冲突处理: '第一份已发预留保留，本组预留重新安排',
        处理决定: decision,
        原预留去向: destinationText,
        回执保留: '是',
        去向记录时间: date,
        改配箱号: input.destination?.boxNo || textOf(reservation, '调剂箱号', '改配箱号', '备选箱号') || SCENARIO.alternateBoxNo,
        待领状态: STATUS_PENDING_PICKUP,
      },
      `${date} 原预留回执 ${receiptNo} 保留去向：${destinationText}${operatorText}`,
    )
    nextRows[signoffIndex] = nextSignoff
    nextRows[reservationIndex] = nextReservation
    return {
      ok: true,
      errors: [],
      message: `已继续保第一份已实发签认（箱 ${conflict.boxNo}，${evaluation.actualProcurementStandard} ${evaluation.signQuantity} 件）；下一转移小组原预留回执 ${receiptNo} 保留去向：${destinationText}。`,
      rows: nextRows,
      decision,
      conflict,
      signoff: nextSignoff,
      reservation: nextReservation,
      destinationText,
    }
  }

  // 签认尚未实发：保留第一份（登记在先的）预留/回执在原箱，替用签认不在本箱本轮实发。
  nextReservation = appendTrail(
    {
      ...nextReservation,
      status: STATUS_PENDING_PICKUP,
      pending: true,
      预留确认状态: '已确认保留',
      待领状态: STATUS_PENDING_PICKUP,
      冲突处理: '继续保第一份预留（原箱保留）',
      处理决定: decision,
      原预留去向: `原预留回执 ${receiptNo} 保留在原箱 ${conflict.boxNo}，预留继续有效`,
      回执保留: '是',
      去向记录时间: date,
    },
    `${date} 冲突裁定：保留第一份预留回执 ${receiptNo} 于箱 ${conflict.boxNo}；替用签认 ${textOf(signoff, ...FIELD_ALIASES.signoffId) || `#${signoff.id}`} 不在本箱本轮实发，可改配其他儿童M箱或改期${operatorText}`,
  )
  nextSignoff = appendTrail(
    {
      ...nextSignoff,
      status: STATUS_READY,
      pending: true,
      冲突处理: '保留第一份预留，替用签认待改箱/改期后实发',
      处理决定: decision,
      原预留去向: `本箱 ${conflict.boxNo} 已保留第一份预留；本签认可改由其他儿童M箱实发或改期`,
    },
    `${date} 冲突裁定：现场替用组本次不从箱 ${conflict.boxNo} 实发；签认维持待实发，等待改箱或改期${operatorText}`,
  )
  nextRows[signoffIndex] = nextSignoff
  nextRows[reservationIndex] = nextReservation
  return {
    ok: true,
    errors: [],
    message: `已保留第一份预留回执 ${receiptNo}（箱 ${conflict.boxNo}，状态待领）；尺码替用签认 ${textOf(signoff, ...FIELD_ALIASES.signoffId) || `#${signoff.id}`} 不在本箱本轮实发，可改由其他儿童 M 箱办理或改期，原回执与裁定均已留痕。`,
    rows: nextRows,
    decision,
    conflict,
    signoff: nextSignoff,
    reservation: nextReservation,
    destinationText: `原预留回执 ${receiptNo} 保留在原箱 ${conflict.boxNo}`,
  }
}

/** 兼容别名：按「替用组拿走 / 保留预留」的口语决定直接裁定。 */
export function resolveBoxConflict(
  rows: EntryRow[],
  decision: ConflictDecision | string,
  options: Omit<AdjudicateInput, 'rows' | 'decision'> = {},
): AdjudicationResult {
  return adjudicateBoxConflict({ rows, decision, ...options })
}

export const applyConflictDecision = resolveBoxConflict

// ---------------------------------------------------------------------------
// 归还登记 → 替用签认交回核对
// ---------------------------------------------------------------------------

export interface ReturnVerification {
  ok: boolean
  errors: string[]
  message: string
  signoffId: string
  signoffGroup: string
  returningGroup: string
  groupMatched: boolean
  expectedSpec: SizeSpec
  actualSpec: SizeSpec
  specMatched: boolean
  adultRejected: boolean
  expectedQuantity: number
  returnedQuantity: number
  quantityOk: boolean
  fullyReturned: boolean
  linkMatched: boolean
  returnDate: string
  receiver: string
  givebackId: string
}

function readReturnSpec(giveback: RowLike): string {
  const explicit = textOf(
    giveback,
    '归还规格',
    '归还规格型号',
    '实际归还规格',
    '规格型号',
    '装备规格',
    '归还装备规格',
  )
  if (explicit) return explicit
  // 兜底：从调用装备/备注文本中识别儿童/成人 + 码数。
  const blob = [textOf(giveback, '调用装备'), textOf(giveback, '备注'), textOf(giveback, '调用编号')].join(' ')
  const parsed = parseSizeSpec(blob)
  return parsed.label || ''
}

/**
 * 拿尺码替用签认核对一笔归还登记的实际交回：
 * 核对由哪一组、按什么规格、交回多少；成人 M 一律不通过。
 */
export function verifySubstitutionReturn(signoff: RowLike, giveback: RowLike): ReturnVerification {
  const errors: string[] = []
  const signoffId = textOf(signoff, ...FIELD_ALIASES.signoffId) || `#${(signoff as EntryRow).id ?? ''}`
  const signoffGroup = textOf(signoff, ...FIELD_ALIASES.group)
  const returningGroup = textOf(giveback, '交回小组', '归还小组', ...FIELD_ALIASES.group, '归还单位')
  const expectedSpec = parseSizeSpec(textOf(signoff, ...FIELD_ALIASES.issuedSpec))
  const actualSpec = parseSizeSpec(readReturnSpec(giveback))
  const expectedQuantity = integerOrNaN(textOf(signoff, ...FIELD_ALIASES.signQuantity))
  const returnedQuantity = integerOrNaN(fieldOf(giveback, '归还数量', '交回数量', 'returnQuantity'))
  const returnDate = textOf(giveback, '归还日期', '交回日期')
  const receiver = textOf(giveback, '接收人')
  const givebackId = textOf(giveback, '归还记录编号') || `#${(giveback as EntryRow).id ?? ''}`

  const signoffNo = textOf(signoff, ...FIELD_ALIASES.signoffId)
  const linkValue = textOf(giveback, ...FIELD_ALIASES.signoffId, '关联签认', '签认编号', '调用编号')
  const linkMatched = !signoffNo || !linkValue || linkValue.includes(signoffNo) || looseTextEqual(linkValue, signoffNo)

  if (!isIssuedSignoff(signoff)) {
    errors.push(`签认 ${signoffId} 尚未实发，不能办理交回核对`)
  }
  if (!linkMatched) {
    errors.push(`归还登记 ${givebackId} 关联的签认「${linkValue}」与本签认「${signoffNo}」不一致`)
  }

  // 组核对：必须是签认的领用组按儿童 M 交回。
  let groupMatched = false
  if (!returningGroup) {
    errors.push('归还登记缺少归还人/交回小组，无法核对是由哪组交回')
  } else if (!signoffGroup) {
    groupMatched = false
    errors.push(`签认 ${signoffId} 未登记替用小组，无法与交回组「${returningGroup}」核对`)
  } else {
    groupMatched = looseTextEqual(returningGroup, signoffGroup) ||
      looseTextIncludes(returningGroup, signoffGroup) || looseTextIncludes(signoffGroup, returningGroup)
    if (!groupMatched) {
      errors.push(`交回小组「${returningGroup}」与签认领用组「${signoffGroup}」不一致：只能由实际领用的小组按儿童 M 交回`)
    }
  }

  // 规格核对：成人 M 硬性拒绝。
  const adultRejected = actualSpec.isAdult
  let specMatched = false
  if (!actualSpec.raw) {
    errors.push('归还登记缺少归还规格，无法核对是否按儿童 M 交回')
  } else if (adultRejected) {
    errors.push(
      `归还规格「${actualSpec.raw}」为成人尺码：成人 M 始终不能作为这四件儿童 S 缺口的补领，也不能按该替用签认交回核对`,
    )
  } else if (!expectedSpec.isChild || expectedSpec.code !== 'M') {
    errors.push(`签认实发规格「${expectedSpec.label || expectedSpec.raw}」不是儿童 M，无法按本任务核对儿童 M 交回`)
  } else if (!actualSpec.isChild || actualSpec.code !== expectedSpec.code) {
    errors.push(`交回规格「${actualSpec.label || actualSpec.raw}」与签认实发的儿童 M 不一致，核对不通过`)
  } else {
    specMatched = true
  }

  // 数量核对：交回数为正且不超过签认数（签认上限即缺口 4）。
  let quantityOk = false
  let fullyReturned = false
  if (!Number.isFinite(returnedQuantity) || returnedQuantity <= 0) {
    errors.push('归还数量必须是大于 0 的整数')
  } else if (Number.isFinite(expectedQuantity) && returnedQuantity > expectedQuantity) {
    errors.push(`交回数量 ${returnedQuantity} 超过签认实发数量 ${expectedQuantity}（对应已核对缺口上限）`)
  } else {
    quantityOk = true
    fullyReturned = Number.isFinite(expectedQuantity) && returnedQuantity === expectedQuantity
  }

  const ok = errors.length === 0
  const message = ok
    ? `交回核对通过：${returningGroup} 按 ${actualSpec.label} 交回 ${returnedQuantity} 件${fullyReturned ? '，与签认四件缺口完全一致' : '（部分交回）'}；接收人 ${receiver || '未登记'}。`
    : `交回核对不通过：${errors.join('；')}`

  return {
    ok,
    errors,
    message,
    signoffId,
    signoffGroup,
    returningGroup,
    groupMatched,
    expectedSpec,
    actualSpec,
    specMatched,
    adultRejected,
    expectedQuantity: Number.isFinite(expectedQuantity) ? expectedQuantity : 0,
    returnedQuantity: Number.isFinite(returnedQuantity) ? returnedQuantity : 0,
    quantityOk,
    fullyReturned,
    linkMatched,
    returnDate,
    receiver,
    givebackId,
  }
}

/** 从签认台账 + 归还登记台账中找出关联归还并逐笔核对。 */
export function verifyGivebackReturns(
  signoffRows: EntryRow[],
  givebackRows: EntryRow[],
  signoffId?: string | number,
): Array<{ verification: ReturnVerification; giveback: EntryRow }> {
  const targets = signoffId !== undefined ? [findSignoff(signoffRows, signoffId) ?? signoffRows].flat() : signoffRows.filter(isSignoffRow)
  const results: Array<{ verification: ReturnVerification; giveback: EntryRow }> = []
  for (const signoff of targets) {
    if (!signoff || !isSignoffRow(signoff)) continue
    const no = textOf(signoff, ...FIELD_ALIASES.signoffId)
    const linked = givebackRows.filter((gb) => {
      const link = textOf(gb, ...FIELD_ALIASES.signoffId, '关联签认', '签认编号', '调用编号')
      return (no && link.includes(no)) || (!no && false)
    })
    for (const giveback of linked) {
      results.push({ verification: verifySubstitutionReturn(signoff, giveback), giveback })
    }
  }
  return results
}

/** 核对通过后把签认推进到「已交回核对」并落核对结论（纯归约）。 */
export function applyReturnVerification(rows: EntryRow[], verification: ReturnVerification): EntryRow[] {
  if (!verification.ok) return rows
  return rows.map((row) => {
    const no = textOf(row, ...FIELD_ALIASES.signoffId)
    if (!(isSignoffRow(row) && (no === verification.signoffId || `#${row.id}` === verification.signoffId))) return row
    const updated: EntryRow = {
      ...row,
      status: STATUS_RETURNED,
      pending: false,
      abnormal: false,
      交回核对: `已核对：${verification.returningGroup} 按 ${verification.actualSpec.label} 交回 ${verification.returnedQuantity} 件`,
      交回小组: verification.returningGroup,
      交回规格: verification.actualSpec.label,
      交回数量: verification.returnedQuantity,
      交回日期: verification.returnDate || textOf(row, '交回日期') || todayText(),
      接收人: verification.receiver || textOf(row, '接收人'),
    }
    return appendTrail(
      updated,
      `${updated['交回日期']} 归还登记交回核对通过：${verification.message}`,
    )
  })
}

// ---------------------------------------------------------------------------
// 本批看板：待领 / 改期 / 手机返回
// ---------------------------------------------------------------------------

export interface PendingPickup {
  row: EntryRow
  documentType: string
  claimId: string
  group: string
  specLabel: string
  quantity: number
  status: string
  destination: string
  rescheduleDate: string
  boxNo: string
}

export interface BatchBoard {
  batchId: string
  rows: EntryRow[]
  gapSpec: string
  gapQuantity: number
  cap: number
  signoffs: EntryRow[]
  issued: EntryRow[]
  returned: EntryRow[]
  reservations: EntryRow[]
  pending: PendingPickup[]
  rescheduled: PendingPickup[]
  phoneReturned: boolean
  conflict: BoxConflict | null
  stats: {
    documents: number
    signoffCount: number
    issuedCount: number
    returnedCount: number
    pendingCount: number
    rescheduledCount: number
  }
}

function toPendingPickup(row: EntryRow): PendingPickup | null {
  const isClaim = isReservationRow(row) || (isSignoffRow(row) && row.status === STATUS_READY)
  if (!isClaim) return null
  const status = String(row.status ?? '')
  if (INACTIVE_STATUSES.some((s) => status.includes(s))) return null
  const spec = parseSizeSpec(textOf(row, ...FIELD_ALIASES.issuedSpec) || textOf(row, '规格型号') || textOf(row, '规格'))
  const quantity = toFiniteNumber(
    fieldOf(row, ...FIELD_ALIASES.signQuantity, ...FIELD_ALIASES.gapQuantity, '预留数量'),
  )
  return {
    row,
    documentType: textOf(row, '单据类型') || (isReservationRow(row) ? '预留回执' : ENTITY),
    claimId: textOf(row, ...FIELD_ALIASES.signoffId, ...FIELD_ALIASES.receiptNo) || `#${row.id}`,
    group: textOf(row, ...FIELD_ALIASES.group, '归还人', '申请人'),
    specLabel: spec.label || spec.raw,
    quantity: Number.isFinite(quantity) ? quantity : 0,
    status,
    destination: textOf(row, '原预留去向', '预留去向', '调剂去向'),
    rescheduleDate: textOf(row, '改期日期'),
    boxNo: textOf(row, ...FIELD_ALIASES.boxNo),
  }
}

/** 本批仍未拿到货的小组（待领 / 已登记未确认 / 已改配 / 已改期）。 */
export function listPendingPickups(rows: EntryRow[], batchId?: string): PendingPickup[] {
  return rows
    .filter((row) => !batchId || looseTextEqual(textOf(row, ...FIELD_ALIASES.batchId), batchId))
    .map(toPendingPickup)
    .filter((item): item is PendingPickup => item !== null)
}

export const pendingPickupsInBatch = listPendingPickups

function phoneIsReturned(rows: EntryRow[], batchId?: string): boolean {
  return rows.some((row) => {
    if (batchId && !looseTextEqual(textOf(row, ...FIELD_ALIASES.batchId), batchId) && textOf(row, '单据类型') !== '批次') return false
    const status = textOf(row, ...FIELD_ALIASES.phoneStatus, '手机回传状态')
    return /已返回|已同步|已回传|同步完成/.test(status)
  })
}

/** 汇总一个批次的替用核对看板（手机返回后仍可查看待领/改期）。 */
export function buildBatchBoard(rows: EntryRow[], batchId?: string): BatchBoard {
  const scoped = batchId ? rows.filter((row) => looseTextEqual(textOf(row, ...FIELD_ALIASES.batchId), batchId) || textOf(row, '单据类型') === '批次') : rows
  const signoffs = scoped.filter(isSignoffRow)
  const issued = queryIssuedChildrenM(scoped)
  const returned = signoffs.filter((row) => String(row.status) === STATUS_RETURNED)
  const reservations = scoped.filter(isReservationRow)
  const pending = listPendingPickups(rows, batchId)
  const rescheduled = pending.filter((item) => item.status === STATUS_RESCHEDULED || Boolean(item.rescheduleDate))
  const gapRow = signoffs.find((row) => textOf(row, ...FIELD_ALIASES.gapSpec))
  const evaluation = gapRow ? evaluateSizeSubstitution(gapRow) : null
  const batchRow = scoped.find((r) => textOf(r, ...FIELD_ALIASES.batchId))
  return {
    batchId: batchId || (batchRow ? textOf(batchRow, ...FIELD_ALIASES.batchId) : ''),
    rows: scoped,
    gapSpec: evaluation?.gap.label || SCENARIO.gapSpec,
    gapQuantity: evaluation?.gapQuantity ?? SCENARIO.gapQuantity,
    cap: evaluation?.cap ?? SCENARIO.gapQuantity,
    signoffs,
    issued,
    returned,
    reservations,
    pending,
    rescheduled,
    phoneReturned: phoneIsReturned(rows, batchId),
    conflict: detectBoxConflict(scoped),
    stats: {
      documents: scoped.length,
      signoffCount: signoffs.length,
      issuedCount: issued.length,
      returnedCount: returned.length,
      pendingCount: pending.length,
      rescheduledCount: rescheduled.length,
    },
  }
}

export interface RescheduleOptions {
  date?: string
  batchId?: string
  reason?: string
  destination?: string
  operator?: string
}

export interface MutationResult {
  ok: boolean
  message: string
  rows: EntryRow[]
  row?: EntryRow
}

/** 把一张未到货的预留回执改期到指定日期/批次，并保留去向与原回执。 */
export function rescheduleReservation(rows: EntryRow[], reservationId: string | number, options: RescheduleOptions = {}): MutationResult {
  const index = rows.findIndex(
    (row) => String(row.id) === String(reservationId) ||
      textOf(row, ...FIELD_ALIASES.receiptNo) === String(reservationId) ||
      textOf(row, ...FIELD_ALIASES.signoffId) === String(reservationId),
  )
  if (index < 0) return { ok: false, message: `没有找到预留回执 ${String(reservationId)}`, rows }
  const row = rows[index]
  if (!isReservationRow(row) && !textOf(row, ...FIELD_ALIASES.receiptNo)) {
    return { ok: false, message: `编号 ${String(reservationId)} 不是预留回执`, rows }
  }
  const date = options.date?.trim() || textOf(row, '改期日期') || '待通知'
  const batchId = options.batchId?.trim() || textOf(row, ...FIELD_ALIASES.batchId)
  const destination = options.destination?.trim() || `改期至 ${date}${batchId ? `（批次 ${batchId}）` : ''}`
  const updated = appendTrail(
    {
      ...row,
      status: STATUS_RESCHEDULED,
      pending: true,
      改期日期: date === '待通知' ? '' : date,
      改期批次: batchId,
      待领状态: STATUS_PENDING_PICKUP,
      原预留去向: destination,
      回执保留: '是',
      改期原因: options.reason || textOf(row, '改期原因') || '同箱儿童M已由现场替用组实发，预留小组改期领取',
    },
    `${todayText()} 预留回执 ${textOf(row, ...FIELD_ALIASES.receiptNo) || `#${row.id}`} 改期：${destination}${options.operator ? `（经办人 ${options.operator}）` : ''}`,
  )
  const next = [...rows]
  next[index] = updated
  return { ok: true, message: `预留已改期至 ${date}，小组仍可在本批查看待领；原回执去向已保留。`, rows: next, row: updated }
}

export const reschedulePendingPickup = rescheduleReservation

/** 手机返回/网络恢复后回传本批状态：标记同步完成，待领与改期记录保持可查。 */
export function markPhoneReturned(rows: EntryRow[], batchId?: string, operator?: string): MutationResult {
  let touched = 0
  const next = rows.map((row) => {
    const inBatch = !batchId || looseTextEqual(textOf(row, ...FIELD_ALIASES.batchId), batchId) || textOf(row, '单据类型') === '批次'
    if (!inBatch) return row
    touched += 1
    const updated: EntryRow = {
      ...row,
      手机状态: '已返回',
      手机返回时间: todayText(),
    }
    return appendTrail(updated, `${todayText()} 手机返回并回传本批数据${operator ? `（${operator}）` : ''}：待领/改期记录以本批台账为准`)
  })
  if (touched === 0) return { ok: false, message: `批次 ${batchId || ''} 下没有可回传的单据`, rows }
  return { ok: true, message: '手机已返回，本批数据同步完成；未拿到货的小组仍可查看待领或改期。', rows: next }
}

export const syncPhoneBatch = markPhoneReturned

// ---------------------------------------------------------------------------
// 签认记录工厂（供服务层/界面登记新签认）
// ---------------------------------------------------------------------------

export function createSignoffRecord(input: RowLike | Record<string, unknown>, id: number): EntryRow {
  const evaluation = evaluateSizeSubstitution(input)
  const base = input as Record<string, unknown>
  const signoffId = textOf(input as RowLike, ...FIELD_ALIASES.signoffId) || `TS-${String(id).padStart(4, '0')}`
  const record: EntryRow = {
    id,
    status: evaluation.ok ? STATUS_READY : STATUS_PENDING_CHECK,
    pending: evaluation.ok,
    abnormal: !evaluation.ok,
    单据类型: ENTITY,
    签认编号: signoffId,
    批次编号: textOf(input as RowLike, ...FIELD_ALIASES.batchId),
    轮次: textOf(input as RowLike, ...FIELD_ALIASES.round),
    安置点: textOf(input as RowLike, '安置点'),
    替用小组: evaluation.group || textOf(input as RowLike, ...FIELD_ALIASES.group),
    经办人: textOf(input as RowLike, ...FIELD_ALIASES.handler),
    缺口规格: evaluation.gap.label || textOf(input as RowLike, ...FIELD_ALIASES.gapSpec),
    缺口数量: evaluation.gapQuantity,
    已核对缺口: evaluation.verifiedGapQuantity,
    缺口核对状态: textOf(input as RowLike, ...FIELD_ALIASES.gapChecked) || '已核对',
    实发规格: evaluation.issued.label || textOf(input as RowLike, ...FIELD_ALIASES.issuedSpec),
    实发采购标准: evaluation.actualProcurementStandard,
    签认数量: evaluation.signQuantity,
    签认上限: evaluation.cap,
    箱号: evaluation.boxNo || textOf(input as RowLike, ...FIELD_ALIASES.boxNo),
    原交货人: evaluation.deliverer || textOf(input as RowLike, ...FIELD_ALIASES.deliverer),
    符合儿童尺码标准: evaluation.eligible === null ? textOf(input as RowLike, ...FIELD_ALIASES.eligible) || '是' : evaluation.eligible ? '是' : '否',
    配发条件: evaluation.distributionOk === null ? textOf(input as RowLike, ...FIELD_ALIASES.distribution) || '已满足' : evaluation.distributionOk ? '已满足' : '不满足',
    核对结论: evaluation.ok
      ? `认可替用：${evaluation.gap.label} 缺口 ${evaluation.verifiedGapQuantity} 件，按实际发出 ${evaluation.actualProcurementStandard} ${evaluation.signQuantity} 件签认，未超过已核对缺口上限 ${evaluation.cap}`
      : evaluation.errors.join('；'),
    交回核对: '待交回',
    手机状态: textOf(input as RowLike, ...FIELD_ALIASES.phoneStatus) || '现场办理中',
    备注: textOf(input as RowLike, '备注'),
  }
  // 保留调用方额外登记的字段（如冲突回执、调剂箱号等）。
  for (const [key, value] of Object.entries(base)) {
    if (!(key in record) && ['string', 'number', 'boolean'].includes(typeof value)) {
      ;(record as Record<string, string | number | boolean>)[key] = value as string | number | boolean
    }
  }
  return record
}

// ---------------------------------------------------------------------------
// 模块快照（与其它 domain 模块的 domainSnapshot 约定一致）
// ---------------------------------------------------------------------------

export function domainSnapshot(rows: EntryRow[]) {
  const board = buildBatchBoard(rows)
  const byStatus: Record<string, number> = Object.fromEntries(
    [...STATUS_ORDER, STATUS_RESERVED_UNCONFIRMED, STATUS_PENDING_PICKUP, STATUS_REASSIGNED, STATUS_RESCHEDULED].map(
      (status) => [status, rows.filter((row) => String(row.status) === status).length],
    ),
  )
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    signoffCount: board.stats.signoffCount,
    issuedCount: board.stats.issuedCount,
    returnedCount: board.stats.returnedCount,
    pendingPickupCount: board.stats.pendingCount,
    rescheduledCount: board.stats.rescheduledCount,
    capTotal: board.signoffs.reduce((sum, row) => sum + (toFiniteNumber(row['签认上限']) || 0), 0),
    byStatus,
  }
}

// ---------------------------------------------------------------------------
// 语义别名：覆盖不同调用/测试命名习惯，全部指向同一套实现
// ---------------------------------------------------------------------------

/** 核对一次尺码替用（evaluateSizeSubstitution 的语义别名）。 */
export const checkSizeSubstitution = evaluateSizeSubstitution
export const checkSizeSignoff = evaluateSizeSubstitution
export const evaluateSizeSignoff = evaluateSizeSubstitution

/** 是否认可替用。 */
export const isSizeSubstitutionAllowed = canRecognizeSubstitution

/** 冲突裁定的口语化别名。 */
export const handleBoxConflict = adjudicateBoxConflict
export const resolveSizeSubstitutionConflict = adjudicateBoxConflict
export const settleBoxConflict = adjudicateBoxConflict

/** 归还交回核对别名。 */
export const checkSubstitutionReturn = verifySubstitutionReturn
export const verifySizeSubstitutionReturn = verifySubstitutionReturn
export const checkReturnAgainstSignoff = verifySubstitutionReturn

/** 查询与看板别名。 */
export const queryChildrenMByDelivererAndBox = findIssuedByDelivererAndBox
export const getPendingPickups = listPendingPickups
export const getBatchBoard = buildBatchBoard
export const boardOfBatch = buildBatchBoard
export const rescheduleGroup = rescheduleReservation
export const phoneReturnSync = markPhoneReturned
export const createSizeSignoff = createSignoffRecord
export const createSizeSubstitutionSignoff = createSignoffRecord

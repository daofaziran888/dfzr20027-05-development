# 防汛装备检查记录助手

检查员在现场记录防汛装备存储状态、缺损情况与调用记录，支持离线数据恢复。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 装备仓库 | `warehouse` | 仓库 | 仓库名称、所在地址、负责人 |
| 沙袋登记 | `sandbag` | 沙袋 | 仓库编号、规格、总数 |
| 水泵管理 | `pump` | 水泵 | 设备编号、型号、功率 |
| 救生衣管理 | `lifejacket` | 救生衣 | 仓库编号、规格型号、现有数量 |
| 尺码替用签认 | `size-substitution` | 尺码替用签认 | 签认编号、缺口规格、实发规格、签认数量、签认上限、箱号、原交货人、替用小组 |
| 发电机组 | `generator` | 发电机组 | 设备编号、功率、存放位置 |
| 照明设备 | `light` | 照明设备 | 设备编号、类型、存放位置 |
| 帐篷物资 | `tent` | 帐篷 | 仓库编号、帐篷类型、现有数量 |
| 检查点位 | `point` | 检查点 | 点位编号、点位名称、所属河段 |
| 巡检记录 | `patrol` | 巡检日志 | 点位编号、检查日期、检查员 |
| 缺损登记 | `damage` | 缺损记录 | 装备类型、缺损数量、缺损原因 |
| 装备调用 | `apply` | 调用申请 | 调用装备、调用数量、调用目的 |
| 归还登记 | `giveback` | 归还记录 | 调用编号、归还数量、损耗数量 |
| 气象预警 | `warn` | 预警信息 | 预警类型、预警等级、发布时间 |
| 演练记录 | `drill` | 演练记录 | 演练日期、演练地点、参与人员 |
| 应急通讯 | `contact` | 通讯录 | 姓名、单位、职务 |
| 车辆管理 | `vehicle` | 应急车辆 | 车牌号、车辆类型、载重 |
| 医疗装备 | `medicine` | 医疗装备 | 装备名称、规格、现有数量 |
| 值班安排 | `duty` | 值班表 | 值班日期、班次、值班人员 |
| 离线草稿 | `draft` | 草稿记录 | 点位编号、创建时间、数据内容 |
| 导出报告 | `export` | 巡检报告 | 报告名称、报告周期、生成日期 |

## 尺码替用签认（移动领货 · 儿童救生衣核对）

入口：侧边栏「尺码替用签认」（路由 `/size-substitution`，专用看板 `src/views/SizeSubstitutionView.vue`）；
手机移动入口 `/desk/index.html` 底部「移动领货 · 尺码替用本批」面板（`public/desk/pickup.js`，与工作台共用同一份 localStorage）。
领域规则全部为纯函数，集中在 `src/domain/size-substitution.ts`（`lifejacket.ts` 与 `size-signoff.ts`、`substitution.ts` 等入口转出同一套实现），
本地落盘编排见 `src/api/size-substitution-service.ts`，规则测试见 `tests/size-substitution.test.ts`。

核对规则（任务情景：东湖街道安置点同一箱 `CM-M-07`（原交货人 `王强`）上，育苗小学儿童转移一组为儿童 S 四件缺口换用四件儿童 M；
东湖三小下一转移小组另有已登记未确认的儿童 M 预留 `RSV-20261208-02`）：

- 只在儿童尺码范围（儿童 S/M/L）内、来办人符合儿童尺码使用标准且满足配发条件时认可替用；成人 M 始终不能替儿童 S 缺口，也不能作为这四件的补领或交回。
- 实发采购标准以实际发出的儿童规格为准（`儿童S` 缺口 → 实发 `儿童M`，标准记为 `儿童M`）。
- 签认数量上限＝已核对的儿童尺码缺口（四件缺口最多签认四件，超签拒绝）。
- 同箱同轮只能保一张「已实发签认」；已实发儿童 M 可按原交货人 + 箱号查询（`findIssuedByDelivererAndBox`）。
- 冲突两种合法裁定：`substitution-takes`（现场替用组取货，签认成为本箱本轮唯一已实发签认，原预留回执保留去向：改配 `CM-M-09` 或改期）；
  `keep-reservation`（继续保第一份已发/已登记预留，替用签认改箱或改期）。原预留回执一律不删除、去向写台账。
- 拿签认从「归还登记」办理实际交回时，`verifySubstitutionReturn` 核对交回小组是否为签认领用组、是否按儿童 M 交回、数量是否在上限内；
  核对通过后签认推进到「已交回核对」，归还记录写入 `giveback` 模块。
- 手机返回同步（`markPhoneReturned` / 面板「手机返回并同步」）后，未拿到货的小组仍从本批看板查看「待领」或办理「改期」（`buildBatchBoard` / `rescheduleReservation`）。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `flood-control-patrol:entries` 这一项，或调用 `resetModule(模块)`。

## 工作台使用

移动入口 /desk/index.html。使用 HTTPS 或 localhost 首次在线打开。草稿存于 localStorage，确认的日志存于 IndexedDB。支持定位、离线重开及 JSON 导出，数据按设备及站点保留。

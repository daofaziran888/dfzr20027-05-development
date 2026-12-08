// 移动领货 · 尺码替用签认本批面板（/desk/ 手机入口）。
// 与 Vue 工作台共用同一份 localStorage（flood-control-patrol:entries），
// 这里只做现场查看与「待领改期 / 手机返回同步」落盘；业务规则以 src/domain/size-substitution.ts 为准。
import { $, action, notify } from "./client.js";

const STORAGE_KEY = "flood-control-patrol:entries";
const MODULE_KEY = "size-substitution";
const BATCH_ID = "PC-20261208-DHADZ";

function readStore() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}
function writeStore(store) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}
function ledger() {
  const store = readStore();
  return Array.isArray(store[MODULE_KEY]) ? store[MODULE_KEY] : [];
}
function saveLedger(rows) {
  const store = readStore();
  store[MODULE_KEY] = rows;
  writeStore(store);
}
function text(row, ...keys) {
  for (const key of keys) {
    const value = row?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") return String(value).trim();
  }
  return "";
}
function isIssued(row) {
  return ["已实发签认", "已交回核对"].includes(String(row.status ?? ""));
}
function isReservation(row) {
  return text(row, "单据类型") === "预留回执" || Boolean(text(row, "预留回执号"));
}
function trail(row, line) {
  const prev = text(row, "办理轨迹");
  const date = new Date().toISOString().slice(0, 10);
  return { ...row, 办理轨迹: prev ? `${prev} ｜ ${date} ${line}` : `${date} ${line}` };
}

function card(title, bodyHtml, tag) {
  const article = document.createElement("article");
  article.className = "pickup-card";
  article.innerHTML = `<header><strong>${title}</strong>${tag ? `<span class="pickup-tag">${tag}</span>` : ""}</header><div class="pickup-body">${bodyHtml}</div>`;
  return article;
}

function render() {
  const host = $("pickup");
  if (!host) return;
  const rows = ledger();
  if (!rows.length) {
    host.replaceChildren();
    const empty = document.createElement("p");
    empty.className = "pickup-empty";
    empty.textContent = "本设备还没有尺码替用批次数据；请先在工作台打开「尺码替用签认」或等待数据同步。";
    host.appendChild(empty);
    return;
  }

  const batchRows = rows.filter((r) => text(r, "批次编号") === BATCH_ID || text(r, "单据类型") === "批次");
  const signoffs = rows.filter(
    (r) => text(r, "单据类型") === "尺码替用签认" || Boolean(text(r, "签认编号") && (text(r, "实发规格") || r["签认数量"] !== undefined)),
  );
  const issued = signoffs.filter(isIssued);
  const reservations = rows.filter(isReservation);
  const pending = reservations.filter((r) => !["已撤回", "已作废", "已驳回"].includes(String(r.status)));
  const phoneReturned = batchRows.some((r) => /已返回|已同步|已回传/.test(text(r, "手机状态")));

  host.replaceChildren();

  const summary = card(
    `本批 ${BATCH_ID}`,
    `<p>儿童S缺口 <b>4</b> 件 → 实发儿童M，签认上限 <b>4</b> 件；已实发签认 <b>${issued.length}</b> 张；待领/改期小组 <b>${pending.length}</b> 个。</p>
     <p class="pickup-muted">手机状态：${phoneReturned ? "已返回并同步" : "手机在外，返回后可回传本批"}</p>`,
    phoneReturned ? "已同步" : "待返回",
  );
  host.appendChild(summary);

  // 已实发儿童 M：按原交货人 + 箱号展示
  if (issued.length) {
    const issuedBox = document.createElement("section");
    issuedBox.className = "pickup-group";
    issuedBox.appendChild(Object.assign(document.createElement("h2"), { textContent: "已实发儿童 M（按原交货人 + 箱号）" }));
    for (const row of issued) {
      const el = card(
        `${text(row, "签认编号")} · ${text(row, "实发采购标准") || text(row, "实发规格")} × ${text(row, "签认数量")}`,
        `<p>箱号 <b>${text(row, "箱号")}</b>｜原交货人 <b>${text(row, "原交货人")}</b>｜领用组 <b>${text(row, "替用小组")}</b></p>
         <p>状态：${text(row, "status")}｜交回核对：${text(row, "交回核对") || "待交回"}</p>`,
        text(row, "status"),
      );
      issuedBox.appendChild(el);
    }
    host.appendChild(issuedBox);
  }

  // 未拿到货的小组：待领 / 改期
  const pendingBox = document.createElement("section");
  pendingBox.className = "pickup-group";
  pendingBox.appendChild(Object.assign(document.createElement("h2"), { textContent: "待领 / 改期小组（手机返回后仍可查看）" }));
  if (!pending.length) {
    const none = document.createElement("p");
    none.className = "pickup-empty";
    none.textContent = "本批没有待领或改期小组。";
    pendingBox.appendChild(none);
  }
  for (const row of pending) {
    const receipt = text(row, "预留回执号") || `#${row.id}`;
    const group = text(row, "替用小组") || "未登记小组";
    const spec = text(row, "实发规格") || "儿童M";
    const qty = text(row, "签认数量", "缺口数量") || "4";
    const article = card(
      `${group}（${receipt}）`,
      `<p>${spec} × ${qty}｜箱 ${text(row, "箱号")}｜状态：<b>${text(row, "status")}</b></p>
       ${text(row, "原预留去向") ? `<p class="pickup-destination">去向：${text(row, "原预留去向")}</p>` : ""}
       <div class="pickup-reschedule">
         <input type="date" class="pickup-date" value="${text(row, "改期日期") || "2026-12-09"}" aria-label="改期日期" />
         <button type="button" class="pickup-btn pickup-reschedule-btn" data-receipt="${receipt}">改期</button>
       </div>`,
      text(row, "status"),
    );
    pendingBox.appendChild(article);
  }
  host.appendChild(pendingBox);

  const syncWrap = document.createElement("div");
  syncWrap.className = "pickup-sync";
  const syncBtn = document.createElement("button");
  syncBtn.type = "button";
  syncBtn.className = "pickup-btn primary";
  syncBtn.id = "pickup-sync";
  syncBtn.textContent = phoneReturned ? "重新回传手机本批" : "手机返回并同步本批";
  syncWrap.appendChild(syncBtn);
  host.appendChild(syncWrap);

  action(syncBtn, "click", async () => {
    const rows = ledger().map((row) => {
      if (text(row, "批次编号") !== BATCH_ID && text(row, "单据类型") !== "批次") return row;
      return trail({ ...row, 手机状态: "已返回", 手机返回时间: new Date().toISOString().slice(0, 10) }, "手机返回并回传本批数据：待领/改期以本批台账为准");
    });
    saveLedger(rows);
    render();
    notify("手机已返回，本批待领/改期记录已同步");
  });

  host.querySelectorAll(".pickup-reschedule-btn").forEach((btn) => {
    action(btn, "click", async () => {
      const receipt = btn.getAttribute("data-receipt") || "";
      const dateInput = btn.closest(".pickup-card")?.querySelector(".pickup-date");
      const date = dateInput?.value || "";
      if (!date) throw new Error("请先选择改期日期");
      const rows = ledger().map((row) => {
        if (text(row, "预留回执号") !== receipt && String(row.id) !== receipt) return row;
        const destination = `改期至 ${date}（批次 ${BATCH_ID}）；原预留回执 ${receipt} 保留去向`;
        return trail(
          {
            ...row,
            status: "已改期",
            pending: true,
            改期日期: date,
            改期批次: BATCH_ID,
            待领状态: "待领",
            原预留去向: destination,
            回执保留: "是",
          },
          `预留回执 ${receipt} 改期至 ${date}，小组仍可在本批查看待领`,
        );
      });
      saveLedger(rows);
      render();
      notify(`回执 ${receipt} 已改期至 ${date}，去向已保留`);
    });
  });
}

render();
window.addEventListener("storage", (event) => {
  if (event.key === STORAGE_KEY) render();
});

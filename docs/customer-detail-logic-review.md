# 客户作战页（CustomerDetail）逻辑一致性评审

> 评审对象：`/customers/:id` 客户作战页（`src/pages/CustomerDetail/index.tsx`）及其依赖的 AI 建议、会员、支付、互动等逻辑。
> 评审样本：销售「小周」查看客户「王一鸣」（`cust-001`）的四张页面截图。
> 评审目的：站在最终使用者（客户/销售）角度，判断各模块内容是否自相矛盾、是否可信。
> 结论：**存在多处逻辑混乱，核心问题是"同一事实在多个卡片里被独立计算 / 取自不同数据源 / 被冻结存储，彼此不校验、不联动"。**

---

## 0. 运行模式判定

截图为**试点 / 后端（SQLite）模式**，依据：

1. 顶部以"小周 / 销售"身份登录（演示模式默认登录人是老板「林总」）。
2. 数据与 `src/mock/data.ts` 的 `cust-001` 完全一致；而后端种子正是这份 mock：
   - `server/db/initSqlite.ts:2` → `import { mockDB } from '../../src/mock/data'`
   - `server/repository.ts:3` → 同源种子
3. 出现"5天 / 7天"两个到期天数（见问题二），这只有在**数据被 `db:init` 冻结、之后日期相对 `now` 漂移**时才会发生。演示模式同一会话内 `now` 一致，不会产生该偏差。

> 影响：后端模式下，**所有相对日期在 `db:init` 当天被固化**，任务里**被冻结的 AI 建议文本**与页面**实时计算值**会随时间越差越大。这本身就是一个根因（见问题二、问题六）。

---

## 1. 问题清单（按严重程度）

### 🔴 问题一：客户已续费成功，整页仍在催续费（最严重，三处说法打架）

**现象**（图1、图2、图4）：

| 位置 | 显示 |
| --- | --- |
| 顶部预警条 | 会员权益将在5天到期，**建议尽快跟进续费** |
| 现在该做什么 / 下一步动作 | **先发送续费提醒和支付链接** |
| 续费/支付信号面板 | **暂无续费或支付风险**，按当前服务节点维护 |
| 时间线 / 信号面板 | **会员续费成功，金额1899元**；最近支付：**支付成功** |

**根因**：

1. 种子里 `cust-001` 同时存在「7天后到期的会员卡」与「已成功支付1899元的续费单」，但**支付成功后没有把 `membership.expireAt` 往后滚动**，也没有把会员 `status` 置为 `renewed`：
   - `src/mock/data.ts:1431-1433`（会员到期偏移）
   - `src/mock/data.ts:1463-1497`（支付单，`pay-001` 为 success / 1899 元）
   - 真实业务里"续费成功"应触发会员到期日延长，这里数据层缺失该联动。
2. 顶部与面板**读的不是同一个 AI 建议对象**：
   - 顶部用 `primarySuggestion`（`src/pages/CustomerDetail/index.tsx:269`）
   - 面板用 `aiSuggestion`（state，`src/pages/CustomerDetail/index.tsx:643-645`）
   - 两者可能不一致 → 一个"紧急续费"，一个"暂无风险"。

**客户视角影响**：销售无法判断到底续没续、要不要再发链接，直接动摇对系统判断力的信任。这是最该先修的。

---

### 🔴 问题二：同一"剩余天数"出现 5天 / 7天 两个值

**现象**（图1）：标题"**5天**后到期"，描述"客户剩余**7天**到期"，AI 判断"会员权益将在**7天**后到期"。

**根因**：剩余天数在多处**各算各的**，且部分被冻结存储：

1. 顶部预警条：`getMembershipDaysLeft(activeMembership)`，`activeMembership` 经"是否 active + 是否未过期 + 到期时间"复杂排序挑出（`src/pages/CustomerDetail/index.tsx:232-237`）。
2. AI `riskJudgement` / `renewalSuggestion`：在 `src/utils/aiSuggestion.ts:42` **自己又算一遍**，挑"最早到期"的会员卡。
3. 后端模式下，任务里携带的 `aiSuggestion` 是 `db:init` 当天生成并**冻结**的（`src/mock/data.ts:1817` `renewalTasks` 内嵌 `generateAiSuggestion(...)`），其"7天"是种子日；而 `getMembershipDaysLeft` 是渲染时**实时**算的"5天"。

**客户视角影响**：同一指标两个数字，显得"系统算不准"。

---

### 🟠 问题三：年龄与生日不一致（28岁 vs 1980年生 → 应46岁）

**现象**（图4）：性别/年龄"男 / **28岁**"，生日"**1980-01-01**"。

**根因**：`age` 与 `birthday` 是两套**互不校验**的独立生成逻辑：

```
// src/mock/data.ts:636-637
birthday: ... `198${index % 10}-${...}-${...}`,
age: 28 + (index % 18),
```

`cust-001` → `birthday=1980-01-01`、`age=28`，互相矛盾。页面 `src/pages/CustomerDetail/index.tsx:865` 直接展示 `customer.profile.age`，未由生日推算。

**客户视角影响**：基础档案就对不上，显得数据不可靠。

---

### 🟠 问题四：企微/TicNote 状态在两块面板口径不一致

**现象**（图3）：

- 数据链路状态：企业微信 **待绑定 / 待处理**；渠道互动：企业微信 **3条**
- 数据链路状态：TicNote **1条听记 / 已接入**；渠道互动：TicNote听记 **0**

**根因**：两块面板**不同源判断**：

- "数据链路状态"看 `customer.wecomStatus` 和 `detail.ticNotes.length`（`src/pages/CustomerDetail/index.tsx:288-292`）
- "渠道互动"按 `interactions.channel` 计数（`src/pages/CustomerDetail/index.tsx:248-251`）

于是出现"企微没绑定却有3条企微互动""有TicNote记录却不计入互动渠道"。

**客户视角影响**：同一客户的同一类渠道，两处给出相反状态。

---

### 🟡 问题五：演示数据失真

**现象**：

- **492次消费 vs 仅3笔订单可查**（图2/图4）：`consumeCount=Math.round(128000/260)=492`（`src/mock/data.ts:623`），但 POS 仅造了示例订单（`src/mock/data.ts:673` 共150条分摊到50客户）。
- **手机号 13988000000**（图4）：`139${(88000000+index*137)...}`（`src/mock/data.ts:611`），顺序假号一眼可见。
- 顶部推荐"短信"，但最近互动显示 06-05 刚发过短信；时间线最新短信是"**纪念日**关怀"，与全页"续费"主题不一致（疑似重复/跑题触达）。

**客户视角影响**：演示给客户看时容易"穿帮"，削弱专业度。

---

### 🟡 问题六：被冻结的 AI 文本随时间漂移

**现象**：AI 文本"该客户最近**0天**未跟进""会员权益将在**7天**后到期"等，是 `db:init` 当天计算并写入任务/快照的静态文本，随天数推移与实时状态脱节。

**根因**：`renewalTasks`、`followTasks` 在种子阶段内嵌 `generateAiSuggestion(...)` 结果（`src/mock/data.ts:1817` 等），后端持久化后不再重算。

**客户视角影响**：放置几天后，AI 措辞与实时数字对不上，叠加放大问题一、二。

---

## 2. 修复方案

### 方案一（对应问题一）：续费状态联动 + 统一续费判断来源 ⭐ 必修

1. **数据层联动**：在支付成功（`paymentDomain` 支付回调 / 财务确认续费）时，将对应 `membership.expireAt` 延长、`status` 置为 `renewed`，并刷新关联续费任务为已完成。
   - 后端：`server/domain/paymentDomain.ts` 续费成功分支补充会员滚动逻辑。
   - 种子：修正 `src/mock/data.ts` 中"已成功支付"客户的会员到期日，避免初始即矛盾。
2. **前端统一来源**：让"续费/支付信号"面板与顶部都用同一个建议对象（统一为 `primarySuggestion`，或统一为 `aiSuggestion`），不要混用。
   - `src/pages/CustomerDetail/index.tsx:643-645` 改用与顶部一致的来源。
3. **增加"已续费"短路**：当存在 success 续费单且会员未临期时，不再展示"催续费/发支付链接"。

### 方案二（对应问题二、六）：统一"剩余天数"口径 + AI 文本实时化 ⭐ 必修

1. 抽出单一 `getActiveMembership()` + `getMembershipDaysLeft()` 作为**唯一口径**，顶部、AI、信号面板全部调用它。
2. AI 建议里凡涉及"天数/最近X天"的措辞，**渲染时实时计算**，不要直接渲染被冻结的种子文本；或后端在读取时对 AI 文本里的相对值做实时刷新。

### 方案三（对应问题三）：年龄由生日推算

1. 删除独立的 `age` 假数据，或在展示处统一用 `dayjs().diff(birthday, 'year')` 推算（`src/pages/CustomerDetail/index.tsx:865`、前台接待视图同理）。
2. 种子里若保留 `age`，应令 `age` 与 `birthday` 一致生成。

### 方案四（对应问题四）：渠道状态口径统一

1. 明确定义：
   - "数据链路-企微"应同时看 `wecomStatus` **和**是否存在企微互动；
   - "渠道互动-TicNote听记"应把 `ticNotes` 也计入，或把数据链路改为同一计数口径。
2. 或在 UI 上加注解，说明"链路状态=绑定关系，互动计数=实际触达次数"，避免误读。

### 方案五（对应问题五）：演示数据真实化

1. 让 `posOrders` 数量与 `consumeCount` 大致匹配（或把"消费次数"按实际订单数展示，标注"示例订单 N 笔"）。
2. 手机号改为更自然的随机号段，或在演示模式统一脱敏展示。
3. 触达内容与当前节点主题对齐（续费场景就发续费话术，不要混入纪念日关怀）。

---

## 3. 建议修复优先级

| 优先级 | 问题 | 方案 | 理由 |
| --- | --- | --- | --- |
| P0 | 问题一 | 方案一 | 直接自相矛盾，最伤可信度 |
| P0 | 问题二 | 方案二 | 同一指标两个数 |
| P1 | 问题六 | 方案二 | 与问题二同源，一并处理 |
| P1 | 问题三 | 方案三 | 基础档案错误，改动小 |
| P2 | 问题四 | 方案四 | 口径说明或统一 |
| P2 | 问题五 | 方案五 | 演示观感 |

---

## 4. 涉及文件清单

| 文件 | 关联问题 |
| --- | --- |
| `src/pages/CustomerDetail/index.tsx` | 一、二、三、四 |
| `src/utils/aiSuggestion.ts` | 一、二、六 |
| `src/utils/membership.ts`（`getMembershipDaysLeft` 等） | 二 |
| `src/mock/data.ts` | 一、二、三、五、六 |
| `server/domain/paymentDomain.ts` | 一 |
| `server/db/initSqlite.ts` / `server/repository.ts` | 六（种子冻结） |

---

> 备注：第 1-4 节为评审与方案概述。第 5 节为代码级详细实施方案。确认优先级后可按 P0→P2 分批实施，每批附带回归验证（重点核对"续费状态、剩余天数、年龄"三处在顶部/AI/面板/时间线的一致性）。

---

## 5. 详细实施方案（代码级）

### 总原则：建立"单一事实来源"（Single Source of Truth）

当前混乱的本质是：到期天数、是否续费、AI 结论等在**多个组件各自计算/取不同源**。解决思路是把这些派生计算**收敛到一个函数**，所有卡片只读它的结果。

---

### 5.1 P0｜新增"客户续费视图"派生函数（统一来源）

新建 `src/utils/customerRenewal.ts`，把"挑哪张会员卡、剩余几天、是否已续费、续费状态文案"集中到一处：

```ts
import dayjs from 'dayjs';
import { Membership, PaymentOrder } from '../types';

export type RenewalState = 'renewed' | 'urgent' | 'expired' | 'normal' | 'none';

export interface CustomerRenewalView {
  activeMembership?: Membership;
  daysLeft?: number;
  latestSuccessPayment?: PaymentOrder;
  state: RenewalState;
  /** 顶部/面板/AI 统一使用的一句话结论 */
  headline: string;
  /** 是否还需要催续费（true 才显示"发支付链接"类动作） */
  needsRenewalPush: boolean;
}

// 统一的"挑选当前会员卡"规则：优先生效中/未过期，再按最早到期
export function pickActiveMembership(memberships: Membership[]): Membership | undefined {
  return [...memberships].sort((a, b) => {
    const activeWeight = (m: Membership) => (['active', 'expiring', 'renewed', 'pending_renewal'].includes(m.status) ? 0 : 1);
    const futureWeight = (m: Membership) => (dayjs(m.expireAt).isAfter(dayjs()) ? 0 : 1);
    return activeWeight(a) - activeWeight(b) || futureWeight(a) - futureWeight(b) || dayjs(a.expireAt).valueOf() - dayjs(b.expireAt).valueOf();
  })[0];
}

export function deriveRenewalView(memberships: Membership[], payments: PaymentOrder[]): CustomerRenewalView {
  const activeMembership = pickActiveMembership(memberships);
  const daysLeft = activeMembership ? dayjs(activeMembership.expireAt).diff(dayjs(), 'day') : undefined;

  // "已续费"判定：会员状态为 renewed，或存在一笔在会员开始日之后成功的续费单
  const latestSuccessPayment = payments
    .filter((p) => p.paymentStatus === 'success' && ['会员续费', '权益包续费'].includes(p.orderType))
    .sort((a, b) => dayjs(b.paidAt || b.createdAt).valueOf() - dayjs(a.paidAt || a.createdAt).valueOf())[0];
  const renewedRecently = Boolean(
    activeMembership &&
      (activeMembership.status === 'renewed' ||
        (latestSuccessPayment && activeMembership.lastRenewAt && dayjs(latestSuccessPayment.paidAt || latestSuccessPayment.createdAt).isAfter(dayjs(activeMembership.startAt))))
  );

  let state: RenewalState = 'none';
  if (!activeMembership) state = 'none';
  else if (renewedRecently) state = 'renewed';
  else if (daysLeft !== undefined && daysLeft < 0) state = 'expired';
  else if (daysLeft !== undefined && daysLeft <= 30) state = 'urgent';
  else state = 'normal';

  const needsRenewalPush = state === 'urgent' || state === 'expired';
  const headline =
    state === 'renewed'
      ? `已续费成功，权益有效至 ${dayjs(activeMembership!.expireAt).format('YYYY-MM-DD')}，可发送感谢与权益生效提醒。`
      : state === 'expired'
        ? `会员已到期 ${Math.abs(daysLeft!)} 天，建议尽快挽回续费。`
        : state === 'urgent'
          ? `会员将在 ${daysLeft} 天后到期，建议跟进续费。`
          : state === 'normal'
            ? `会员权益正常（剩余 ${daysLeft} 天），按服务节点维护即可。`
            : '该客户暂无会员权益记录。';

  return { activeMembership, daysLeft, latestSuccessPayment, state, headline, needsRenewalPush };
}
```

**改造 `CustomerDetail`**：删除分散计算，统一用 `deriveRenewalView`。

```ts
// 替换 src/pages/CustomerDetail/index.tsx:232-237 的 activeMembership 计算
const renewalView = deriveRenewalView(memberships, paymentOrders);
const activeMembership = renewalView.activeMembership;
const membershipDaysLeft = renewalView.daysLeft;
```

- 顶部预警条（517-524）：仅当 `renewalView.needsRenewalPush` 才显示，文案用 `renewalView.headline`。
- 续费/支付信号面板（628-647）：文案改用 `renewalView.headline`，不再用 `aiSuggestion?.renewalSuggestion || '暂无...'`。
- "现在该做什么"/"下一步动作"：当 `state==='renewed'` 时，动作改为"发送续费感谢"，不再出现"发送支付链接"。

---

### 5.2 P0｜AI 建议只用实时结果，停止回退冻结副本

**问题机制**：`primarySuggestion = aiSuggestion || primaryTask.aiSuggestion`（`CustomerDetail:269`）会在实时建议缺失时回退到任务里 `db:init` 冻结的旧建议（"7天"），而面板只用实时 `aiSuggestion`（落到"暂无"）。

**改法**：

1. `CustomerDetail:269` 改为只用实时建议，并对加载中/失败给出明确占位，而不是悄悄回退：
   ```ts
   const primarySuggestion = aiSuggestion; // 不再 || primaryTask.aiSuggestion
   ```
2. `FollowUpDrawer` 同理（`components/FollowUpDrawer/index.tsx:87`）：`activeSuggestion` 不再 `|| task?.aiSuggestion`，改为外部传入的实时 `suggestion`，缺失时显示"AI建议生成中"。
3. 让 `generateAiSuggestion` 感知"已续费"，从源头不再产出催续费话术（`src/utils/aiSuggestion.ts`）：
   - 在第 42-54 行附近，计算 `renewedRecently`（同 5.1 规则）。
   - `nextAction`（180-186）、`renewalSuggestion`（187-190）、`recommendedBenefits`（167-172）、`paymentSuggestion`（196-204）增加 `renewedRecently` 分支：续费成功 → "发送续费感谢和权益生效提醒"，不再"发支付链接"。
4.（可选，治理）后端在读取任务时清洗冻结文本：`server` 返回 `followTasks` 时不再带 `aiSuggestion`（前端一律走 `/api/ai/suggestions` 实时取），从根上消除"冻结副本"。涉及 `server/domain/followTaskDomain.ts`、列表序列化处。

---

### 5.3 P0/P1｜支付成功联动会员到期日（数据层根因）

**后端**：在续费成功路径里滚动会员（`server/domain/paymentDomain.ts` 的成功/财务确认分支）：

```ts
// 续费成功后：
membership.expireAt = dayjs(membership.expireAt).isAfter(dayjs())
  ? dayjs(membership.expireAt).add(1, 'year').format('YYYY-MM-DD HH:mm:ss')   // 未到期：顺延
  : dayjs().add(1, 'year').format('YYYY-MM-DD HH:mm:ss');                      // 已过期：从今天起算
membership.status = 'renewed';
membership.lastRenewAt = dayjs().format('YYYY-MM-DD HH:mm:ss');
membership.updatedAt = membership.lastRenewAt;
// 关闭关联的"会员到期/续费"未完成任务
```

**种子**（`src/mock/data.ts:1429-1497`）：把"已成功支付"的客户会员到期日改成"已顺延/renewed"，避免初始即矛盾。最简单做法：在 `paymentOrders` 生成后，遍历 `status==='success'` 的续费单，回写其 `membership.expireAt`（顺延一年）+ `status='renewed'`，使 `cust-001` 这类客户初始就是"已续费"。

---

### 5.4 P1｜年龄由生日推算，去掉独立假数据

1. 新增工具：
   ```ts
   // src/utils/date.ts 追加
   export function calcAge(birthday?: string) {
     if (!birthday || !dayjs(birthday).isValid()) return undefined;
     return dayjs().diff(dayjs(birthday), 'year');
   }
   ```
2. 展示处改用推算值（`CustomerDetail:865` 等）：
   ```ts
   性别/年龄：{customer.profile.gender || '-'} / {calcAge(customer.profile.birthday) ?? '-'}岁
   ```
3. 种子（`src/mock/data.ts:637`）：删除独立 `age`，或令其 `= calcAge(birthday)`，保证一致。

---

### 5.5 P2｜企微/TicNote 状态口径统一

二选一：

- **方案A（推荐，口径分离+加注解）**：保留两块面板，但明确语义——"数据链路状态"=接入/绑定关系，"渠道互动"=实际触达次数；在标题加 `Tooltip` 说明，并修正"已接入/待处理"的判断同时参考 `wecomStatus` 与互动数。
- **方案B（强一致）**：统一以"是否存在该渠道的有效记录"为准：企微 ready = `wecomStatus==='已绑定' || wecomMessages.length>0`；TicNote 渠道互动计数把 `ticNotes` 也并入。涉及 `CustomerDetail:248-251` 与 `288-293`。

---

### 5.6 P2｜演示数据真实化

- `consumeCount`（`src/mock/data.ts:623`）与实际 `posOrders` 数量对齐，或展示处标注"示例订单 N 笔 / 历史累计 M 次"。
- 手机号（`src/mock/data.ts:611`）改为更自然的随机号段；或演示模式统一中间四位脱敏。
- 触达内容与节点主题对齐：续费节点配续费话术，避免混入"纪念日关怀"。

---

### 5.7 实施顺序与回归验证

| 步骤 | 内容 | 验证点 |
| --- | --- | --- |
| 1 | 5.1 新增 `deriveRenewalView` + 接入 CustomerDetail | 顶部/摘要/面板三处"剩余天数"和"续费结论"完全一致 |
| 2 | 5.2 AI 建议只用实时结果 + 已续费短路 | 已续费客户不再出现"发支付链接" |
| 3 | 5.3 支付成功滚动会员 + 种子回写 | `cust-001` 初始即"已续费"，不再自相矛盾 |
| 4 | 5.4 年龄推算 | 28岁→由 1980 生日推算为正确年龄 |
| 5 | 5.5 / 5.6 口径与数据 | 企微/TicNote 两面板一致；订单数与消费次数不再穿帮 |

> 回归脚本建议：以 `cust-001` 为基准，断言 `deriveRenewalView` 输出与页面四处展示一致；并跑 `npm run test` / `npm run server:test`。

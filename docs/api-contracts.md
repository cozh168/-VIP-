# API契约草案

所有接口统一返回：

```ts
type ApiResponse<T> = {
  success: boolean;
  data: T;
  message?: string;
  errorCode?: string;
  traceId: string;
};
```

认证方式：

```http
Authorization: Bearer <token>
```

## Auth

### POST `/api/auth/login`

请求：

```json
{ "role": "sales", "userId": "u-sales-1" }
```

返回：

```json
{ "token": "lvip.<payload>.<signature>", "user": {} }
```

说明：token 为服务端 HMAC 签名会话，包含用户、角色、门店、签发时间和过期时间；生产模式拒绝旧的开发兼容 token。

### GET `/api/auth/me`

返回当前用户。

## Store / User

### GET `/api/stores`

按当前角色返回可见门店。

### GET `/api/users?role=sales`

按当前角色返回可见员工。

## Customer

### GET `/api/customers`

查询参数：

- `keyword`
- `storeId`
- `salesId`
- `vipLevel`
- `riskLevel`

销售只返回本人客户；店长返回本店客户；老板、管理员、系统管理员返回全集团。

### GET `/api/customers/:id`

返回客户作战页数据。财务和前台不允许访问完整客户详情。

### GET `/api/customers/:id/timeline`

返回客户互动时间线。

### POST `/api/customers/:id/assign`

请求：

```json
{ "salesId": "u-sales-2", "reason": "客户进入VIP池，需要分配专属销售承接" }
```

限制：

- 非VIP不能分配。
- 店长只能分配本店客户给本店销售。
- 原因不少于8个字符。
- 写操作审计。

## Follow Task

### GET `/api/follow-tasks`

查询参数：

- `status`
- `storeId`
- `salesId`

按角色数据范围返回任务。

### POST `/api/follow-tasks/:id/complete`

请求：

```json
{
  "result": "成功跟进",
  "channel": "电话",
  "content": "已完成体验回访，客户反馈满意"
}
```

限制：

- 只能责任销售完成自己的任务。
- 终态任务不能重复完成。
- `需再跟进` 必须填写 `nextFollowTime`。
- `需要店长处理` 必须填写明确原因。
- 写入互动时间线和操作审计。

## Audit

### GET `/api/audits`

查询参数：

- `module`
- `result`
- `targetType`
- `targetId`
- `operatorId`
- `storeId`
- `keyword`
- `from`
- `to`

返回当前角色可见审计记录。后端会写入请求 `ip` 和 `userAgent`，用于门店试点时定位操作来源。

## Report

### GET `/api/reports/boss`

老板、管理员、系统管理员可查看集团报表。

# 导入模板说明

这些模板用于客户目标环境首批真实数据导入。

- `crm-members-template.csv`：CRM 会员和客户主档模板。
- `pos-orders-template.csv`：POS 消费订单模板。
- `ticnote-records-template.csv`：TicNote 听记和转写样本模板。
- `wecom-messages-template.csv`：企业微信触达/回复样本模板。
- `sms-records-template.csv`：短信触达样本模板。
- `payment-orders-template.csv`：支付订单样本模板。
- `crm-upload-payload.example.json`：`POST /api/crm/upload` JSON 请求样例。
- `pos-upload-payload.example.json`：`POST /api/pos/upload` JSON 请求样例。
- `target-data-import.env.example`：执行 `npm run target:data-import-check` 的环境变量样例。

使用规则：

1. 先按客户真实门店 ID 替换 `store-001`。
2. 先导入 CRM，再导入 POS，最后导入 TicNote、企微、短信和支付样本。
3. POS/TicNote/企微/短信/支付的手机号或会员编号必须能匹配 CRM 已导入客户。
4. 改模板字段或样例后先执行 `npm run import:template-check`，确认模板仍能通过真实导入接口并生成 `reports/import-template-check-latest.md/json`。
5. 目标环境导入真实 CSV 时设置 `TARGET_DATA_IMPORT_CONFIRM=import`、`TARGET_CRM_CSV_FILE`、`TARGET_POS_CSV_FILE`、`TARGET_TICNOTE_CSV_FILE`、`TARGET_WECOM_CSV_FILE`、`TARGET_SMS_CSV_FILE`、`TARGET_PAYMENT_CSV_FILE` 后执行 `npm run target:data-import`。
6. 示例文件不包含真实客户数据，交付给客户前不要把真实数据写入 Git 或 release 文档。
7. 目标环境通过口径见 `docs/import-api.md` 和 `docs/data-import-go-live.md`，最终验收执行 `npm run target:data-import-check`。

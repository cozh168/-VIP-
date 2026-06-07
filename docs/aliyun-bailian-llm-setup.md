# 阿里云百炼大模型接入说明

本系统已把阿里云百炼作为后端 AI Provider 接入。前端不会保存或展示真实 `apiKey`，所有大模型调用都从 Node 后端发起。

## 环境变量

本地联调时，在项目根目录创建 `.env.local` 或通过终端临时导出环境变量：

```bash
REAL_LLM_PROVIDER_ENABLED=true
AI_PROVIDER=bailian
BAILIAN_API_KEY=replace-with-bailian-api-key
BAILIAN_OPENAI_BASE_URL=replace-with-bailian-openai-compatible-base-url
BAILIAN_MODEL=qwen-plus
BAILIAN_TIMEOUT_MS=12000
```

如果百炼控制台给的是完整的 `/chat/completions` 地址，也可以直接填到 `BAILIAN_OPENAI_BASE_URL`。系统会自动兼容以下写法：

- `https://dashscope.aliyuncs.com/compatible-mode/v1`
- `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions`
- 百炼控制台给出的自定义 OpenAI-compatible 地址

## 启动方式

本地测试真实大模型时，需要同时启动后端和前端，并让前端走后端 API：

```bash
npm run server:dev
```

另开终端：

```bash
VITE_API_BASE_URL=http://localhost:8787 npm run dev
```

进入系统后，在“系统配置”页面查看“AI模型”卡片：

- 显示“真实模型 / 阿里云百炼”表示已接入。
- 显示“规则兜底”表示未启用百炼或配置不完整。

## 调用范围

当前真实大模型会用于：

- 客户跟进 AI 销售建议；
- AI助手问答改写和行动建议；
- 后续可继续扩展到 AI质检、销售训练计划和知识库检索增强。

没有配置百炼时，系统仍会使用规则引擎生成建议，保证业务流程不断。

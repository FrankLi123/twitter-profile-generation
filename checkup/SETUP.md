# S0 基础壳设置指南

## 环境变量设置

1. 复制环境变量模板：
```bash
cp env.template .env.local
```

2. S0 阶段只需要设置以下基本变量：
```bash
NODE_ENV=development
NEXT_PUBLIC_APP_ENV=development
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Feature Flags - S0 默认配置
FF_FAKE_PROVIDER=true
FF_FAL_DIRECT=false
FF_JOBS=false
FF_ASSET_STORE=local
FF_PREVIEW=false
FF_IMAGE_PROMPT_MODE=strict
FF_ASYNC=false
FF_AUTH_GOOGLE=false
FF_FREE_ANON=true
FF_PAYWALL=false
FF_VARIANTS=false
FF_EXTERNAL_API=false

LOG_LEVEL=info

# 占位符密钥（S0 阶段暂不需要真实值）
FAL_KEY=fake_fal_key_for_development
OPENAI_API_KEY=fake_openai_key_for_development
NEXTAUTH_SECRET=development_secret_key_change_in_production
```

## 启动应用

1. 安装依赖：
```bash
npm install
```

2. 启动开发服务器：
```bash
npm run dev
```

3. 验证应用状态：
- 访问 http://localhost:3000 查看主页
- 访问 http://localhost:3000/api/health 查看健康检查

## S0 阶段验收标准

- ✅ 应用可正常启动
- ✅ 健康检查端点返回正确状态
- ✅ Feature Flags 系统工作正常
- ✅ 日志系统输出结构化日志
- ✅ 敏感变量不在前端暴露
- ✅ 环境变量验证正常工作

## 安全检查

运行以下命令确保敏感信息不会泄露：

```bash
# 检查前端打包中是否包含敏感信息
npm run build
# 检查 .next/static 目录，确保没有包含真实密钥

# 检查日志输出
curl http://localhost:3000/api/health | jq
# 确保响应中的密钥被正确脱敏
```

## 下一步：S1 阶段

S0 完成后，可以开始 S1 阶段：单图直连 Fal
- 启用 `FF_FAL_DIRECT=true`
- 配置真实的 `FAL_KEY`
- 实现 `/api/generate` 端点
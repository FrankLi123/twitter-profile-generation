import { NextRequest, NextResponse } from 'next/server'
import { getEnvConfig, getSafeEnvForLogging } from '@/lib/env'
import { getPerformanceHealth } from '@/lib/performance-monitor'
import { assetService } from '@/lib/asset-service'

/**
 * 健康检查端点
 * GET /api/health
 * 
 * 返回应用状态信息，包括：
 * - 系统时间和运行状态
 * - Feature Flags 配置
 * - 依赖服务连通性检查（当启用时）
 * - 环境配置概况（脱敏）
 */
export async function GET(request: NextRequest) {
  const startTime = Date.now()
  
  try {
    const env = getEnvConfig()
    const safeEnv = getSafeEnvForLogging()
    
    // 基础健康状态
    const healthData = {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      version: process.env.npm_package_version || '0.1.0',
      stage: 'S0',
      environment: env.NODE_ENV,
      app_env: env.APP_ENV,
      app_url: env.APP_URL,
      feature_flags: env.featureFlags,
      response_time_ms: 0, // 稍后填充
    }

    // 依赖服务检查（根据 Feature Flags）
    const checks: Record<string, any> = {}

    // 如果启用了 FAL 直连，检查密钥是否存在
    if (env.featureFlags.FAL_DIRECT && !env.featureFlags.FAKE_PROVIDER) {
      checks.fal_api = {
        enabled: true,
        has_key: !!env.FAL_KEY,
        status: !!env.FAL_KEY ? 'configured' : 'missing_key'
      }
    }

    // 如果启用了 R2 存储，检查配置
    if (env.featureFlags.ASSET_STORE === 'R2') {
      checks.cloudflare_r2 = {
        enabled: true,
        has_config: !!(env.R2_ENDPOINT && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET_NAME),
        status: !!(env.R2_ENDPOINT && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET_NAME) ? 'configured' : 'missing_config'
      }
    }

    // 如果启用了异步处理，检查 QStash 配置
    if (env.featureFlags.ASYNC) {
      checks.qstash = {
        enabled: true,
        has_config: !!(env.QSTASH_CURRENT_SIGNING_KEY && env.QSTASH_URL && env.QSTASH_TOKEN),
        status: !!(env.QSTASH_CURRENT_SIGNING_KEY && env.QSTASH_URL && env.QSTASH_TOKEN) ? 'configured' : 'missing_config'
      }
    }

    // 如果启用了认证，检查 Supabase 配置
    if (env.featureFlags.AUTH_GOOGLE) {
      checks.supabase = {
        enabled: true,
        has_config: !!(env.SUPABASE_URL && env.SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY),
        status: !!(env.SUPABASE_URL && env.SUPABASE_ANON_KEY && env.SUPABASE_SERVICE_ROLE_KEY) ? 'configured' : 'missing_config'
      }
    }

    // 如果启用了付费功能，检查 Paddle 配置
    if (env.featureFlags.PAYWALL) {
      checks.paddle = {
        enabled: true,
        has_config: !!(env.PADDLE_API_KEY && env.PADDLE_WEBHOOK_SECRET && env.PADDLE_CLIENT_TOKEN),
        status: !!(env.PADDLE_API_KEY && env.PADDLE_WEBHOOK_SECRET && env.PADDLE_CLIENT_TOKEN) ? 'configured' : 'missing_config'
      }
    }

    // 如果启用了预览功能，检查 LLM 配置
    if (env.featureFlags.PREVIEW) {
      checks.openai_llm = {
        enabled: true,
        has_key: !!env.OPENAI_API_KEY,
        model: env.LLM_MODEL,
        timeout_ms: env.LLM_TIMEOUT_MS,
        status: !!env.OPENAI_API_KEY ? 'configured' : 'missing_key'
      }
    }

    // S3 阶段：如果启用了 R2 存储，检查 R2 配置和服务状态
    if (env.featureFlags.ASSET_STORE === 'R2') {
      checks.r2_storage = {
        enabled: true,
        has_config: !!(env.R2_ENDPOINT && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET_NAME),
        bucket: env.R2_BUCKET_NAME,
        endpoint: env.R2_ENDPOINT,
        status: 'checking'
      }

      // 检查 R2 服务健康状况
      try {
        const assetHealth = await assetService.checkHealth()
        checks.r2_storage.status = assetHealth.status
        checks.r2_storage.details = assetHealth.details
      } catch (error) {
        checks.r2_storage.status = 'unhealthy'
        checks.r2_storage.error = error instanceof Error ? error.message : 'Unknown error'
      }
    }

    // 计算响应时间
    healthData.response_time_ms = Date.now() - startTime

    // 判断整体健康状态
    const hasErrors = Object.values(checks).some(check => 
      check.enabled && (check.status === 'missing_key' || check.status === 'missing_config')
    )

    if (hasErrors) {
      healthData.status = 'degraded'
    }

    // 获取性能健康状态
    const performanceHealth = getPerformanceHealth()

    const response = {
      ...healthData,
      checks,
      config_summary: safeEnv,
      performance: performanceHealth,
    }

    return NextResponse.json(response, { 
      status: hasErrors ? 503 : 200,
      headers: {
        'Cache-Control': 'no-store, max-age=0',
        'Content-Type': 'application/json',
      }
    })

  } catch (error) {
    console.error('Health check failed:', error)
    
    return NextResponse.json(
      {
        status: 'unhealthy',
        timestamp: new Date().toISOString(),
        error: error instanceof Error ? error.message : 'Unknown error',
        response_time_ms: Date.now() - startTime,
      },
      { 
        status: 500,
        headers: {
          'Cache-Control': 'no-store, max-age=0',
          'Content-Type': 'application/json',
        }
      }
    )
  }
}

// 支持 HEAD 请求用于简单的存活检查
export async function HEAD() {
  return new Response(null, { status: 200 })
}
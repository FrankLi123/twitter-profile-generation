/**
 * /api/naming - 命名服务 API
 * 使用 LLM 生成 Twitter 用户名和 Bio
 */

import { NextRequest, NextResponse } from 'next/server'
import { namingService } from '@/lib/naming-service'
import { ff } from '@/lib/feature-flags'
import logger from '@/lib/logger'
import type { NamingRequest } from '@/types/naming'

/**
 * POST /api/naming
 * 生成 Twitter 用户名和 Bio 候选项
 */
export async function POST(request: NextRequest) {
  const startTime = Date.now()
  
  try {
    // 检查 Feature Flag
    if (!ff.hasPreview()) {
      return NextResponse.json({
        success: false,
        error: {
          code: 'FEATURE_DISABLED',
          message: 'Naming service is disabled. Enable FF_PREVIEW to use this feature.'
        }
      }, { status: 503 })
    }

    // 解析请求体
    let body: NamingRequest
    try {
      body = await request.json()
    } catch (parseError) {
      return NextResponse.json({
        success: false,
        error: {
          code: 'INVALID_JSON',
          message: 'Invalid JSON in request body'
        }
      }, { status: 400 })
    }

    // 基础验证
    if (!body.style || !body.palette) {
      return NextResponse.json({
        success: false,
        error: {
          code: 'MISSING_REQUIRED_FIELDS',
          message: 'style and palette are required fields'
        }
      }, { status: 400 })
    }

    // 设置默认值
    const namingRequest: NamingRequest = {
      style: body.style,
      palette: body.palette,
      locale: body.locale || 'en',
      count: Math.min(body.count || 3, 10), // 最多10个候选项
      user_context: body.user_context
    }

    logger.info('Naming request received', {
      type: 'naming_request',
      style: namingRequest.style,
      palette: namingRequest.palette,
      locale: namingRequest.locale,
      count: namingRequest.count,
      has_context: !!namingRequest.user_context,
      request_id: `naming_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    })

    // 调用命名服务
    const result = await namingService.generateCandidates(namingRequest)
    const totalTime = Date.now() - startTime

    // 记录结果
    logger.info('Naming request completed', {
      type: 'naming_completed',
      success: result.success,
      candidates_count: result.data?.candidates?.length || 0,
      cached: result.data?.cached || false,
      provider: result.data?.provider,
      total_time_ms: totalTime,
      error_code: result.error?.code
    })

    // 返回结果
    if (result.success) {
      return NextResponse.json({
        success: true,
        data: {
          ...result.data,
          total_time_ms: totalTime
        }
      })
    } else {
      const statusCode = getErrorStatusCode(result.error?.code)
      return NextResponse.json({
        success: false,
        error: result.error
      }, { status: statusCode })
    }

  } catch (error) {
    const totalTime = Date.now() - startTime
    
    logger.error('Naming API error', {
      type: 'naming_api_error',
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      total_time_ms: totalTime
    })

    return NextResponse.json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An internal error occurred'
      }
    }, { status: 500 })
  }
}

/**
 * GET /api/naming
 * 获取命名服务状态和统计信息
 */
export async function GET() {
  try {
    // 检查 Feature Flag
    if (!ff.hasPreview()) {
      return NextResponse.json({
        enabled: false,
        message: 'Naming service is disabled',
        feature_flag: 'FF_PREVIEW'
      })
    }

    const stats = namingService.getStats()
    
    return NextResponse.json({
      enabled: true,
      status: 'healthy',
      service: 'naming',
      capabilities: {
        llm_generation: true,
        caching: true,
        budget_control: true,
        content_filtering: true
      },
      stats: {
        cache_size: stats.cache_size,
        daily_usage: stats.daily_usage,
        provider: stats.config.provider,
        model: stats.config.model
      },
      constraints: {
        max_name_length: 20,
        max_bio_length: 70,
        max_candidates: 10,
        supported_locales: ['en', 'zh', 'es', 'fr', 'de', 'ja']
      }
    })

  } catch (error) {
    logger.error('Naming status check failed', {
      type: 'naming_status_error',
      error: error instanceof Error ? error.message : String(error)
    })

    return NextResponse.json({
      enabled: false,
      status: 'unhealthy',
      error: 'Service status check failed'
    }, { status: 500 })
  }
}

/**
 * 根据错误代码返回适当的 HTTP 状态码
 */
function getErrorStatusCode(errorCode?: string): number {
  switch (errorCode) {
    case 'INVALID_REQUEST':
    case 'MISSING_REQUIRED_FIELDS':
      return 400
    case 'BUDGET_EXHAUSTED':
      return 429
    case 'SERVICE_UNAVAILABLE':
      return 503
    case 'ALL_CANDIDATES_FILTERED':
      return 422
    default:
      return 500
  }
}
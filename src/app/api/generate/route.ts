import { NextRequest, NextResponse } from 'next/server'
import { featureFlags } from '@/lib/env'
import { generateTwitterProfile, checkGenerationServiceHealth } from '@/lib/generation-service'
import { getAvailableStyles, getAvailablePalettes } from '@/lib/prompts'
import logger, { createRequestLogger } from '@/lib/logger'
import { performanceMonitor } from '@/lib/performance-monitor'
import { jobService } from '@/lib/job-service'

/**
 * 生成请求端点
 * POST /api/generate
 * 
 * S1 阶段：直接调用 Fal.ai 生成头像和横幅
 * S2+ 阶段：引入 Job 系统进行异步处理
 */

// 请求体类型定义
interface GenerateRequestBody {
  style: string
  palette: string
  with_photo?: boolean
  user_prompt?: string
  additional_keywords?: string[]
}

export async function POST(request: NextRequest) {
  const startTime = Date.now()
  const requestId = `api_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
  const reqLogger = createRequestLogger(requestId)

  reqLogger.info('Received generation request', {
    type: 'api_request',
    method: 'POST',
    path: '/api/generate',
  })

  try {
    // 1. 检查 Feature Flags
    if (!featureFlags.FAL_DIRECT && !featureFlags.FAKE_PROVIDER) {
      reqLogger.warn('Generation service not enabled')
      return NextResponse.json({
        success: false,
        error: {
          code: 'SERVICE_DISABLED',
          message: 'Generation service is currently disabled'
        },
        stage: 'S1',
        available_flags: {
          fake_provider: featureFlags.FAKE_PROVIDER,
          fal_direct: featureFlags.FAL_DIRECT,
        }
      }, { status: 503 })
    }

    // 2. 检查服务健康状态
    const healthStatus = await checkGenerationServiceHealth()
    if (healthStatus.status === 'unhealthy' && !featureFlags.FAKE_PROVIDER) {
      reqLogger.error('Generation service unhealthy', { healthStatus })
      return NextResponse.json({
        success: false,
        error: {
          code: 'SERVICE_UNHEALTHY',
          message: healthStatus.message
        },
        checks: healthStatus.checks
      }, { status: 503 })
    }

    // 3. 解析请求体
    let body: GenerateRequestBody
    try {
      body = await request.json()
    } catch (error) {
      reqLogger.warn('Invalid JSON in request body', { error: error instanceof Error ? error.message : 'Unknown' })
      return NextResponse.json({
        success: false,
        error: {
          code: 'INVALID_JSON',
          message: 'Request body must be valid JSON'
        }
      }, { status: 400 })
    }

    // 4. 验证请求参数
    const { style, palette, with_photo = false, user_prompt, additional_keywords } = body

    if (!style || !palette) {
      reqLogger.warn('Missing required parameters', { style, palette })
      return NextResponse.json({
        success: false,
        error: {
          code: 'MISSING_PARAMETERS',
          message: 'Style and palette are required',
          required_fields: ['style', 'palette']
        }
      }, { status: 400 })
    }

    // 验证风格和调色板是否有效
    const availableStyles = getAvailableStyles()
    const availablePalettes = getAvailablePalettes()
    
    const validStyle = availableStyles.find(s => s.slug === style)
    const validPalette = availablePalettes.find(p => p.slug === palette)

    if (!validStyle) {
      reqLogger.warn('Invalid style', { style, availableStyles: availableStyles.map(s => s.slug) })
      return NextResponse.json({
        success: false,
        error: {
          code: 'INVALID_STYLE',
          message: `Invalid style: ${style}`,
          available_styles: availableStyles.map(s => ({ slug: s.slug, name: s.name }))
        }
      }, { status: 400 })
    }

    if (!validPalette) {
      reqLogger.warn('Invalid palette', { palette, availablePalettes: availablePalettes.map(p => p.slug) })
      return NextResponse.json({
        success: false,
        error: {
          code: 'INVALID_PALETTE',
          message: `Invalid palette: ${palette}`,
          available_palettes: availablePalettes.map(p => ({ slug: p.slug, name: p.name }))
        }
      }, { status: 400 })
    }

    // 5. 选择处理方式：Job 系统 vs 直接生成
    reqLogger.info('Starting generation', {
      style,
      palette,
      with_photo,
      has_user_prompt: !!user_prompt,
      additional_keywords_count: additional_keywords?.length || 0,
      use_job_system: featureFlags.JOBS,
    })

    if (featureFlags.JOBS) {
      // S2 阶段：使用 Job 系统
      const jobResult = await jobService.createJob({
        style,
        palette,
        with_photo,
        user_prompt,
        additional_keywords,
        user_id: undefined, // S2 阶段暂无用户系统
      })

      const totalTime = Date.now() - startTime

      if (jobResult.success) {
        reqLogger.info('Job created successfully', {
          type: 'api_job_created',
          job_id: jobResult.job_id,
          total_api_time_ms: totalTime,
        })

        // 记录 API 性能指标
        performanceMonitor.record('api_generate_job', totalTime, true, {
          style,
          palette,
          job_id: jobResult.job_id,
        })

        return NextResponse.json({
          success: true,
          job_id: jobResult.job_id,
          message: 'Job created successfully. Use GET /api/jobs/{job_id} to check status.',
          stage: 'S2',
          service_status: healthStatus.status,
        }, { 
          status: 202, // Accepted
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store, max-age=0',
          }
        })
      } else {
        reqLogger.error('Job creation failed', {
          type: 'api_job_error',
          error_code: jobResult.error?.code,
          error_message: jobResult.error?.message,
          total_api_time_ms: totalTime,
        })

        // 记录失败的 API 性能指标
        performanceMonitor.record('api_generate_job', totalTime, false, {
          style,
          palette,
          error_code: jobResult.error?.code,
        })

        return NextResponse.json({
          success: false,
          error: {
            code: jobResult.error?.code || 'JOB_CREATION_FAILED',
            message: jobResult.error?.message || 'Failed to create job'
          },
          stage: 'S2',
        }, { status: 500 })
      }
    } else {
      // S1 阶段：直接生成（向后兼容）
      const result = await generateTwitterProfile({
        style: style as any,
        palette: palette as any,
        with_photo,
        user_prompt,
        additional_keywords,
        user_tier: 'free',
        request_id: requestId,
      })

      // 6. 记录结果并返回
      const totalTime = Date.now() - startTime

      if (result.success) {
      reqLogger.info('Generation completed successfully', {
        type: 'api_success',
        generation_time_ms: result.metadata.generation_time_ms,
        total_api_time_ms: totalTime,
        estimated_cost_cents: result.metadata.estimated_cost_cents,
      })

      // 记录 API 性能指标
      performanceMonitor.record('api_generate', totalTime, true, {
        style,
        palette,
        generation_time_ms: result.metadata.generation_time_ms,
        estimated_cost_cents: result.metadata.estimated_cost_cents,
      })

      return NextResponse.json({
        success: true,
        data: {
          avatar_url: result.avatar_url,
          header_url: result.header_url,
          metadata: {
            request_id: result.metadata.request_id,
            style: result.metadata.style,
            palette: result.metadata.palette,
            generation_time_ms: result.metadata.generation_time_ms,
            model_used: result.metadata.model_used,
          }
        },
        stage: 'S1',
        service_status: healthStatus.status,
      }, { 
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store, max-age=0',
        }
      })
    } else {
      reqLogger.error('Generation failed', {
        type: 'api_error',
        error_code: result.error?.code,
        error_message: result.error?.message,
        total_api_time_ms: totalTime,
      })

      // 记录失败的 API 性能指标
      performanceMonitor.record('api_generate', totalTime, false, {
        style,
        palette,
        error_code: result.error?.code,
        error_message: result.error?.message,
      })

      return NextResponse.json({
        success: false,
        error: {
          code: result.error?.code || 'GENERATION_FAILED',
          message: result.error?.message || 'Generation failed'
        },
        metadata: {
          request_id: result.metadata.request_id,
          generation_time_ms: result.metadata.generation_time_ms,
        },
        stage: 'S1',
      }, { status: 500 })
      }
    }

  } catch (error) {
    const totalTime = Date.now() - startTime
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'

    reqLogger.error('API endpoint error', {
      type: 'api_fatal_error',
      error_message: errorMessage,
      total_api_time_ms: totalTime,
    })

    return NextResponse.json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An internal error occurred'
      },
      stage: 'S1',
    }, { status: 500 })
  }
}

/**
 * GET /api/generate - 获取生成服务信息
 */
export async function GET() {
  const healthStatus = await checkGenerationServiceHealth()
  const availableStyles = getAvailableStyles()
  const availablePalettes = getAvailablePalettes()

  return NextResponse.json({
    service_status: healthStatus.status,
    message: healthStatus.message,
    stage: 'S1',
    capabilities: {
      direct_generation: featureFlags.FAL_DIRECT || featureFlags.FAKE_PROVIDER,
      job_system: featureFlags.JOBS,
      async_processing: featureFlags.ASYNC,
    },
    available_options: {
      styles: availableStyles,
      palettes: availablePalettes,
    },
    checks: healthStatus.checks,
  }, {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, max-age=0',
    }
  })
}
import { NextRequest, NextResponse } from 'next/server'
import { featureFlags } from '@/lib/env'
import { jobService } from '@/lib/job-service'
import logger, { createRequestLogger } from '@/lib/logger'
import { performanceMonitor } from '@/lib/performance-monitor'

/**
 * 任务查询端点
 * GET /api/jobs/[id]
 * 
 * S2 阶段：查询任务状态和结果
 */
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const startTime = Date.now()
  const jobId = params.id
  const requestId = `job_query_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
  const reqLogger = createRequestLogger(requestId)

  reqLogger.info('Job query request', {
    type: 'api_job_query',
    job_id: jobId,
  })

  try {
    // 检查 Jobs 功能是否启用
    if (!featureFlags.JOBS) {
      reqLogger.warn('Jobs feature not enabled')
      return NextResponse.json({
        success: false,
        error: {
          code: 'FEATURE_DISABLED',
          message: 'Job system is not enabled'
        },
        stage: 'S1',
        available_features: {
          jobs: false,
          direct_generation: featureFlags.FAL_DIRECT || featureFlags.FAKE_PROVIDER,
        }
      }, { status: 501 })
    }

    // 验证 job_id 格式
    if (!jobId || typeof jobId !== 'string' || jobId.length === 0) {
      reqLogger.warn('Invalid job ID', { job_id: jobId })
      return NextResponse.json({
        success: false,
        error: {
          code: 'INVALID_JOB_ID',
          message: 'Job ID is required and must be a valid string'
        }
      }, { status: 400 })
    }

    // 查询任务
    const result = await jobService.getJob(jobId)
    const totalTime = Date.now() - startTime

    if (result.success) {
      reqLogger.info('Job query successful', {
        type: 'api_job_query_success',
        job_id: jobId,
        job_status: result.job?.status,
        total_time_ms: totalTime,
      })

      // 记录性能指标
      performanceMonitor.record('api_job_query', totalTime, true, {
        job_id: jobId,
        job_status: result.job?.status,
      })

      return NextResponse.json({
        success: true,
        job: result.job,
        stage: 'S2',
      }, {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store, max-age=0',
        }
      })
    } else {
      const isNotFound = result.error?.code === 'JOB_NOT_FOUND'
      const statusCode = isNotFound ? 404 : 500

      reqLogger.warn('Job query failed', {
        type: 'api_job_query_error',
        job_id: jobId,
        error_code: result.error?.code,
        error_message: result.error?.message,
        total_time_ms: totalTime,
        status_code: statusCode,
      })

      // 记录性能指标
      performanceMonitor.record('api_job_query', totalTime, false, {
        job_id: jobId,
        error_code: result.error?.code,
      })

      return NextResponse.json({
        success: false,
        error: {
          code: result.error?.code || 'UNKNOWN_ERROR',
          message: result.error?.message || 'Failed to retrieve job'
        },
        stage: 'S2',
      }, { status: statusCode })
    }

  } catch (error) {
    const totalTime = Date.now() - startTime
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'

    reqLogger.error('Job query endpoint error', {
      type: 'api_job_query_fatal',
      job_id: jobId,
      error: errorMessage,
      total_time_ms: totalTime,
    })

    // 记录失败的性能指标
    performanceMonitor.record('api_job_query', totalTime, false, {
      job_id: jobId,
      error: errorMessage,
    })

    return NextResponse.json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An internal error occurred while retrieving the job'
      },
      stage: 'S2',
    }, { status: 500 })
  }
}

/**
 * 任务重试端点
 * POST /api/jobs/[id] - 重试失败的任务
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const startTime = Date.now()
  const jobId = params.id
  const requestId = `job_retry_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
  const reqLogger = createRequestLogger(requestId)

  reqLogger.info('Job retry request', {
    type: 'api_job_retry',
    job_id: jobId,
  })

  try {
    // 检查 Jobs 功能是否启用
    if (!featureFlags.JOBS) {
      return NextResponse.json({
        success: false,
        error: {
          code: 'FEATURE_DISABLED',
          message: 'Job system is not enabled'
        }
      }, { status: 501 })
    }

    // 验证 job_id
    if (!jobId || typeof jobId !== 'string') {
      return NextResponse.json({
        success: false,
        error: {
          code: 'INVALID_JOB_ID',
          message: 'Job ID is required'
        }
      }, { status: 400 })
    }

    // 重试任务
    const result = await jobService.retryJob(jobId)
    const totalTime = Date.now() - startTime

    if (result.success) {
      reqLogger.info('Job retry successful', {
        type: 'api_job_retry_success',
        original_job_id: jobId,
        new_job_id: result.job_id,
        total_time_ms: totalTime,
      })

      // 记录性能指标
      performanceMonitor.record('api_job_retry', totalTime, true, {
        original_job_id: jobId,
        new_job_id: result.job_id,
      })

      return NextResponse.json({
        success: true,
        job_id: result.job_id,
        message: 'Job retry created successfully',
        original_job_id: jobId,
        stage: 'S2',
      }, { status: 201 })
    } else {
      const statusCode = result.error?.code === 'JOB_NOT_FOUND' ? 404 : 400

      reqLogger.warn('Job retry failed', {
        type: 'api_job_retry_error',
        job_id: jobId,
        error_code: result.error?.code,
        error_message: result.error?.message,
        total_time_ms: totalTime,
      })

      // 记录失败的性能指标
      performanceMonitor.record('api_job_retry', totalTime, false, {
        job_id: jobId,
        error_code: result.error?.code,
      })

      return NextResponse.json({
        success: false,
        error: {
          code: result.error?.code || 'RETRY_FAILED',
          message: result.error?.message || 'Failed to retry job'
        },
        stage: 'S2',
      }, { status: statusCode })
    }

  } catch (error) {
    const totalTime = Date.now() - startTime
    const errorMessage = error instanceof Error ? error.message : 'Unknown error'

    reqLogger.error('Job retry endpoint error', {
      type: 'api_job_retry_fatal',
      job_id: jobId,
      error: errorMessage,
      total_time_ms: totalTime,
    })

    return NextResponse.json({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An internal error occurred while retrying the job'
      },
      stage: 'S2',
    }, { status: 500 })
  }
}
/**
 * QStash Webhook 端点
 * S5 阶段：接收队列任务并处理生成请求
 */

import { NextRequest, NextResponse } from 'next/server'
import { getQStashClient } from '@/lib/qstash-client'
import { jobService } from '@/lib/job-service'
import { JobStatus } from '@/types/job'
import logger from '@/lib/logger'

interface QueueJobPayload {
  job_id: string
  style: string
  palette: string
  with_photo?: boolean
  user_prompt?: string
  additional_keywords?: string[]
  retry_count?: number
}

/**
 * POST /webhooks/qstash
 * 处理来自QStash队列的任务
 */
export async function POST(request: NextRequest) {
  const startTime = Date.now()
  
  try {
    // 1. 获取请求体
    const rawBody = await request.text()
    const signature = request.headers.get('upstash-signature') || ''

    logger.info('QStash webhook received', {
      type: 'qstash_webhook',
      has_signature: !!signature,
      body_length: rawBody.length
    })

    // 2. 验证签名
    const qstashClient = getQStashClient()
    if (!qstashClient.verifySignature(rawBody, signature)) {
      logger.warn('QStash webhook signature verification failed', {
        type: 'qstash_security_error',
        signature,
        body_preview: rawBody.substring(0, 100)
      })
      
      return NextResponse.json({
        success: false,
        error: 'Invalid signature'
      }, { status: 401 })
    }

    // 3. 解析payload
    let payload: QueueJobPayload
    try {
      payload = JSON.parse(rawBody)
    } catch (error) {
      logger.error('Failed to parse QStash payload', {
        type: 'qstash_parse_error',
        error: error instanceof Error ? error.message : 'Unknown error',
        raw_body: rawBody
      })
      
      return NextResponse.json({
        success: false,
        error: 'Invalid JSON payload'
      }, { status: 400 })
    }

    const { job_id, retry_count = 0 } = payload

    logger.info('Processing queued job', {
      type: 'qstash_job_start',
      job_id,
      retry_count,
      payload_keys: Object.keys(payload)
    })

    // 4. 验证任务存在并更新状态
    const job = await jobService.getJob(job_id)
    if (!job.success || !job.job) {
      logger.error('Job not found for QStash webhook', {
        type: 'qstash_job_not_found',
        job_id
      })
      
      return NextResponse.json({
        success: false,
        error: `Job ${job_id} not found`
      }, { status: 404 })
    }

    // 5. 检查任务状态
    if (job.job.status !== JobStatus.QUEUED && job.job.status !== JobStatus.CREATED) {
      logger.warn('Job is not in processable state', {
        type: 'qstash_job_wrong_state',
        job_id,
        current_status: job.job.status
      })
      
      return NextResponse.json({
        success: true,
        message: `Job ${job_id} is already in ${job.job.status} state`
      }, { status: 200 })
    }

    // 6. 更新任务状态为 RUNNING 并开始处理
    await jobService.updateJobStatus(job_id, JobStatus.RUNNING, {
      started_at: Date.now(),
      retry_count
    })

    // 7. 异步处理任务（不等待完成）
    jobService.processJob(job_id).catch(error => {
      logger.error('QStash job processing failed', {
        type: 'qstash_job_error',
        job_id,
        retry_count,
        error: error instanceof Error ? error.message : 'Unknown error'
      })
    })

    const processingTime = Date.now() - startTime

    logger.info('QStash job processing initiated', {
      type: 'qstash_job_initiated',
      job_id,
      retry_count,
      processing_time_ms: processingTime
    })

    // 8. 立即返回成功响应（幂等性）
    return NextResponse.json({
      success: true,
      job_id,
      message: 'Job processing initiated',
      retry_count,
      processing_time_ms: processingTime
    }, { status: 200 })

  } catch (error) {
    const processingTime = Date.now() - startTime
    
    logger.error('QStash webhook error', {
      type: 'qstash_webhook_error',
      error: error instanceof Error ? error.message : 'Unknown error',
      stack: error instanceof Error ? error.stack : undefined,
      processing_time_ms: processingTime
    })

    return NextResponse.json({
      success: false,
      error: 'Internal server error',
      processing_time_ms: processingTime
    }, { status: 500 })
  }
}

/**
 * GET /webhooks/qstash
 * 健康检查端点
 */
export async function GET() {
  return NextResponse.json({
    success: true,
    message: 'QStash webhook endpoint is healthy',
    timestamp: new Date().toISOString()
  })
}